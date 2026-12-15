/**
 * The Azure DevOps forge client (#5350), driven through a fake Azure DevOps:
 * forge detection from the pipeline's variables, the plan note as a pull
 * request thread, the status on the commit and on the pull request, the
 * reviewers' votes as approvals, and the scheduled poll that answers a
 * comment command by running the build validation again.
 */

import { describe, expect, test } from "vitest";
import { forgeTargetFromEnv as githubShapedTarget, type ForgeFetch } from "./pr-forge";
import { azureDevOpsForge, detectAnyForge as detectForge, forgeFromAnyEnv as forgeFromEnv, forgeTargetFromAnyEnv as forgeTargetFromEnv } from "./pr-forge-azure-devops";
import { AZURE_COMMENTS_PER_THREAD, azureDevOpsReads } from "./pr-forge-reads";
import { AZURE_BUILD_POLICY_TYPE, AZURE_DEVOPS_ROLES, azureDevOpsPipelines, azureNoteRuns, memoryNoteLog, pollNoteCommands } from "./ci-note-commands";
import { resolveProductWords } from "./ci-product-words";

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body?: Record<string, unknown>;
}

const SHA = "a".repeat(40);
const MERGE = "c".repeat(40);
const COLLECTION = "https://dev.azure.com/acme";
const REPO = "/acme/infra/_apis/git/repositories/live";
const BOT = { id: "bot-id", uniqueName: "Build\\bot-id", displayName: "infra Build Service" };
const ALICE = { id: "alice-id", uniqueName: "alice@acme.example", displayName: "Alice" };
const MALLORY = { id: "mallory-id", uniqueName: "mallory@acme.example", displayName: "Mallory" };

type Comment = { id: number; content: string; author: typeof BOT; commentType: string; publishedDate: string };
type Thread = { id: number; comments: Comment[] };

