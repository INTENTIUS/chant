/**
 * The GCP lister over results trimmed from a real Cloud Asset read
 * (./testdata/gcp-small.json): IAM member grants, which no resource listing
 * holds, come from `searchAllIamPolicies` and sit on the listed resources as
 * `facts.accessBindings`; the scope carries the project's id and number,
 * since asset names use one or the other by type.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listCloud } from "./index";
import { fakeFetcher, json, refusingChains, steppingClock } from "./fakes";
import type { WireCall } from "./guard";
import { typeListing } from "../lifecycle/type-listing";
import { indexScopeKey } from "../lifecycle/index-document";

const fixture = JSON.parse(readFileSync(join(__dirname, "testdata", "gcp-small.json"), "utf8")) as { assets: Array<Record<string, unknown>>; iamPolicies: Array<Record<string, unknown>> };
const PROJECT = "demo-project-1";
const NUMBER = "100000000001";
const ENDPOINT = "http://localhost:4588/cloudasset";
const BUCKET = `//storage.googleapis.com/cs1-${PROJECT}-data`;
const SUBSCRIPTION = `//pubsub.googleapis.com/projects/${PROJECT}/subscriptions/cs1-jobs`;
const WORKER = `serviceAccount:cs1-worker@${PROJECT}.iam.gserviceaccount.com`;

function asset(opts: { iam: "ok" | "missing" }) {
  return (call: WireCall) => {
    const path = new URL(call.url).pathname;
    if (path.endsWith(":searchAllResources")) return json(200, { results: fixture.assets });
    if (path.endsWith(":searchAllIamPolicies")) {
      if (opts.iam === "missing") return json(404, { error: { code: 404, status: "NOT_FOUND", message: "Method not found." } });
      // A policy on a resource the run did not list is dropped.
      return json(200, { results: [...fixture.iamPolicies, { resource: "//pubsub.googleapis.com/projects/other/topics/x", policy: { bindings: [{ role: "roles/viewer", members: ["user:x"] }] } }] });
    }
    return undefined;
  };
}

const run = (fake: ReturnType<typeof fakeFetcher>, scopeId = PROJECT) =>
  listCloud(
    { substrate: "gcp", scopeId, types: "*", locations: "*" },
    { substrate: "gcp", gcp: { endpoint: ENDPOINT, token: null } },
    { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
  );

describe("gcp IAM policies on listed resources", () => {
  it("puts each policy's role and members on its resource", async () => {
    const fake = fakeFetcher(asset({ iam: "ok" }));
    const result = await run(fake);
    expect(fake.calls.map((c) => new URL(c.url).pathname.split(":").pop())).toEqual(["searchAllResources", "searchAllIamPolicies"]);

    const byName = new Map(result.resources.map((r) => [r.nativeId, r]));
    expect(byName.get(BUCKET)!.facts.accessBindings).toEqual([{ role: "roles/storage.objectAdmin", members: [WORKER] }]);
    expect(byName.get(SUBSCRIPTION)!.facts.accessBindings).toEqual([{ role: "roles/pubsub.subscriber", members: [WORKER] }]);
    expect(result.resources.filter((r) => r.facts.accessBindings).length).toBe(2);
    expect(JSON.stringify(result)).not.toContain("projects/other");

    const doc = typeListing(result, []);
    expect(doc.graph.nodes.find((n) => n.nativeId === BUCKET)!.listedFacts).toEqual({ accessBindings: [{ role: "roles/storage.objectAdmin", members: [WORKER] }] });
  });

  it("says the grants were not read when the IAM search fails, and keeps the listing", async () => {
    const result = await run(fakeFetcher(asset({ iam: "missing" })));
    expect(result.resources).toHaveLength(fixture.assets.length);
    expect(result.coverage.filter((c) => c.verdict === "listed").map((c) => c.listedType)).toEqual(expect.arrayContaining(["storage.googleapis.com/Bucket", "pubsub.googleapis.com/Subscription"]));
    expect(result.coverage.find((c) => c.listedType === "*")?.verdict).toBe("unsupported-kind");
    const note = result.notes.find((n) => n.message.startsWith("searchAllIamPolicies"))!;
    expect(note.code).toBe("read-failed");
    expect(note.message).toMatch(/says nothing about its grants/);
  });
});

describe("the project's id and number on the scope", () => {
  it("reads the number off the results when the run names the id", async () => {
    const result = await run(fakeFetcher(asset({ iam: "ok" })));
    expect(result.scope).toMatchObject({ scopeId: PROJECT, projectId: PROJECT, projectNumber: NUMBER });
    // A LogBucket is named by number, a Subscription by id: the scope equates them.
    expect(result.resources.some((r) => r.nativeId.includes(`/projects/${NUMBER}/`))).toBe(true);
    expect(result.resources.some((r) => r.nativeId.includes(`/projects/${PROJECT}/`))).toBe(true);
  });

  it("reads the id off the project's asset when the run names the number", async () => {
    const result = await run(fakeFetcher(asset({ iam: "ok" })), NUMBER);
    expect(result.scope).toMatchObject({ scopeId: NUMBER, projectId: PROJECT, projectNumber: NUMBER });
  });

  it("keeps both in the stamp and out of the scope key", async () => {
    const result = await run(fakeFetcher(asset({ iam: "ok" })));
    const doc = typeListing(result, []);
    expect(doc.stamp.scope).toMatchObject({ projectId: PROJECT, projectNumber: NUMBER });
    expect(doc.stamp.scopeKey).toBe(indexScopeKey({ kind: "cloud", substrate: "gcp", scopeId: PROJECT, locations: "*", types: "*" }));
  });
});

describe("people in a stored listing", () => {
  it("redacts user, group and domain members and keeps service accounts whole", async () => {
    const owner = { resource: `//cloudresourcemanager.googleapis.com/projects/${PROJECT}`, policy: { bindings: [
      { role: "roles/owner", members: ["user:Owner.Person@example.com"] },
      { role: "roles/editor", members: ["user:owner.person@example.com", "group:team@example.com", "domain:example.com", "deleted:user:gone@example.com?uid=123", WORKER] },
    ] } };
    const fake = fakeFetcher((call: WireCall) => {
      const path = new URL(call.url).pathname;
      if (path.endsWith(":searchAllResources")) return json(200, { results: [...fixture.assets, { name: `//run.googleapis.com/projects/${PROJECT}/locations/us-central1/services/api`, assetType: "run.googleapis.com/Service", project: `projects/${NUMBER}`, additionalAttributes: { creator: "owner.person@example.com", serviceAccount: `cs1-worker@${PROJECT}.iam.gserviceaccount.com` } }] });
      return json(200, { results: [owner] });
    });
    const result = await run(fake);
    const doc = typeListing(result, []);
    const text = JSON.stringify(doc);
    // No address of a person survives: every @ left belongs to a service account.
    for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g)) expect(m[0]).toMatch(/\.gserviceaccount\.com$/);
    expect(text.toLowerCase()).not.toContain("owner.person");
    expect(text).not.toContain("domain:example.com");

    const project = result.resources.find((r) => r.listedType === "cloudresourcemanager.googleapis.com/Project")!;
    const [editor, ownerBinding] = project.facts.accessBindings!;
    expect(editor.members).toContain(WORKER);
    expect(editor.members).toEqual(expect.arrayContaining([expect.stringMatching(/^user:redacted-[0-9a-f]{12}$/), expect.stringMatching(/^group:redacted-/), expect.stringMatching(/^domain:redacted-/), expect.stringMatching(/^deleted:user:redacted-/)]));
    // One person, two spellings, one redacted member: grants still compare equal.
    expect(ownerBinding.members[0]).toBe(editor.members.find((m) => m.startsWith("user:")));
  });
});

describe("child rows whose parent is gone", () => {
  const SECRET = `//secretmanager.googleapis.com/projects/${NUMBER}/secrets/cs1-app-queue`;
  const version = (n: number) => ({ name: `${SECRET}/versions/${n}`, assetType: "secretmanager.googleapis.com/SecretVersion", project: `projects/${NUMBER}`, parentFullResourceName: SECRET, parentAssetType: "secretmanager.googleapis.com/Secret" });
  const secret = { name: SECRET, assetType: "secretmanager.googleapis.com/Secret", project: `projects/${NUMBER}`, parentFullResourceName: `//cloudresourcemanager.googleapis.com/projects/${NUMBER}`, parentAssetType: "cloudresourcemanager.googleapis.com/Project" };
  const runWith = (results: unknown[], types: readonly string[] | "*" = "*") =>
    listCloud(
      { substrate: "gcp", scopeId: PROJECT, types, locations: "*" },
      { substrate: "gcp", gcp: { endpoint: ENDPOINT, token: null } },
      { fetcher: fakeFetcher((call: WireCall) => (call.url.includes(":searchAllResources") ? json(200, { results }) : json(200, {}))).fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
    );

  it("drops a deleted secret's lingering versions and says so", async () => {
    const result = await runWith([...fixture.assets, version(1), version(2)]);
    expect(result.resources.some((r) => r.listedType === "secretmanager.googleapis.com/SecretVersion")).toBe(false);
    const note = result.notes.find((n) => n.code === "orphaned-child")!;
    expect(note.listedType).toBe("secretmanager.googleapis.com/SecretVersion");
    expect(note.message).toMatch(/^2 secretmanager/);
    // The project itself, whose parent is outside any project search, stays.
    expect(result.resources.some((r) => r.listedType === "cloudresourcemanager.googleapis.com/Project")).toBe(true);
  });

  it("keeps versions whose secret is listed, and keeps them when the search did not cover the parent's type", async () => {
    expect((await runWith([...fixture.assets, secret, version(1)])).resources.filter((r) => r.listedType.endsWith("SecretVersion"))).toHaveLength(1);
    expect((await runWith([version(1)], ["secretmanager.googleapis.com/SecretVersion"])).resources).toHaveLength(1);
  });
});
