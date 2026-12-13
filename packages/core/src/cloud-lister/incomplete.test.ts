/**
 * A listing known to be incomplete says so per type, so "not in the listing"
 * is never read as "absent": a paged read that stops at its page limit, a
 * Resource Graph result truncated with no token, and a requested Kubernetes
 * type whose group's discovery failed are each `read-failed` (or
 * `no-credentials`), never `listed` and never `unsupported-kind`.
 */
import { describe, expect, it } from "vitest";
import { listCloud } from "./index";
import { fakeFetcher, json, refusingChains, steppingClock } from "./fakes";
import type { WireCall } from "./guard";
import { GCP_SEARCHABLE_ASSET_TYPES } from "./gcp-searchable-types";
import { indexCoverageFor } from "../lifecycle/index-document";
import { indexAbsence } from "../lifecycle/index-diff";

const opts = (fake: ReturnType<typeof fakeFetcher>) => ({ fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] });

describe("a paged read that hits its page limit", () => {
  it("aws: the type is read-failed, and none of its pages is kept", async () => {
    let n = 0;
    const fake = fakeFetcher(() => json(200, { TypeName: "AWS::Logs::LogGroup", ResourceDescriptions: [{ Identifier: `g${n}`, Properties: "{}" }], NextToken: `t${++n}` }));
    const result = await listCloud(
      { substrate: "aws", scopeId: "000000000000", locations: ["us-east-1"], types: ["AWS::Logs::LogGroup"] },
      { substrate: "aws", aws: { endpoint: "http://localhost:4566", credentials: { accessKeyId: "test", secretAccessKey: "test" } } },
      opts(fake),
    );
    expect(fake.calls).toHaveLength(1000);
    expect(result.resources).toEqual([]);
    expect(result.coverage).toEqual([{ listedType: "AWS::Logs::LogGroup", location: "us-east-1", verdict: "read-failed", detail: expect.stringContaining("stopped after 1000 pages") }]);
  });
});

describe("a Resource Graph result truncated with no token", () => {
  it("is read-failed for every type it covered", async () => {
    const fake = fakeFetcher((call: WireCall) => {
      const { query } = JSON.parse(call.body ?? "{}") as { query: string };
      return query.startsWith("AuthorizationResources") ? json(200, { data: [] }) : json(200, { data: [{ id: "/subscriptions/s/resourceGroups/rg", type: "microsoft.resources/subscriptions/resourcegroups" }], resultTruncated: "true" });
    });
    const result = await listCloud(
      { substrate: "azure", scopeId: "00000000-0000-0000-0000-000000000001", types: "*", locations: "*" },
      { substrate: "azure", azure: { endpoint: "https://localhost:4577", token: "t" } },
      opts(fake),
    );
    expect(result.resources).toEqual([]);
    expect(result.coverage[0]).toEqual({ listedType: "*", location: "*", verdict: "read-failed", detail: "Resource Graph truncated the result and gave no $skipToken to page on" });
  });
});

describe("kubernetes discovery that failed", () => {
  const cluster = (call: WireCall) => {
    switch (new URL(call.url).pathname) {
      case "/api/v1":
        return json(200, { resources: [{ name: "configmaps", kind: "ConfigMap", namespaced: true, verbs: ["list"] }] });
      case "/apis":
        return json(200, { groups: [{ name: "apps", preferredVersion: { version: "v1" }, versions: [{ version: "v1" }] }] });
      case "/apis/apps/v1":
        return json(503, { kind: "Status", reason: "ServiceUnavailable", message: "the server is currently unable to handle the request" });
      case "/api/v1/configmaps":
        return json(200, { items: [] });
    }
    return undefined;
  };

  it("marks a requested type of the failed group read-failed, not unsupported", async () => {
    const result = await listCloud(
      { substrate: "kubernetes", scopeId: "kind-qfl", types: ["apps/v1/Deployment", "v1/ConfigMap", "example.com/v1/Widget"], locations: "*" },
      { substrate: "kubernetes", kubernetes: { server: "https://127.0.0.1:6443", token: "t" } },
      opts(fakeFetcher(cluster)),
    );
    expect(result.coverage).toEqual([
      { listedType: "apps/v1/Deployment", location: "*", verdict: "read-failed", detail: expect.stringContaining("discovery of apps/v1 failed") },
      { listedType: "example.com/v1/Widget", location: "*", verdict: "unsupported-kind", detail: expect.any(String) },
      { listedType: "v1/ConfigMap", location: "*", verdict: "listed" },
    ]);
    expect(result.notes.find((n) => n.listedType === "apps/v1")?.code).toBe("read-failed");
  });
});

