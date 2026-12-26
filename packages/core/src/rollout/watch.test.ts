/** Which release a watch picks, what a bot's pull request does to it, and who may skip a soak on a real client. */
import { describe, expect, test } from "vitest";
import { resolveProductWords } from "../ci-product-words";
import type { ForgeFetch } from "../pr-forge";
import { rolloutForge, type CommitCheck, type ListedPullRequest } from "./forge";
import type { RolloutInFlight, RolloutResult } from "./walk";
import { describeWatch, pickRelease, watchExit, watchReleases, type WatchOptions } from "./watch";

const words = resolveProductWords({ product: "acme" });
const now = new Date("2026-01-10T00:00:00Z");

test("pickRelease takes the newest release the rule follows and that is old enough", async () => {
  const published = async (v: string) => ({ "1.3.0": "2026-01-09T00:00:00Z", "1.2.5": "2026-01-01T00:00:00Z" })[v];
  const pick = (rule: Parameters<typeof pickRelease>[2], versions = ["1.2.0", "2.0.0", "1.3.0", "1.2.5", "1.4.0-rc.1"]) => pickRelease("1.2.0", versions, rule, published, now);
  expect(await pick({})).toEqual({ to: "1.3.0", held: "2.0.0 is a major release and the rule follows patch, minor" });
  expect(await pick({ follow: ["major"] })).toEqual({ to: "2.0.0" });
  expect(await pick({ minAgeMs: 3 * 86_400_000 })).toEqual({ to: "1.2.5", held: "1.3.0 was published 24h ago, under the rule's least age" });
  expect(await pick({ minAgeMs: 1 }, ["1.2.9"])).toEqual({ held: "1.2.9 has no release date, so its age cannot be counted" });
  expect(await pick({}, ["1.2.0", "1.1.0"])).toEqual({});
});

const result = (over: Partial<RolloutResult> = {}): RolloutResult => ({ kind: "package", name: "net", from: "1.2.0", to: "1.3.0", mode: "apply", status: "opened", waves: [{ wave: 1, canary: false, parts: [] }], roots: [], tips: [], ...over });
async function watch(over: { prs?: ListedPullRequest[]; checks?: CommitCheck[]; inFlight?: RolloutInFlight[]; versions?: string[] | undefined; start?: WatchOptions["start"] } = {}) {
  const started: string[] = [];
  const watched = await watchReleases({
    subjects: [{ kind: "package", name: "net", pins: new Map([["1.2.0", ["a"]], ["1.3.0", ["b"]]]), ranges: ["c"], rule: {} }],
    sources: { versions: async () => ("versions" in over ? over.versions : ["1.3.0"]), published: async () => undefined },
    inFlight: over.inFlight ?? [],
    forge: {
      listPullRequests: async (prefix) => (over.prs ?? []).filter((p) => p.branch.startsWith(prefix)),
      findPullRequest: async () => ({ url: "u", state: "merged", body: "", mergeCommit: "sha" }),
      commitChecks: async () => over.checks ?? [],
    },
    start: over.start ?? (async (_s, from, to) => {
      started.push(`${from} -> ${to}`);
      return result();
    }),
    now,
    words,
  });
  return { ...watched[0]!, started };
}
const bot = (state: ListedPullRequest["state"], title = "Update net to v1.3.0"): ListedPullRequest => ({ branch: "renovate/net-1.x", url: "https://forge/9", title, state, body: "" });

