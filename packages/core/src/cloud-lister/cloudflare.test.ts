/**
 * The Cloudflare lister against a fake API. The answers are trimmed copies of
 * what a real account and zone returned for the small Cold Start estate on
 * 2026-12-13 (__fixtures__/cloudflare/), with the account and zone ids
 * replaced, the zone's name replaced by example.com, and the zone's own
 * records left out. The two records the custom domains added were seen in
 * the zone at teardown but not saved, so they are written here from what was
 * seen (type and host).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { listCloud, type CloudScope, type SubstrateTarget } from "./index";
import { CLOUDFLARE_KINDS } from "./cloudflare-kinds";
import { cloudflareTags, maskBindings } from "./cloudflare";
import { classifyCall, MutatingCallRefused } from "./guard";
import { fakeFetcher, json, refusingChains, steppingClock } from "./fakes";
import type { WireCall } from "./guard";
import type { WireResponse } from "./transport";
import { parseIndexArgs, scopeAndTarget } from "../lifecycle/cloud-index";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(here, "__fixtures__", "cloudflare", name), "utf8"));

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const BASE = "http://localhost:4010/client/v4";
const A = `/client/v4/accounts/${ACCOUNT}`;
const KV = "43ed8b0ddb244d0c83841ab42dbde76a";
const QUEUE_JOBS = "cf4b570370db40e6991ab8583c9cca02";
const QUEUE_DEAD = "c443a6c706f542c6b4042f679728e631";
const LIST = "23b935de7f71413891a915d2c2e0172b";
const ZONE = "023e105f4ecef8ad9ca31a8372d0c353";
const Z = `/client/v4/zones/${ZONE}`;

const ok = (result: unknown, extra: Record<string, unknown> = {}) => json(200, { success: true, errors: [], messages: [], result, ...extra });
const cfFail = (status: number, code: number, message: string, headers: Record<string, string> = {}) =>
  json(status, { success: false, errors: [{ code, message }], messages: [], result: null }, headers);

/** The estate's answers, by path. `over` replaces any of them. */
function estate(over: Record<string, (call: WireCall) => WireResponse | undefined> = {}) {
  const routes: Record<string, (call: WireCall) => WireResponse | undefined> = {
    [`${A}/workers/scripts`]: () => json(200, fixture("workers-scripts.json")),
    [`${A}/workers/scripts/cs1-api/settings`]: () => json(200, fixture("worker-settings-cs1-api.json")),
    [`${A}/workers/scripts/cs1-api/schedules`]: () => json(200, fixture("worker-schedules-cs1-api.json")),
    [`${A}/workers/scripts/cs1-api/subdomain`]: () => json(200, fixture("worker-subdomain-cs1-api.json")),
    [`${A}/workers/scripts/other-app/settings`]: () => ok({ bindings: [] }),
    [`${A}/workers/scripts/other-app/schedules`]: () => ok({ schedules: [] }),
    [`${A}/workers/scripts/other-app/subdomain`]: () => ok({ enabled: false, previews_enabled: false }),
    [`${A}/storage/kv/namespaces`]: () => json(200, fixture("kv-namespaces.json")),
    [`${A}/storage/kv/namespaces/${KV}/keys`]: () => json(200, fixture("kv-keys.json")),
    [`${A}/d1/database`]: () => json(200, fixture("d1-databases.json")),
    [`${A}/queues`]: () => json(200, fixture("queues.json")),
    [`${A}/queues/${QUEUE_JOBS}/consumers`]: () => json(200, fixture("queue-consumers.json")),
    [`${A}/queues/${QUEUE_DEAD}/consumers`]: () => ok([], { result_info: { page: 1, per_page: 100, count: 0, total_count: 0, total_pages: 0 } }),
    [`${A}/r2/buckets`]: () => json(200, fixture("r2-buckets.json")),
    [`${A}/r2/buckets/cs1-data/domains/custom`]: () => ok({ domains: [] }),
    [`${A}/access/apps`]: () => ok([], { result_info: { page: 1, per_page: 1000, count: 0, total_count: 0, total_pages: 0 } }),
    [`${A}/workers/domains`]: () => ok([], { result_info: { page: 1, per_page: 1, count: 0, total_count: 0 } }),
    [`${A}/access/groups`]: () => json(200, fixture("access-groups.json")),
    [`${A}/access/service_tokens`]: () => json(200, fixture("access-service-tokens.json")),
    [`${A}/rules/lists`]: () => json(200, fixture("lists.json")),
    [`${A}/rules/lists/${LIST}/items`]: () => json(200, fixture("list-items.json")),
    [`${A}/cfd_tunnel`]: () => json(200, fixture("tunnels.json")),
    ["/client/v4/zones"]: () => ok([], { result_info: { page: 1, per_page: 20, count: 0, total_count: 0, total_pages: 0 } }),
    ...over,
  };
  return fakeFetcher((call) => routes[new URL(call.url).pathname]?.(call));
}