/** A fake Azure DevOps with one repository, one active pull request (7) and the state the client writes. */
function fakeAzure(o: { reviewers?: Array<{ uniqueName: string; vote: number }>; contributors?: string[] } = {}) {
  const calls: Call[] = [];
  const threads: Thread[] = [];
  const statuses: Array<{ where: string; body: Record<string, unknown> }> = [];
  const requeued: string[] = [];
  let nextThread = 100;
  const pr7 = {
    pullRequestId: 7,
    status: "active",
    title: "Grow the cluster",
    description: "",
    sourceRefName: "refs/heads/grow",
    targetRefName: "refs/heads/main",
    lastMergeSourceCommit: { commitId: SHA },
    lastMergeCommit: { commitId: MERGE },
    createdBy: { uniqueName: "bob@acme.example" },
    creationDate: "2026-12-14T09:00:00Z",
  };
  const contributors = new Set(o.contributors ?? [ALICE.uniqueName]);
  const route = (c: Call): unknown => {
    const key = `${c.method} ${c.path}`;
    if (key === "GET /acme/_apis/connectionData") return { authenticatedUser: { id: BOT.id, providerDisplayName: BOT.displayName, properties: { Account: { $value: BOT.uniqueName } } } };
    if (key === `GET ${REPO}`) return { id: "repo-id", project: { id: "proj-id" }, defaultBranch: "refs/heads/main" };
    if (key === `GET ${REPO}/pullrequests`) return { value: c.query.get("searchCriteria.status") === "active" ? [pr7] : [] };
    if (key === `GET ${REPO}/pullRequests/7`) return pr7;
    if (key === `GET ${REPO}/pullRequests/7/threads`) return { value: threads };
    if (key === `POST ${REPO}/pullRequests/7/threads`) {
      const comment = (c.body!.comments as Array<{ content: string }>)[0]!;
      const thread: Thread = { id: nextThread++, comments: [{ id: 1, content: comment.content, author: BOT, commentType: "text", publishedDate: "2026-12-14T10:05:00Z" }] };
      threads.push(thread);
      return thread;
    }
    const edit = /^PATCH .*\/pullRequests\/7\/threads\/(\d+)\/comments\/(\d+)$/.exec(key);
    if (edit) {
      const comment = threads.find((t) => t.id === Number(edit[1]))!.comments.find((x) => x.id === Number(edit[2]))!;
      comment.content = c.body!.content as string;
      return comment;
    }
    if (key === `POST ${REPO}/commits/${SHA}/statuses` || key === `POST ${REPO}/pullRequests/7/statuses`) {
      statuses.push({ where: key.includes("/commits/") ? "commit" : "pull request", body: c.body! });
      return c.body;
    }
    if (key === `GET ${REPO}/pullRequests/7/reviewers`) return { value: o.reviewers ?? [] };
    if (key === `GET ${REPO}/pullRequests/7/commits`) return { value: [{ commitId: SHA, comment: "grow", author: { email: "Bob@acme.example" }, committer: { email: "bob@acme.example" } }] };
    if (key === "GET /acme/_apis/identities") {
      const who = c.query.get("filterValue")!;
      return { value: [{ id: `${who}-id`, descriptor: `desc:${who}` }] };
    }
    if (key.startsWith("GET /acme/_apis/accesscontrollists/")) {
      const who = c.query.get("descriptors")!.replace(/^desc:/, "");
      expect(c.query.get("token")).toBe("repoV2/proj-id/repo-id");
      return { value: [{ acesDictionary: { [who]: { allow: 0, deny: 0, extendedInfo: { effectiveAllow: contributors.has(who) ? 4 | 2 : 2 } } } }] };
    }
    if (key === "GET /acme/infra/_apis/policy/evaluations") {
      expect(c.query.get("artifactId")).toBe("vstfs:///CodeReview/CodeReviewId/proj-id/7");
      expect(c.query.get("api-version")).toBe("7.1-preview.1");
      return {
        value: [
          { evaluationId: "eval-build", status: "approved", configuration: { isEnabled: true, type: { id: AZURE_BUILD_POLICY_TYPE } } },
          { evaluationId: "eval-reviewers", status: "approved", configuration: { isEnabled: true, type: { id: "fa4e907d-c16b-4a4c-9dfa-4906e5d171dd" } } },
        ],
      };
    }
    const requeue = /^PATCH \/acme\/infra\/_apis\/policy\/evaluations\/(.+)$/.exec(key);
    if (requeue) {
      requeued.push(requeue[1]!);
      return { evaluationId: requeue[1], status: "queued" };
    }
    return undefined;
  };
  const fetch: ForgeFetch = async (url, init) => {
    const u = new URL(url);
    const call: Call = { method: init.method, path: u.pathname, query: u.searchParams, headers: init.headers, ...(init.body ? { body: JSON.parse(init.body) } : {}) };
    calls.push(call);
    const found = route(call);
    if (found === undefined) return { ok: false, status: 404, text: async () => '{"message":"not found"}' };
    return { ok: true, status: 200, text: async () => JSON.stringify(found) };
  };
  /** A person's comment, as Azure DevOps lists it, in a thread of its own. */
  const comment = (author: typeof ALICE, content: string, at = "2026-12-14T10:00:00Z"): number => {
    const id = nextThread++;
    threads.push({ id, comments: [{ id: 1, content, author: author as typeof BOT, commentType: "text", publishedDate: at }] });
    return id;
  };
  return { fetch, calls, threads, statuses, requeued, comment };
}

const PIPELINE_ENV = {
  TF_BUILD: "True",
  BUILD_REPOSITORY_PROVIDER: "TfsGit",
  SYSTEM_COLLECTIONURI: `${COLLECTION}/`,
  SYSTEM_TEAMPROJECT: "infra",
  SYSTEM_TEAMPROJECTID: "proj-id",
  BUILD_REPOSITORY_ID: "repo-id",
  BUILD_REPOSITORY_NAME: "live",
  BUILD_BUILDID: "42",
  SYSTEM_PULLREQUEST_PULLREQUESTID: "7",
  SYSTEM_PULLREQUEST_SOURCECOMMITID: SHA,
  BUILD_SOURCEVERSION: MERGE,
};