describe("watchReleases", () => {
  test("starts a rollout from the newest version that has a release to move to", async () => {
    const w = await watch();
    expect([w.action, w.at, w.from, w.to, w.started]).toEqual(["started", ["1.3.0", "1.2.0"], "1.2.0", "1.3.0", ["1.2.0 -> 1.3.0"]]);
    expect(describeWatch([w])).toBe("package net 1.2.0 -> 1.3.0: started (1 wave); 1 root on a range is not followed");
  });

  test("a bot's pull request is the canary", async () => {
    const seen = async (state: ListedPullRequest["state"], ...checks: CommitCheck[]) => {
      const w = await watch({ prs: [bot(state)], checks });
      return [w.action, w.bot, w.started.length];
    };
    expect(await seen("open")).toEqual(["waiting-on-bot", "https://forge/9", 0]);
    expect(await seen("merged")).toEqual(["waiting-on-bot", "https://forge/9", 0]);
    expect(await seen("merged", { name: "apply/b", state: "failure" })).toEqual(["stopped", "https://forge/9", 0]);
    expect(await seen("merged", { name: "apply/b", state: "success" })).toEqual(["started", "https://forge/9", 1]);
    expect(await seen("closed")).toEqual(["stopped", "https://forge/9", 0]);
    // Another package's bump, or another version's, is no canary.
    expect((await watch({ prs: [bot("open", "Update net-utils to 1.3.0")] })).action).toBe("started");
    expect((await watch({ prs: [{ ...bot("open", "Update net to 1.3.01"), branch: "renovate/x" }] })).action).toBe("started");
  });

  test("a rollout in flight, one that ran, no list of releases and a run that throws", async () => {
    const flight = (action: RolloutInFlight["action"]): RolloutInFlight => ({ kind: "package", name: "net", to: "1.3.0", wave: 1, action, pullRequests: [] });
    expect((await watch({ inFlight: [flight("waiting")] })).action).toBe("in-flight");
    expect((await watch({ inFlight: [flight("done")] })).action).toBe("skipped");
    expect((await watch({ versions: undefined })).action).toBe("skipped");
    const failed = await watch({ start: async () => Promise.reject(new Error("no forge")) });
    expect([failed.action, failed.reason, watchExit([failed])]).toEqual(["failed", "no forge", 1]);
  });
});

test("rolloutForge counts a skip-soak only from a person who may write, and that the product lets", async () => {
  const pr = { number: 4, title: "t", body: "b", state: "closed", merged_at: "2026-01-02T00:00:00Z", merge_commit_sha: "m", html_url: "https://github.com/acme/infra/pull/4", head: { ref: "acme/rollout/x/wave-1", sha: "s", repo: { full_name: "acme/infra" } }, base: { ref: "main" }, updated_at: "2026-01-09T00:00:00Z" }; // the skip-soak note below came after the merge
  const note = (id: number, login: string, body: string) => ({ id, body, user: { login, id }, created_at: "2026-01-03T00:00:00Z" });
  const role: Record<string, string> = { ana: "write", rob: "read", cy: "admin" };
  const fetch: ForgeFetch = async (url) => {
    const path = new URL(url).pathname;
    const login = /collaborators\/(\w+)\/permission/.exec(path)?.[1];
    const page = Number(new URL(url).searchParams.get("page") ?? "1");
    const body = login
      ? { permission: role[login], role_name: role[login] }
      : path.endsWith("/comments")
        ? [note(1, "rob", "/acme skip-soak"), note(2, "cy", "/acme skip-soak"), note(3, "ana", "please /acme skip-soak"), note(4, "ana", "fine\n/acme  skip-soak")]
        : path.endsWith("/pulls")
          ? [pr]
          : path.endsWith("/check-runs")
            ? { check_runs: [{ id: 1, name: "apply/a", status: "completed", conclusion: "skipped" }, { id: 2, name: "apply/b", status: "in_progress" }] }
            : path.endsWith("/statuses") || path.endsWith("/status")
              ? { statuses: [{ context: "acme/apply", state: "error" }] }
              : {};
    return { ok: true, status: 200, text: async () => JSON.stringify(page > 1 && Array.isArray(body) ? [] : path.endsWith("/statuses") ? [{ context: "acme/apply", state: "error" }] : body) };
  };
  const logged: string[] = [];
  const forge = rolloutForge({ kind: "github", apiBase: "https://api.github.com", repo: "acme/infra", token: "t" } as unknown as Parameters<typeof rolloutForge>[0], {
    fetch,
    words,
    maySkip: async (login) => (login === "cy" ? { ok: false, reason: "cy is not listed" } : { ok: true }),
    log: (l) => logged.push(l),
  });
  expect(await forge.findPullRequest("acme/rollout/x/wave-1")).toEqual({ url: pr.html_url, state: "merged", body: "b", mergeCommit: "m", mergedAt: "2026-01-02T00:00:00Z" });
  expect(await forge.soakSkips!("acme/rollout/x/wave-1")).toEqual([{ by: "ana", url: pr.html_url }]);
  expect(logged).toEqual(["skip-soak by cy is not counted: cy is not listed"]);
  expect(await forge.commitChecks("m")).toEqual([{ name: "apply/a", state: "success" }, { name: "apply/b", state: "pending" }, { name: "acme/apply", state: "failure" }]);
});