const scope = (s: Partial<CloudScope> = {}): CloudScope => ({ substrate: "cloudflare", scopeId: ACCOUNT, locations: "*", types: "*", ...s });
const target = (t: Partial<{ token: string; endpoint: string }> = {}): SubstrateTarget => ({
  substrate: "cloudflare",
  cloudflare: { endpoint: BASE, token: "cf-test-token", minIntervalMs: 0, ...t },
});
const run = (fake: ReturnType<typeof fakeFetcher>, s: Partial<CloudScope> = {}, retryDelays: number[] = []) =>
  listCloud(scope(s), target(), { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays });

describe("listing cloudflare", () => {
  it("lists the estate's fourteen account kinds, one resource per object", async () => {
    const fake = estate();
    const result = await run(fake);
    const byType = (t: string) => result.resources.filter((r) => r.listedType === t);
    const counts = Object.fromEntries(CLOUDFLARE_KINDS.map((k) => [k.listedType, byType(k.listedType).length]));
    expect(counts).toEqual({
      "workers/scripts": 2,
      "workers/scripts/schedules": 1,
      "workers/scripts/subdomain": 1,
      "storage/kv/namespaces": 1,
      "storage/kv/namespaces/keys": 1,
      "d1/database": 1,
      queues: 2,
      "queues/consumers": 1,
      "r2/buckets": 1,
      "access/groups": 1,
      "access/service_tokens": 1,
      "rules/lists": 1,
      "rules/lists/items": 2,
      cfd_tunnel: 1,
      "r2/buckets/domains/custom": 0,
      "access/apps": 0,
      "workers/domains": 0,
      zones: 0,
      "zones/dns_records": 0,
      "zones/workers/routes": 0,
      "zones/rulesets": 0,
    });
    for (const c of fake.calls) expect(c.headers.authorization).toBe("Bearer cf-test-token");

    const script = byType("workers/scripts").find((r) => r.nativeId === "cs1-api")!;
    expect(script.id).toBe(`cloudflare/${ACCOUNT}/account/workers%2Fscripts/cs1-api`);
    expect(script.location).toBe("account");
    expect(script.cloudIds).toEqual([
      { kind: "provider-id", value: "cs1-api" },
      { kind: "import-id", value: `${ACCOUNT}/cs1-api` },
    ]);
    const bindings = (script.properties.settings as { bindings: Array<Record<string, unknown>> }).bindings;
    expect(bindings.find((b) => b.name === "ENV")).toEqual({ name: "ENV", text: "<masked>", type: "plain_text" });
    expect(bindings.find((b) => b.name === "CACHE")).toEqual({ name: "CACHE", namespace_id: KV, type: "kv_namespace" });
    expect(bindings.find((b) => b.name === "JOBS")).toEqual({ name: "JOBS", queue_name: "cs1-jobs", type: "queue" });
    expect(JSON.stringify(result)).not.toContain('"prod"');

    const key = byType("storage/kv/namespaces/keys")[0];
    expect(key.nativeId).toBe(`${KV}/greeting`);
    expect(key.cloudIds).toContainEqual({ kind: "import-id", value: `${ACCOUNT}/${KV}/greeting` });
    // Metadata is read for markers, never as tags; `demo` is not a marker key.
    expect(key.tags).toEqual({});
    expect(key.facts.markers).toBeUndefined();

    const consumer = byType("queues/consumers")[0];
    expect(consumer.cloudIds).toContainEqual({ kind: "import-id", value: `${ACCOUNT}/${QUEUE_JOBS}/42a4076759fd43fdb379f847f7cdf006` });
    expect(byType("r2/buckets")[0].cloudIds).toContainEqual({ kind: "import-id", value: `${ACCOUNT}/cs1-data/default` });
    expect(byType("access/groups")[0].cloudIds).toContainEqual({ kind: "import-id", value: `accounts/${ACCOUNT}/7a9aaf3f-97a4-40da-919d-4c09ba9428b1` });
    expect(byType("workers/scripts/schedules")[0].nativeId).toBe("cs1-api");
    expect(byType("workers/scripts/subdomain").map((r) => r.nativeId)).toEqual(["cs1-api"]);

    expect(result.coverage.filter((c) => c.verdict !== "listed")).toEqual([]);
    expect(result.coverage.map((c) => `${c.listedType}@${c.location}`)).toContain("zones/dns_records@*");
    expect(result.notes).toEqual([]);
  });

  it("asks for live tunnels only and drops a tombstone that comes back anyway", async () => {
    const tunnels = fixture("tunnels.json") as { result: Array<Record<string, unknown>> };
    tunnels.result.push({ ...tunnels.result[0], id: "dead-tunnel", name: "cs1-old", deleted_at: "2026-12-12T00:00:00Z" });
    const fake = estate({ [`${A}/cfd_tunnel`]: () => json(200, tunnels) });
    const result = await run(fake, { types: ["cfd_tunnel"] });
    const call = fake.calls.find((c) => c.url.includes("cfd_tunnel"))!;
    expect(new URL(call.url).searchParams.get("is_deleted")).toBe("false");
    expect(result.resources.map((r) => r.nativeId)).toEqual(["9c71adf1-68f6-4e2d-bdb8-72859512ea9d"]);
  });

  it("follows page numbers and cursors", async () => {
    const ns = (id: string, title: string) => ({ id, title, supports_url_encoding: true });
    const fake = estate({
      [`${A}/storage/kv/namespaces`]: (call) => {
        const page = new URL(call.url).searchParams.get("page");
        return page === "1"
          ? ok([ns(KV, "cs1-cache")], { result_info: { page: 1, per_page: 1, count: 1, total_count: 2, total_pages: 2 } })
          : ok([ns("b".repeat(32), "cs1-more")], { result_info: { page: 2, per_page: 1, count: 1, total_count: 2, total_pages: 2 } });
      },
      [`${A}/storage/kv/namespaces/${KV}/keys`]: (call) => {
        const cursor = new URL(call.url).searchParams.get("cursor");
        return cursor === "c2" ? ok([{ name: "two" }], { result_info: { count: 1, cursor: "" } }) : ok([{ name: "one" }], { result_info: { count: 1, cursor: "c2" } });
      },
      [`${A}/storage/kv/namespaces/${"b".repeat(32)}/keys`]: () => ok([], { result_info: { count: 0, cursor: "" } }),
    });
    const result = await run(fake, { types: ["storage/kv/namespaces", "storage/kv/namespaces/keys"] });
    expect(result.resources.filter((r) => r.listedType === "storage/kv/namespaces").map((r) => r.nativeId)).toEqual([KV, "b".repeat(32)]);
    expect(result.resources.filter((r) => r.listedType === "storage/kv/namespaces/keys").map((r) => r.nativeId)).toEqual([`${KV}/one`, `${KV}/two`]);
  });

  it("records a denied kind as not listed, never as empty, and keeps the rest", async () => {
    const fake = estate({
      [`${A}/access/groups`]: () => cfFail(403, 10000, "Authentication error"),
      [`${A}/r2/buckets`]: () => cfFail(403, 10042, "Please enable R2 through the Cloudflare Dashboard."),
      [`${A}/queues`]: () => cfFail(500, 10001, "internal"),
    });
    const result = await run(fake);
    const cov = (t: string) => result.coverage.find((c) => c.listedType === t)!;
    expect(cov("access/groups").verdict).toBe("no-credentials");
    expect(cov("r2/buckets").verdict).toBe("read-failed");
    expect(cov("queues").verdict).toBe("read-failed");
    expect(cov("queues/consumers")).toMatchObject({ verdict: "read-failed", detail: expect.stringMatching(/^its parent kind queues was not listed/) });
    expect(cov("d1/database").verdict).toBe("listed");
    expect(result.resources.some((r) => ["access/groups", "r2/buckets", "queues", "queues/consumers"].includes(r.listedType))).toBe(false);
    expect(result.notes.find((n) => n.listedType === "r2/buckets")?.message).toMatch(/R2 is not enabled on the account/);
    expect(result.notes.find((n) => n.listedType === "access/groups")?.code).toBe("no-credentials");
    // No consumer call was made under a queue list that failed.
    expect(fake.calls.some((c) => c.url.includes("/consumers"))).toBe(false);
  });

  it("stops the run at a persistent 429 rather than extend the lockout", async () => {
    const fake = estate({ [`${A}/workers/scripts`]: () => cfFail(429, 971, "Please wait and consider throttling your request speed", { "retry-after": "300" }) });
    const result = await run(fake);
    expect(fake.calls).toHaveLength(1);
    expect(result.resources).toEqual([]);
    expect(result.coverage.every((c) => c.verdict === "read-failed")).toBe(true);
    expect(result.notes.some((n) => /429 \(rate limited\); the lister stopped/.test(n.message))).toBe(true);
  });

  it("retries a 429 after its retry-after", async () => {
    let n = 0;
    const fake = estate({ [`${A}/d1/database`]: () => (n++ === 0 ? cfFail(429, 971, "slow down", { "retry-after": "0" }) : json(200, fixture("d1-databases.json"))) });
    const result = await run(fake, { types: ["d1/database"] }, [0]);
    expect(fake.calls).toHaveLength(2);
    expect(result.resources.map((r) => r.nativeId)).toEqual(["4912c39c-940e-43bd-b238-3aa2c14fdd00"]);
  });

  it("locates zone kinds at the zone's name and reads only the zones asked for", async () => {
    const fake = estate({
      ["/client/v4/zones"]: (call) => {
        expect(new URL(call.url).searchParams.get("account.id")).toBe(ACCOUNT);
        return ok(
          [
            { id: ZONE, name: "example.test", status: "active" },
            { id: "f".repeat(32), name: "other.test", status: "active" },
          ],
          { result_info: { page: 1, per_page: 20, count: 2, total_count: 2, total_pages: 1 } },
        );
      },
      [`/client/v4/zones/${ZONE}/dns_records`]: () =>
        ok([{ id: "372e67954025e0ba6aaa6d586b9e0b59", name: "www.example.test", type: "A", content: "192.0.2.1", comment: "cs", tags: ["owner:cs"] }], {
          result_info: { page: 1, per_page: 100, count: 1, total_count: 1, total_pages: 1 },
        }),
      [`/client/v4/zones/${ZONE}/workers/routes`]: () => ok([]),
      [`/client/v4/zones/${ZONE}/rulesets`]: () => ok([]),
    });
    const result = await run(fake, { locations: ["example.test"] });
    expect(fake.calls.some((c) => c.url.includes("/accounts/"))).toBe(false);
    expect(fake.calls.some((c) => c.url.includes("ffffffff"))).toBe(false);
    const record = result.resources.find((r) => r.listedType === "zones/dns_records")!;
    expect(record.location).toBe("example.test");
    expect(record.tags).toEqual({ owner: "cs" });
    expect(record.cloudIds).toContainEqual({ kind: "import-id", value: `${ZONE}/372e67954025e0ba6aaa6d586b9e0b59` });
    expect(result.resources.find((r) => r.listedType === "zones")!.location).toBe("example.test");
    expect(result.coverage).toEqual([
      { listedType: "zones", location: "example.test", verdict: "listed" },
      { listedType: "zones/dns_records", location: "example.test", verdict: "listed" },
      { listedType: "zones/rulesets", location: "example.test", verdict: "listed" },
      { listedType: "zones/workers/routes", location: "example.test", verdict: "listed" },
    ]);
    // The custom domains sit at the account, which was not asked for, so the records' makers are not told.
    expect(result.notes.map((n) => n.message)).toEqual([
      "zones/dns_records: which of these Cloudflare made was not told, because workers/domains and r2/buckets/domains/custom were not listed; none is marked platform-made",
    ]);
  });

  it("applies a tag filter after the listing and says so, to tags and not to metadata", async () => {
    const tokens = fixture("access-service-tokens.json") as { result: Array<Record<string, unknown>> };
    tokens.result[0].tags = { demo: "cs1" };
    const fake = estate({ [`${A}/access/service_tokens`]: () => json(200, tokens) });
    const result = await run(fake, { types: ["access/service_tokens", "storage/kv/namespaces/keys", "d1/database"], tagFilter: { demo: "cs1" } });
    expect(result.resources.map((r) => r.listedType)).toEqual(["access/service_tokens"]);
    expect(result.coverage.every((c) => c.verdict === "filtered")).toBe(true);
    expect(result.notes.map((n) => n.code)).toEqual(["tag-filter"]);
  });

  it("names a kind it has no list call for", async () => {
    const result = await run(estate(), { types: ["pages/projects"] });
    expect(result.coverage).toEqual([{ listedType: "pages/projects", location: "*", verdict: "unsupported-kind", detail: "no Cloudflare list call for this kind" }]);
    expect(result.notes[0].code).toBe("no-lister");
  });

  it("refuses to run without a token and sends nothing", async () => {
    const fake = estate();
    await expect(
      listCloud(scope(), { substrate: "cloudflare", cloudflare: { endpoint: BASE } }, { fetcher: fake.fetcher, chains: refusingChains() }),
    ).rejects.toThrow(/CLOUDFLARE_API_TOKEN/);
    expect(fake.calls).toEqual([]);
  });

  it("goes to api.cloudflare.com when no endpoint is named, and nowhere else", async () => {
    const fake = fakeFetcher((call) => (new URL(call.url).origin === "https://api.cloudflare.com" ? json(200, fixture("d1-databases.json")) : undefined));
    const result = await listCloud(scope({ types: ["d1/database"] }), { substrate: "cloudflare", cloudflare: { token: "t", minIntervalMs: 0 } }, { fetcher: fake.fetcher, chains: refusingChains(), retryDelays: [] });
    expect(fake.calls[0].url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database?page=1`);
    expect(result.resources).toHaveLength(1);
  });
});

describe("the cloudflare guard", () => {
  const call = (method: WireCall["method"], path: string): WireCall => ({ substrate: "cloudflare", method, url: `https://api.cloudflare.com/client/v4${path}`, headers: {} });

  it("admits the table's GETs", () => {
    expect(classifyCall(call("GET", `/accounts/${ACCOUNT}/workers/scripts`))).toBe("cloudflare:list");
    expect(classifyCall(call("GET", `/accounts/${ACCOUNT}/workers/scripts/cs1-api/settings`))).toBe("cloudflare:list");
    expect(classifyCall(call("GET", `/accounts/${ACCOUNT}/cfd_tunnel?is_deleted=false&page=2`))).toBe("cloudflare:list");
    expect(classifyCall(call("GET", `/zones?account.id=${ACCOUNT}`))).toBe("cloudflare:list");
  });

  it("refuses writes, other paths and other parameters", async () => {
    expect(classifyCall(call("DELETE", `/accounts/${ACCOUNT}/workers/scripts/cs1-api`))).toMatch(/^cloudflare:unknown/);
    expect(classifyCall(call("PUT", `/accounts/${ACCOUNT}/workers/scripts/cs1-api/schedules`))).toMatch(/^cloudflare:unknown/);
    expect(classifyCall(call("POST", `/accounts/${ACCOUNT}/d1/database`))).toMatch(/^cloudflare:unknown/);
    expect(classifyCall(call("GET", `/accounts/${ACCOUNT}/storage/kv/namespaces/${KV}/values/greeting`))).toMatch(/^cloudflare:unknown/);
    expect(classifyCall(call("GET", `/accounts/${ACCOUNT}/cfd_tunnel/abc/token`))).toMatch(/^cloudflare:unknown/);
    expect(classifyCall(call("GET", `/accounts/${ACCOUNT}/workers/scripts?download=1`))).toMatch(/^cloudflare:unknown/);
    const { Transport } = await import("./transport");
    await expect(new Transport({ fetcher: async () => json(200, {}) }).send(call("DELETE", `/accounts/${ACCOUNT}/queues/q`))).rejects.toBeInstanceOf(MutatingCallRefused);
  });
});

describe("cloudflare pieces", () => {
  it("reads tags off a map or a list", () => {
    const token = CLOUDFLARE_KINDS.find((k) => k.listedType === "access/service_tokens")!;
    const script = CLOUDFLARE_KINDS.find((k) => k.listedType === "workers/scripts")!;
    expect(cloudflareTags(token, { tags: { team: "cs" } })).toEqual({ team: "cs" });
    expect(cloudflareTags(script, { tags: ["tofu-estate=cs1", "plain"] })).toEqual({ "tofu-estate": "cs1", plain: "" });
    expect(cloudflareTags(script, { tags: null })).toEqual({});
  });

  it("masks binding values and keeps what they point at", () => {
    expect(
      maskBindings({ bindings: [{ name: "CFG", type: "json", json: { a: 1 } }, { name: "K", type: "secret_key", key_jwk: { k: "x" }, algorithm: { name: "HMAC" } }, { name: "B", type: "r2_bucket", bucket_name: "cs1-data" }] }),
    ).toEqual({
      bindings: [
        { name: "CFG", type: "json", json: "<masked>" },
        { name: "K", type: "secret_key", key_jwk: "<masked>", algorithm: "<masked>" },
        { name: "B", type: "r2_bucket", bucket_name: "cs1-data" },
      ],
    });
  });

  it("masks a service token's secret if a list ever returns it", async () => {
    const tokens = fixture("access-service-tokens.json") as { result: Array<Record<string, unknown>> };
    tokens.result[0].client_secret = "not-a-real-secret";
    const result = await run(estate({ [`${A}/access/service_tokens`]: () => json(200, tokens) }), { types: ["access/service_tokens"] });
    expect(result.resources[0].properties.client_secret).toBe("<masked>");
  });

  it("every row's parent comes before it, and every path is admitted by the guard", () => {
    const seen = new Set<string>();
    for (const k of CLOUDFLARE_KINDS) {
      if (k.parent) expect(seen.has(k.parent), k.listedType).toBe(true);
      seen.add(k.listedType);
      const path = k.path.replace(/\{[a-z]+\}/g, "x");
      expect(classifyCall({ substrate: "cloudflare", method: "GET", url: `https://api.cloudflare.com/client/v4${path}`, headers: {} }), k.listedType).toBe("cloudflare:list");
    }
  });

  it("index cloudflare takes the account and reads the token from CLOUDFLARE_API_TOKEN only", () => {
    const args = parseIndexArgs(["cloudflare", "--account", ACCOUNT, "--types", "workers/scripts"]);
    const { scope: s, target: t } = scopeAndTarget(args, { env: { CLOUDFLARE_API_TOKEN: "tok" }, cwd: "/", home: "/nonexistent", readFile: () => { throw new Error("no file is read"); } });
    expect(s).toEqual({ substrate: "cloudflare", scopeId: ACCOUNT, locations: "*", types: ["workers/scripts"] });
    expect(t).toEqual({ substrate: "cloudflare", cloudflare: { token: "tok" } });
    expect(() => scopeAndTarget(parseIndexArgs(["cloudflare"]), { env: {}, cwd: "/", home: "/" })).toThrow(/--account <id>/);
  });
});

/** The zone's answers, and the account kinds the zone estate adds. */
function zoneEstate(over: Record<string, (call: WireCall) => WireResponse | undefined> = {}) {
  const dns = fixture("dns-records.json") as { result: Array<Record<string, unknown>>; result_info: Record<string, unknown> };
  // Added by Cloudflare with the two custom domains: seen in the zone, not saved.
  dns.result.push(
    { id: "a".repeat(32), name: "cs1-worker.example.com", type: "AAAA", content: "100::", proxiable: true, proxied: true, ttl: 1, settings: {}, meta: {}, comment: null, tags: [] },
    { id: "c".repeat(32), name: "cs1-files.example.com", type: "CNAME", content: "public.r2.dev", proxiable: true, proxied: true, ttl: 1, settings: {}, meta: {}, comment: null, tags: [] },
  );
  dns.result_info = { ...dns.result_info, count: 13, total_count: 13 };
  return estate({
    ["/client/v4/zones"]: () => json(200, fixture("zones.json")),
    [`${Z}/dns_records`]: () => json(200, dns),
    [`${Z}/workers/routes`]: () => json(200, fixture("workers-routes.json")),
    [`${Z}/rulesets`]: () => json(200, fixture("rulesets.json")),
    [`${A}/access/apps`]: () => json(200, fixture("access-apps.json")),
    [`${A}/workers/domains`]: () => json(200, fixture("workers-domains.json")),
    [`${A}/r2/buckets/cs1-data/domains/custom`]: () => json(200, fixture("r2-custom-domains.json")),
    ...over,
  });
}

describe("listing a cloudflare zone", () => {
  it("lists the zone estate's kinds with the import ids terraform took", async () => {
    const result = await run(zoneEstate());
    const byType = (t: string) => result.resources.filter((r) => r.listedType === t);
    const importId = (t: string, i = 0) => byType(t)[i]?.cloudIds.find((c) => c.kind === "import-id")?.value;
    expect(byType("zones").map((r) => [r.location, r.nativeId])).toEqual([["example.com", ZONE]]);
    expect(byType("zones/dns_records")).toHaveLength(13);
    expect(byType("zones/dns_records").every((r) => r.location === "example.com")).toBe(true);
    expect(importId("zones/workers/routes")).toBe(`${ZONE}/db31c6b67f244996b83ac163e8080408`);
    expect(importId("workers/domains")).toBe(`${ACCOUNT}/70295780fb4044ebc03c9d3ccbae4802190186d7`);
    expect(byType("r2/buckets/domains/custom").map((r) => r.nativeId)).toEqual(["cs1-data/cs1-files.example.com"]);
    expect(importId("r2/buckets/domains/custom")).toBe(`${ACCOUNT}/cs1-data/cs1-files.example.com`);
    const custom = byType("zones/rulesets").find((r) => r.nativeId === "3ddec9629c0f4830932228eabea9d38b")!;
    expect(custom.cloudIds).toContainEqual({ kind: "import-id", value: `zones/${ZONE}/3ddec9629c0f4830932228eabea9d38b` });
    // The application's scope is not in the account's list, so it carries no import id.
    const app = byType("access/apps")[0];
    expect(app.cloudIds).toEqual([{ kind: "provider-id", value: "476511a9-2349-4ffb-97cd-0036519e51cd" }]);
    expect(result.coverage.filter((c) => c.verdict !== "listed")).toEqual([]);
    expect(result.coverage.filter((c) => c.listedType.startsWith("zones")).map((c) => c.location)).toEqual(["example.com", "example.com", "example.com", "example.com"]);
    expect(result.notes).toEqual([]);
  });

  it("marks what Cloudflare made, and nothing else", async () => {
    const result = await run(zoneEstate());
    const made = result.resources.filter((r) => r.facts.platformMade).map((r) => `${r.listedType} ${r.listedType === "zones/rulesets" ? r.properties.name : r.properties.name}`);
    expect(made.sort()).toEqual([
      "zones/dns_records cs1-files.example.com",
      "zones/dns_records cs1-worker.example.com",
      "zones/rulesets Cloudflare Managed Free Ruleset",
      "zones/rulesets Cloudflare Managed Response Firewall Default",
      "zones/rulesets Cloudflare Normalization Ruleset",
      "zones/rulesets DDoS L7 ruleset",
    ]);
    const worker = result.resources.find((r) => r.properties.name === "cs1-worker.example.com")!;
    expect(worker.facts.platformMade).toMatch(/^the host of Worker custom domain cs1-worker\.example\.com \(workers\/domains\)/);
  });

  it("reads the custom domains for the evidence when only DNS records are asked for, and says when it cannot", async () => {
    const fake = zoneEstate();
    const result = await run(fake, { types: ["zones/dns_records"] });
    expect(result.resources.map((r) => r.listedType).every((t) => t === "zones/dns_records")).toBe(true);
    expect(result.resources.filter((r) => r.facts.platformMade)).toHaveLength(2);
    expect(fake.calls.some((c) => c.url.includes("/workers/domains"))).toBe(true);

    const failing = await run(zoneEstate({ [`${A}/workers/domains`]: () => cfFail(403, 10000, "Authentication error") }), { types: ["zones/dns_records"] });
    expect(failing.resources.filter((r) => r.facts.platformMade)).toEqual([]);
    expect(failing.notes.map((n) => n.message)).toContain("zones/dns_records: which of these Cloudflare made was not told, because workers/domains was not listed; none is marked platform-made");
  });

  it("reads a marker from a DNS record's comment, says it came from the comment, and keeps it out of tags", async () => {
    const dns = fixture("dns-records.json") as { result: Array<Record<string, unknown>> };
    dns.result[0].comment = "tofu-estate=cs1 tofu-address=cloudflare_dns_record.api";
    dns.result[1].comment = "tofu-estate=from-comment";
    dns.result[1].tags = ["tofu-estate:from-tag"];
    const result = await run(zoneEstate({ [`${Z}/dns_records`]: () => json(200, dns) }), { types: ["zones/dns_records"] });
    const rec = (id: unknown) => result.resources.find((r) => r.nativeId === id)!;
    expect(rec(dns.result[0].id).facts.markers).toEqual({ owner: "cs1", address: "cloudflare_dns_record.api", encoding: "escaped", source: "live", carrier: "comment" });
    expect(rec(dns.result[0].id).tags).toEqual({});
    // A marker in the tags wins over one in the comment, and carries no carrier.
    expect(rec(dns.result[1].id).facts.markers).toEqual({ owner: "from-tag", encoding: "escaped", source: "live" });
    // The fixture's plain comments ("cs1 api") hold no marker.
    expect(result.resources.filter((r) => r.facts.markers)).toHaveLength(2);
  });

  it("reads a marker from a list's description and a KV key's metadata", async () => {
    const lists = fixture("lists.json") as { result: Array<Record<string, unknown>> };
    lists.result[0].description = "office egress; tofu-estate=cs1";
    const keys = fixture("kv-keys.json") as { result: Array<Record<string, unknown>> };
    keys.result[0].metadata = { "tofu-estate": "cs1", "tofu-address": "cloudflare_workers_kv.greeting" };
    const result = await run(estate({ [`${A}/rules/lists`]: () => json(200, lists), [`${A}/storage/kv/namespaces/${KV}/keys`]: () => json(200, keys) }), {
      types: ["rules/lists", "storage/kv/namespaces/keys"],
    });
    const of = (t: string) => result.resources.find((r) => r.listedType === t)!.facts.markers;
    expect(of("rules/lists")).toEqual({ owner: "cs1", encoding: "escaped", source: "live", carrier: "description" });
    expect(of("storage/kv/namespaces/keys")).toEqual({ owner: "cs1", address: "cloudflare_workers_kv.greeting", encoding: "escaped", source: "live", carrier: "metadata" });
  });

  it("every new row is measured and the guard admits its path", () => {
    for (const t of ["zones", "zones/dns_records", "zones/workers/routes", "zones/rulesets", "access/apps", "workers/domains", "r2/buckets/domains/custom"]) {
      expect(CLOUDFLARE_KINDS.find((k) => k.listedType === t)?.measured, t).toBe(true);
    }
    expect(classifyCall({ substrate: "cloudflare", method: "GET", url: `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/r2/buckets/cs1-data/domains/custom`, headers: {} })).toBe("cloudflare:list");
    expect(classifyCall({ substrate: "cloudflare", method: "GET", url: `https://api.cloudflare.com/client/v4/zones/${ZONE}/rulesets/abc`, headers: {} })).toMatch(/^cloudflare:unknown/);
  });
});