describe("Azure Pipelines detection (#5350)", () => {
  test("a pipeline on an Azure Repos repository is azure-devops; one building a GitHub repository is not", () => {
    expect(detectForge(PIPELINE_ENV)).toBe("azure-devops");
    expect(detectForge({ ...PIPELINE_ENV, BUILD_REPOSITORY_PROVIDER: "GitHub" })).toBeUndefined();
  });

  test("the target comes from the pipeline's variables, with the job token mapped in", () => {
    const target = forgeTargetFromEnv({ ...PIPELINE_ENV, SYSTEM_ACCESSTOKEN: "job-token" }, { kind: "azure-devops" });
    expect(target).toMatchObject({ kind: "azure-devops", apiBase: COLLECTION, repo: "proj-id/repo-id", token: "job-token", pr: 7, sha: SHA, runUrl: `${COLLECTION}/infra/_build/results?buildId=42` });
    expect(() => forgeFromEnv("azure-devops", PIPELINE_ENV)).toThrow(/SYSTEM_ACCESSTOKEN: \$\(System\.AccessToken\)/);
  });

  test("pr-forge's own reading refuses Azure DevOps and names the module that has its client", () => {
    expect(() => githubShapedTarget({ ...PIPELINE_ENV, SYSTEM_ACCESSTOKEN: "job-token" }, { kind: "azure-devops" })).toThrow(/pr-forge-azure-devops/);
  });
});

describe("the Azure DevOps client (#5350)", () => {
  const client = (f: ReturnType<typeof fakeAzure>) => azureDevOpsForge({ collectionUri: COLLECTION, project: "infra", repository: "live", token: "job-token", fetch: f.fetch });

  test("the plan note is one thread: written once, then its first comment edited, with the token as a bearer and REST 7.1", async () => {
    const f = fakeAzure();
    const forge = client(f);
    const marker = "<!-- chant:plan -->";
    await forge.upsertComment(7, marker, `${marker}\nplan: 2 to add`);
    await forge.upsertComment(7, marker, `${marker}\nplan: 3 to add`);
    expect(f.threads).toHaveLength(1);
    expect(f.threads[0]!.comments[0]!.content).toBe(`${marker}\nplan: 3 to add`);
    const writes = f.calls.filter((c) => c.method !== "GET");
    expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual([`POST ${REPO}/pullRequests/7/threads`, `PATCH ${REPO}/pullRequests/7/threads/100/comments/1`]);
    expect(writes[0]!.body).toEqual({ comments: [{ parentCommentId: 0, content: `${marker}\nplan: 2 to add`, commentType: 1 }], status: 1 });
    for (const c of f.calls) {
      expect(c.headers.Authorization).toBe("Bearer job-token");
      if (c.path !== "/acme/_apis/connectionData") expect(c.query.get("api-version")).toBe("7.1");
    }
  });

  test("a status goes on the commit and on each active pull request at that head, split into genre and name", async () => {
    const f = fakeAzure();
    await client(f).setStatus(SHA, { context: "chant/plan", state: "failure", description: "plan failed", url: "https://example.test/run" });
    const body = { state: "failed", description: "plan failed", targetUrl: "https://example.test/run", context: { genre: "chant", name: "plan" } };
    expect(f.statuses).toEqual([
      { where: "commit", body },
      { where: "pull request", body },
    ]);
  });

  test("approvals are the reviewers' votes: approved by a contributor counts, an author's or a non-contributor's does not, waiting for the author blocks", async () => {
    const approved = fakeAzure({ reviewers: [{ uniqueName: ALICE.uniqueName, vote: 10 }, { uniqueName: "bob@acme.example", vote: 10 }, { uniqueName: MALLORY.uniqueName, vote: 5 }] });
    const verdict = await client(approved).prApproved!(7, SHA, { forgeRule: true });
    expect(verdict.passed).toBe(true);
    expect(verdict.approvers).toEqual([ALICE.uniqueName]);
    expect(verdict.excluded.map((e) => e.login).sort()).toEqual(["bob@acme.example", MALLORY.uniqueName]);

    const waiting = await client(fakeAzure({ reviewers: [{ uniqueName: ALICE.uniqueName, vote: 10 }, { uniqueName: MALLORY.uniqueName, vote: -5 }] })).prApproved!(7, SHA, {});
    expect(waiting.passed).toBe(false);
    expect(waiting.reason).toMatch(/mallory@acme.example asked for changes/);

    const moved = await client(fakeAzure({ reviewers: [{ uniqueName: ALICE.uniqueName, vote: 10 }] })).prApproved!(7, "b".repeat(40), {});
    expect(moved.passed).toBe(false);
  });
});