describe("a named GCP type the search does not serve", () => {
  it("is unsupported-kind on its own, and the other named types are still listed", async () => {
    // The answer a real project gave for an asset type Cloud Asset search does not serve.
    const refusal = json(400, {
      error: {
        code: 400,
        status: "INVALID_ARGUMENT",
        message: "No supported asset type matches: storage.googleapis.com/NotAType. See the supported asset types page for searchable asset types.",
      },
    });
    const fake = fakeFetcher((call: WireCall) => {
      const url = new URL(call.url);
      if (url.pathname.endsWith(":searchAllIamPolicies")) return json(200, {});
      return url.searchParams.getAll("assetTypes").includes("storage.googleapis.com/NotAType")
        ? refusal
        : json(200, { results: [{ name: "//pubsub.googleapis.com/projects/demo-project-1/topics/t", assetType: "pubsub.googleapis.com/Topic", project: "projects/100000000001" }] });
    });
    const result = await listCloud(
      { substrate: "gcp", scopeId: "demo-project-1", types: ["pubsub.googleapis.com/Topic", "storage.googleapis.com/NotAType"], locations: "*" },
      { substrate: "gcp", gcp: { endpoint: "http://localhost:4588/cloudasset", token: null } },
      opts(fake),
    );
    expect(result.resources.map((r) => r.listedType)).toEqual(["pubsub.googleapis.com/Topic"]);
    expect(result.coverage).toEqual([
      { listedType: "pubsub.googleapis.com/Topic", location: "*", verdict: "listed" },
      { listedType: "storage.googleapis.com/NotAType", location: "*", verdict: "unsupported-kind", detail: expect.stringContaining("INVALID_ARGUMENT") },
    ]);
    expect(result.notes.find((n) => n.listedType === "storage.googleapis.com/NotAType")?.code).toBe("no-lister");
  });

  it("with every type, a note says the coverage names each searchable type", async () => {
    const fake = fakeFetcher(() => json(200, {}));
    const result = await listCloud(
      { substrate: "gcp", scopeId: "demo-project-1", types: "*", locations: "*" },
      { substrate: "gcp", gcp: { endpoint: "http://localhost:4588/cloudasset", token: null } },
      opts(fake),
    );
    expect(result.notes.find((n) => n.code === "no-lister")?.message).toMatch(/searchable asset types, and the coverage names each of them/);
  });
});

describe("every GCP type asked for", () => {
  // An asset type the published list marks as outside the search APIs.
  const UNSEARCHABLE = "compute.googleapis.com/GlobalAddress";
  const everyType = async (locations: "*" | string[], tagFilter?: Record<string, string>) => {
    const fake = fakeFetcher((call: WireCall) =>
      new URL(call.url).pathname.endsWith(":searchAllIamPolicies")
        ? json(200, {})
        : json(200, { results: [{ name: "//pubsub.googleapis.com/projects/demo-project-1/topics/t", assetType: "pubsub.googleapis.com/Topic", project: "projects/100000000001" }] }),
    );
    return listCloud(
      { substrate: "gcp", scopeId: "demo-project-1", types: "*", locations, ...(tagFilter ? { tagFilter } : {}) },
      { substrate: "gcp", gcp: { endpoint: "http://localhost:4588/cloudasset", token: null } },
      opts(fake),
    );
  };

  it("writes one entry per searchable type, and the rest read unsupported-kind", async () => {
    const result = await everyType("*");
    const listed = result.coverage.filter((c) => c.verdict === "listed").map((c) => c.listedType);
    expect(listed).toEqual([...GCP_SEARCHABLE_ASSET_TYPES].sort());
    expect(result.coverage.filter((c) => c.listedType === "*")).toEqual([{ listedType: "*", location: "*", verdict: "unsupported-kind", detail: expect.stringContaining("searchable asset types") }]);
  });

  it("never reads an unsearchable type as listed, for any location or filter", async () => {
    expect(GCP_SEARCHABLE_ASSET_TYPES).not.toContain(UNSEARCHABLE);
    for (const run of [await everyType("*"), await everyType(["us-central1", "global"]), await everyType("*", { env: "prod" })]) {
      const locations = run.scope.locations === "*" ? ["*", "us-central1", "global"] : run.scope.locations;
      for (const location of locations) {
        const entry = indexCoverageFor(run.coverage, UNSEARCHABLE, location);
        expect(entry?.verdict).toBe("unsupported-kind");
        expect(indexAbsence(run.coverage, UNSEARCHABLE, location)).toMatchObject({ kind: "not-observed", verdict: "unsupported-kind" });
      }
      expect(run.coverage.some((c) => c.listedType === UNSEARCHABLE)).toBe(false);
    }
  });

  it("still reads a searchable type with no objects as listed", async () => {
    const result = await everyType("*");
    expect(indexAbsence(result.coverage, "storage.googleapis.com/Bucket", "us")).toEqual({ kind: "removed" });
    expect(indexCoverageFor(result.coverage, "pubsub.googleapis.com/Topic", "global")?.verdict).toBe("listed");
  });
});