describe("the comment poll on Azure DevOps (#5350)", () => {
  const words = resolveProductWords({ product: "plywood", commands: { plan: "plan", apply: "apply" } });
  const poll = (f: ReturnType<typeof fakeAzure>, log = memoryNoteLog()) => {
    const opts = { collectionUri: COLLECTION, project: "infra", repository: "live", token: "job-token", fetch: f.fetch };
    return pollNoteCommands({
      reads: azureDevOpsReads(opts),
      forge: azureDevOpsForge(opts),
      pipelines: azureDevOpsPipelines(opts),
      words,
      base: "main",
      roles: AZURE_DEVOPS_ROLES,
      runs: azureNoteRuns(),
      log,
      now: new Date("2026-12-14T10:10:00Z"),
    });
  };

  test("a contributor's plan comment runs the build validation again and gets one reply; a reader's is ignored; the next poll answers nothing", async () => {
    const f = fakeAzure();
    const asked = f.comment(ALICE, "/plywood plan");
    const ignored = f.comment(MALLORY, "/plywood plan", "2026-12-14T10:01:00Z");
    const log = memoryNoteLog();
    const first = await poll(f, log);
    expect(first.fail).toBeUndefined();
    expect(f.requeued).toEqual(["eval-build"]);
    const note = asked * AZURE_COMMENTS_PER_THREAD + 1;
    expect(first.outcomes.map((o) => [o.note, o.ran, o.replied])).toEqual([
      [note, true, true],
      [ignored * AZURE_COMMENTS_PER_THREAD + 1, false, false],
    ]);
    expect(first.outcomes[0]!.reason).toBe(`started pipeline ${COLLECTION}/infra/_git/live/pullrequest/7 to plan pull request 7 again for ${ALICE.uniqueName}`);
    expect(first.outcomes[1]!.reason).toMatch(/is read on the repository, below contribute/);
    const replies = f.threads.filter((t) => t.comments[0]!.author.id === BOT.id);
    expect(replies).toHaveLength(1);
    expect(replies[0]!.comments[0]!.content).toContain(`<!-- plywood:note=${note} -->`);

    const second = await poll(f, log);
    expect(second.outcomes.filter((o) => o.ran)).toEqual([]);
    expect(f.requeued).toEqual(["eval-build"]);
  });

  test("the poll's own reply is never read as a command, even when it quotes one", async () => {
    const f = fakeAzure();
    f.threads.push({ id: 5, comments: [{ id: 1, content: "/plywood plan", author: BOT, commentType: "text", publishedDate: "2026-12-14T10:00:00Z" }] });
    const polled = await poll(f);
    expect(polled.outcomes).toEqual([]);
    expect(f.requeued).toEqual([]);
  });

  test("an apply comment on an open pull request is answered with what the merge does, and nothing runs", async () => {
    const f = fakeAzure();
    f.comment(ALICE, "/plywood apply");
    const polled = await poll(f);
    expect(polled.outcomes.map((o) => [o.ran, o.replied])).toEqual([[false, true]]);
    expect(polled.outcomes[0]!.reason).toBe("pull request 7 is not merged, and this repository records a pull request's plan when it merges: a release deploys it");
    expect(f.requeued).toEqual([]);
  });
});
