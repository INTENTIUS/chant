import { describe, test, expect, vi, afterEach } from "vitest";
import { describeApplyConformance } from "@intentius/chant-test-utils";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  resolveEndpoint,
  parsePlan,
  isAppRequest,
  isMachineRequest,
  isVolumeRequest,
  isIpRequest,
  isCertRequest,
  isSecretRequest,
  resourceAppSegment,
  secretNameSegment,
  machineAppSegment,
  resolveApp,
  appNameFromRequest,
  isChantOwned,
  configEqual,
  isLeaseConflict,
  ipType,
  declaredIpType,
  applyApp,
  applyMachine,
  applyVolume,
  applyIp,
  applyCert,
  applySecret,
  destroyMachine,
  pruneMachines,
  pruneVolumes,
  pruneIps,
  pruneCerts,
  pruneSecrets,
  acquireLease,
  withLease,
  waitForMachine,
  skipsLaunch,
  machineSchedule,
  flyApply,
  flyDelete,
  toApplyResult,
  listCerts,
  isVolumeId,
  pickVolume,
  resolveMountsWith,
  volumeAliases,
  alignMountsWithLive,
  type FlapsVolume,
  type FlyPlan,
  CERT_PAGE_LIMIT,
  MAX_CERT_PAGES,
  DEFAULT_FLAPS_BASE_URL,
  LEASE_NONCE_HEADER,
  type FlyHttp,
  type FlapsRequest,
  type ApplyCtx,
} from "./fly-apply";
import { createMachinesFake, CERT_PAGE_DEFAULT } from "./machines-fake";

const CTX: ApplyCtx = { base: "http://localhost:4280" };
const NO_WAIT = { intervalMs: 0, deadlineMs: 5_000 };

const OWNED_META = { "managed-by": "chant" };

function machineConfig(image: string): Record<string, unknown> {
  return { image, metadata: { ...OWNED_META } };
}

/** A scripted flaps machine as flaps would return it from list/get/create. */
function liveMachine(
  name: string,
  image: string,
  extra: Partial<{ id: string; state: string; instance_id: string; owned: boolean }> = {},
): Record<string, unknown> {
  const metadata = extra.owned === false ? { role: "db" } : { ...OWNED_META };
  return {
    id: extra.id ?? `m-${name}`,
    name,
    state: extra.state ?? "started",
    instance_id: extra.instance_id ?? "INST0",
    config: { image, metadata },
  };
}

// ── Pure helpers ────────────────────────────────────────────────────────────

describe("resolveEndpoint (D3)", () => {
  test("explicit arg wins", () => {
    expect(resolveEndpoint({ endpoint: "http://localhost:4280/" }, {} as NodeJS.ProcessEnv)).toBe(
      "http://localhost:4280",
    );
  });

  test("FLY_FLAPS_BASE_URL env when no arg", () => {
    expect(resolveEndpoint({}, { FLY_FLAPS_BASE_URL: "http://mf:4280" } as NodeJS.ProcessEnv)).toBe(
      "http://mf:4280",
    );
  });

  test("arg beats env", () => {
    expect(
      resolveEndpoint({ endpoint: "http://arg:1" }, { FLY_FLAPS_BASE_URL: "http://env:2" } as NodeJS.ProcessEnv),
    ).toBe("http://arg:1");
  });

  test("default is real Fly", () => {
    expect(resolveEndpoint({}, {} as NodeJS.ProcessEnv)).toBe(DEFAULT_FLAPS_BASE_URL);
  });
});

describe("plan classification + app resolution", () => {
  test("isAppRequest / isMachineRequest", () => {
    expect(isAppRequest({ endpoint: "/v1/apps", method: "POST", body: {} })).toBe(true);
    expect(isMachineRequest({ endpoint: "/v1/apps", method: "POST", body: {} })).toBe(false);
    expect(isMachineRequest({ endpoint: "/v1/apps/foo/machines", method: "POST", body: {} })).toBe(true);
    expect(isAppRequest({ endpoint: "/v1/apps/foo/machines", method: "POST", body: {} })).toBe(false);
  });

  test("machineAppSegment + resolveApp with placeholder", () => {
    expect(machineAppSegment("/v1/apps/foo/machines")).toBe("foo");
    expect(machineAppSegment("/v1/apps/{app}/machines")).toBe("{app}");
    expect(resolveApp("foo", undefined)).toBe("foo");
    expect(resolveApp("{app}", "sole")).toBe("sole");
    expect(() => resolveApp("{app}", undefined)).toThrow(/placeholder/);
  });

  test("appNameFromRequest / parsePlan", () => {
    expect(appNameFromRequest({ endpoint: "/v1/apps", method: "POST", body: { app_name: "a" } })).toBe("a");
    expect(parsePlan('{"a":{"endpoint":"/v1/apps","method":"POST","body":{}}}')).toHaveProperty("a");
  });

  test("isChantOwned only for the exact marker", () => {
    expect(isChantOwned({ "managed-by": "chant" })).toBe(true);
    expect(isChantOwned({ "managed-by": "other" })).toBe(false);
    expect(isChantOwned(undefined)).toBe(false);
  });

  test("configEqual is order-insensitive, catches image drift", () => {
    expect(configEqual({ image: "a", metadata: { x: "1", y: "2" } }, { metadata: { y: "2", x: "1" }, image: "a" })).toBe(
      true,
    );
    expect(configEqual({ image: "a" }, { image: "b" })).toBe(false);
  });

  const service = (autostop: unknown) => ({ image: "a", services: [{ internal_port: 80, autostop }] });

  test.each([
    ["off", false],
    ["stop", true],
    ["suspend", "suspend"],
  ])("configEqual: autostop %j matches the read-back %j", (declared, live) => {
    expect(configEqual(service(declared), service(live))).toBe(true);
  });

  test.each([
    ["off", true],
    ["stop", false],
    ["stop", "suspend"],
    ["suspend", true],
    ["off", undefined],
  ])("configEqual: autostop %j differs from %j", (declared, live) => {
    expect(configEqual(service(declared), service(live))).toBe(false);
  });

  test("isLeaseConflict: 409 lease bodies only", () => {
    expect(isLeaseConflict(409, '{"code":"lease_currently_held"}')).toBe(true);
    expect(isLeaseConflict(409, '{"error":"machine is leased; supply the header"}')).toBe(true);
    expect(isLeaseConflict(409, '{"error":"app already exists"}')).toBe(false);
    expect(isLeaseConflict(200, "lease")).toBe(false);
  });
});

// ── applyApp ────────────────────────────────────────────────────────────────

describe("applyApp", () => {
  const req: FlapsRequest = { endpoint: "/v1/apps", method: "POST", body: { app_name: "demo", org_slug: "personal" } };

  test("absent (GET 404) → create (POST /v1/apps)", async () => {
    const calls: Array<{ method: string; url: string }> = [];
    const http: FlyHttp = async (method, url) => {
      calls.push({ method, url });
      return method === "GET" ? { status: 404, text: "" } : { status: 201, text: "{}" };
    };
    expect(await applyApp(CTX, req, http)).toEqual({ app: "demo", created: true });
    expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);
  });

  test("present (GET 200) → no create", async () => {
    const http: FlyHttp = async (method) => (method === "GET" ? { status: 200, text: "{}" } : { status: 500, text: "" });
    expect(await applyApp(CTX, req, http)).toEqual({ app: "demo", created: false });
  });

  /** An app that appears between the lookup and the create, which then answers `refusal`. */
  const raced = (refusal: { status: number; text: string }, mine = true): FlyHttp => {
    let gets = 0;
    return async (method) => {
      if (method === "GET") return gets++ > 0 && mine ? { status: 200, text: "{}" } : { status: 404, text: "" };
      return refusal;
    };
  };
  const taken = { status: 422, text: JSON.stringify({ error: "Name has already been taken", status: "name_taken" }) };

  test.each([
    ["409", { status: 409, text: JSON.stringify({ error: "app already exists" }) }],
    ["422 name_taken", taken],
  ])("a raced create answered %s is an existing app", async (_label, refusal) => {
    expect(await applyApp(CTX, req, raced(refusal))).toEqual({ app: "demo", created: false });
  });

  test("name_taken by an app this token cannot read fails", async () => {
    await expect(applyApp(CTX, req, raced(taken, false))).rejects.toThrow(/app demo create failed \(422\).*name_taken/);
  });

  test("any other 422 fails", async () => {
    await expect(applyApp(CTX, req, raced({ status: 422, text: JSON.stringify({ error: "invalid org" }) }))).rejects.toThrow(/create failed \(422\)/);
  });
});

// ── applyMachine ─────────────────────────────────────────────────────────────

describe("applyMachine create → wait", () => {
  test("create posts, then waits on the new instance_id", async () => {
    const waits: string[] = [];
    const http: FlyHttp = async (method, url) => {
      if (method === "GET" && url.endsWith("/machines")) return { status: 200, text: "[]" }; // list: none
      if (method === "POST" && url.endsWith("/machines")) {
        return { status: 200, text: JSON.stringify({ id: "m1", name: "web", state: "creating", instance_id: "NEW1", config: machineConfig("img:1") }) };
      }
      if (method === "GET" && url.includes("/wait")) {
        waits.push(url);
        return { status: 200, text: JSON.stringify({ ok: true }) };
      }
      return { status: 500, text: url };
    };
    const req: FlapsRequest = { endpoint: "/v1/apps/demo/machines", method: "POST", body: { name: "web", config: machineConfig("img:1") } };
    const res = await applyMachine(CTX, "demo", "web-entity", req, http, undefined, NO_WAIT);
    expect(res).toEqual({ action: "created", id: "m1", name: "web" });
    expect(waits).toHaveLength(1);
    expect(waits[0]).toContain("state=started");
    expect(waits[0]).toContain("version=NEW1");
  });

  test("re-apply with an unchanged config is a no-op (no POST, no wait)", async () => {
    const methods: string[] = [];
    const http: FlyHttp = async (method, url) => {
      methods.push(`${method} ${url.includes("/wait") ? "wait" : url.endsWith("/machines") ? "machines" : "other"}`);
      if (method === "GET" && url.endsWith("/machines")) {
        return { status: 200, text: JSON.stringify([liveMachine("web", "img:1")]) };
      }
      return { status: 500, text: "" };
    };
    const req: FlapsRequest = { endpoint: "/v1/apps/demo/machines", method: "POST", body: { name: "web", config: machineConfig("img:1") } };
    const res = await applyMachine(CTX, "demo", "web", req, http, undefined, NO_WAIT);
    expect(res).toEqual({ action: "noop", id: "m-web", name: "web" });
    expect(methods).toEqual(["GET machines"]); // list only
  });

  test("image change → lease → update → wait on the NEW version", async () => {
    const seen: string[] = [];
    const nonces: string[] = [];
    const http: FlyHttp = async (method, url, _body, headers) => {
      if (method === "GET" && url.endsWith("/machines")) {
        return { status: 200, text: JSON.stringify([liveMachine("web", "img:1", { instance_id: "OLD" })]) };
      }
      if (method === "POST" && url.endsWith("/lease")) {
        return { status: 200, text: JSON.stringify({ status: "success", data: { nonce: "N1" } }) };
      }
      if (method === "POST" && /\/machines\/m-web$/.test(url)) {
        seen.push("update");
        nonces.push(headers?.[LEASE_NONCE_HEADER] ?? "");
        return { status: 200, text: JSON.stringify({ id: "m-web", name: "web", state: "replacing", instance_id: "NEW2", config: machineConfig("img:2") }) };
      }
      if (method === "DELETE" && url.endsWith("/lease")) return { status: 200, text: "{}" };
      if (method === "GET" && url.includes("/wait")) {
        seen.push(url.includes("version=NEW2") ? "wait-new" : "wait-old");
        return { status: 200, text: JSON.stringify({ ok: true }) };
      }
      return { status: 500, text: url };
    };
    const req: FlapsRequest = { endpoint: "/v1/apps/demo/machines", method: "POST", body: { name: "web", config: machineConfig("img:2") } };
    const res = await applyMachine(CTX, "demo", "web", req, http, undefined, NO_WAIT);
    expect(res).toEqual({ action: "updated", id: "m-web", name: "web" });
    expect(seen).toEqual(["update", "wait-new"]);
    expect(nonces).toEqual(["N1"]);
  });
});

// ── lease-conflict retry (the crown-jewel path) ──────────────────────────────

describe("lease-conflict retry", () => {
  test("mutation 409 (stale nonce) → re-acquire fresh nonce → retry succeeds", async () => {
    // Scripted flaps: acquire yields N1 then N2; the first update (nonce N1)
    // 409s as leased, the second (nonce N2) succeeds.
    const acquired = ["N1", "N2"];
    let acquireIdx = 0;
    const updateNonces: string[] = [];
    const http: FlyHttp = async (method, url, _body, headers) => {
      if (method === "GET" && url.endsWith("/machines")) {
        return { status: 200, text: JSON.stringify([liveMachine("web", "img:1")]) };
      }
      if (method === "POST" && url.endsWith("/lease")) {
        return { status: 200, text: JSON.stringify({ status: "success", data: { nonce: acquired[acquireIdx++] } }) };
      }
      if (method === "POST" && /\/machines\/m-web$/.test(url)) {
        const nonce = headers?.[LEASE_NONCE_HEADER] ?? "";
        updateNonces.push(nonce);
        if (nonce === "N1") {
          return { status: 409, text: JSON.stringify({ error: "machine is leased; supply the fly-machine-lease-nonce header", status: 409 }) };
        }
        return { status: 200, text: JSON.stringify({ id: "m-web", name: "web", state: "replacing", instance_id: "NEW9", config: machineConfig("img:2") }) };
      }
      if (method === "DELETE" && url.endsWith("/lease")) return { status: 200, text: "{}" };
      if (method === "GET" && url.includes("/wait")) return { status: 200, text: JSON.stringify({ ok: true }) };
      return { status: 500, text: url };
    };
    const req: FlapsRequest = { endpoint: "/v1/apps/demo/machines", method: "POST", body: { name: "web", config: machineConfig("img:2") } };
    const res = await applyMachine(CTX, "demo", "web", req, http, undefined, NO_WAIT);
    expect(res.action).toBe("updated");
    // Each attempt carried the nonce it acquired: stale N1 first, fresh N2 on retry.
    expect(updateNonces).toEqual(["N1", "N2"]);
    expect(acquireIdx).toBe(2); // acquired twice
  });

  test("acquireLease retries once past a lease_currently_held 409", async () => {
    let n = 0;
    const http: FlyHttp = async () => {
      n++;
      if (n === 1) {
        return { status: 409, text: JSON.stringify({ status: "error", code: "lease_currently_held", message: "machine lease currently held" }) };
      }
      return { status: 200, text: JSON.stringify({ status: "success", data: { nonce: "FRESH" } }) };
    };
    expect(await acquireLease(CTX, "demo", "m1", http)).toBe("FRESH");
    expect(n).toBe(2);
  });

  test("withLease releases the last-acquired nonce", async () => {
    let released = "";
    const http: FlyHttp = async (method, url, _body, headers) => {
      if (method === "POST" && url.endsWith("/lease")) return { status: 200, text: JSON.stringify({ status: "success", data: { nonce: "NON" } }) };
      if (method === "DELETE" && url.endsWith("/lease")) {
        released = headers?.[LEASE_NONCE_HEADER] ?? "";
        return { status: 200, text: "{}" };
      }
      return { status: 200, text: "{}" };
    };
    await withLease(CTX, "demo", "m1", http, undefined, async (nonce) => {
      expect(nonce).toBe("NON");
      return { status: 200, text: "{}" };
    });
    expect(released).toBe("NON");
  });
});

// ── owned-only prune (D2) ─────────────────────────────────────────────────────

describe("owned-only prune", () => {
  test("unmarked machine survives; owned-but-undeclared is destroyed", async () => {
    const destroyed: string[] = [];
    const http: FlyHttp = async (method, url) => {
      if (method === "GET" && url.endsWith("/machines")) {
        return {
          status: 200,
          text: JSON.stringify([
            liveMachine("web", "img:1", { id: "m-web" }), // owned + declared → keep
            liveMachine("orphan", "img:1", { id: "m-orphan" }), // owned + not declared → destroy
            liveMachine("legacy", "img:1", { id: "m-legacy", owned: false }), // unmarked → never touch
          ]),
        };
      }
      if (method === "POST" && url.endsWith("/lease")) return { status: 200, text: JSON.stringify({ status: "success", data: { nonce: "N" } }) };
      if (method === "POST" && url.endsWith("/stop")) return { status: 200, text: "{}" };
      if (method === "DELETE" && /\/machines\/[^/]+$/.test(url)) {
        destroyed.push(url.split("/").pop() ?? "");
        return { status: 200, text: "{}" };
      }
      if (method === "DELETE" && url.endsWith("/lease")) return { status: 200, text: "{}" };
      if (method === "GET" && url.includes("/wait")) return { status: 200, text: JSON.stringify({ ok: true }) };
      return { status: 500, text: url };
    };
    const pruned = await pruneMachines(CTX, "demo", new Set(["web"]), http, undefined, NO_WAIT);
    expect(pruned).toEqual([{ app: "demo", name: "orphan", id: "m-orphan" }]);
    expect(destroyed).toEqual(["m-orphan"]); // legacy (unmarked) never destroyed
  });
});

/**
 * #3115: flaps destroys a machine only when it is stopped (or suspended,
 * failed) unless the DELETE carries ?force=true; a bare DELETE on a
 * started machine is a 412 failed_precondition. The in-memory flaps answers the
 * same way, so a bare delete of a running machine fails here.
 */
describe("destroying a running machine (#3115)", () => {
  const app = { endpoint: "/v1/apps", method: "POST", body: { app_name: "demo" } };
  const machine = (name: string) => ({
    endpoint: "/v1/apps/demo/machines",
    method: "POST",
    body: { name, config: { image: "nginx", metadata: { ...OWNED_META } } },
  });
  const planWith = (entries: Record<string, unknown>): string => {
    const dir = mkdtempSync(join(tmpdir(), "fly-3115-"));
    const planPath = join(dir, "plan.json");
    writeFileSync(planPath, JSON.stringify(entries));
    return planPath;
  };

  /** A scripted flaps that records each call and answers like Fly for one machine `m1` in `state`. */
  function scripted(state: string, overrides: (method: string, url: string) => { status: number; text: string } | undefined = () => undefined) {
    const calls: string[] = [];
    const http: FlyHttp = async (method, url) => {
      const path = url.replace(CTX.base, "");
      calls.push(`${method} ${path}`);
      const o = overrides(method, path);
      if (o) return o;
      if (method === "POST" && path.endsWith("/lease")) return { status: 200, text: JSON.stringify({ data: { nonce: "N" } }) };
      if (method === "DELETE" && path.endsWith("/lease")) return { status: 200, text: "{}" };
      if (method === "POST" && path.endsWith("/stop")) { state = "stopped"; return { status: 200, text: "{}" }; }
      if (method === "GET" && path.includes("/wait")) {
        const want = new URL(url).searchParams.get("state");
        return { status: 200, text: JSON.stringify({ ok: want === "destroyed" || want === state }) };
      }
      if (method === "DELETE" && /\/machines\/m1(\?force=true)?$/.test(path)) {
        if (!path.endsWith("?force=true") && !["stopped", "suspended", "failed"].includes(state)) {
          return { status: 412, text: JSON.stringify({ error: "failed_precondition: unable to destroy machine, not currently stopped" }) };
        }
        return { status: 200, text: "{}" };
      }
      return { status: 500, text: `unscripted: ${method} ${path}` };
    };
    return { http, calls };
  }
  const mutations = (calls: string[]) => calls.filter((c) => !c.startsWith("GET"));

  test("a started machine is stopped under a lease, waited to stopped, then destroyed under a lease", async () => {
    const { http, calls } = scripted("started");
    await destroyMachine(CTX, "demo", "m1", http, undefined, { ...NO_WAIT, state: "started" });
    expect(calls).toEqual([
      "POST /v1/apps/demo/machines/m1/lease",
      "POST /v1/apps/demo/machines/m1/stop",
      "DELETE /v1/apps/demo/machines/m1/lease",
      "GET /v1/apps/demo/machines/m1/wait?state=stopped&timeout=60",
      "POST /v1/apps/demo/machines/m1/lease",
      "DELETE /v1/apps/demo/machines/m1",
      "DELETE /v1/apps/demo/machines/m1/lease",
      "GET /v1/apps/demo/machines/m1/wait?state=destroyed&timeout=60",
    ]);
  });

  test.each(["stopped", "suspended", "failed"])("a %s machine is destroyed without a stop", async (state) => {
    const { http, calls } = scripted(state);
    await destroyMachine(CTX, "demo", "m1", http, undefined, { ...NO_WAIT, state });
    expect(mutations(calls)).toEqual([
      "POST /v1/apps/demo/machines/m1/lease",
      "DELETE /v1/apps/demo/machines/m1",
      "DELETE /v1/apps/demo/machines/m1/lease",
    ]);
  });

  test("a created machine is destroyed with force and no stop", async () => {
    const { http, calls } = scripted("created");
    await destroyMachine(CTX, "demo", "m1", http, undefined, { ...NO_WAIT, state: "created" });
    expect(mutations(calls)).toEqual([
      "POST /v1/apps/demo/machines/m1/lease",
      "DELETE /v1/apps/demo/machines/m1?force=true",
      "DELETE /v1/apps/demo/machines/m1/lease",
    ]);
  });

  test("the in-memory flaps refuses a bare DELETE on a created machine", async () => {
    const fake = createMachinesFake();
    await fake.http("POST", `${CTX.base}/v1/apps`, { app_name: "demo" });
    const made = await fake.http("POST", `${CTX.base}/v1/apps/demo/machines`, { name: "web", skip_launch: true, config: {} });
    const { id } = JSON.parse(made.text) as { id: string };
    expect((await fake.http("DELETE", `${CTX.base}/v1/apps/demo/machines/${id}`)).status).toBe(412);
  });

  test("a stopping machine is waited on, not stopped again", async () => {
    const { http, calls } = scripted("stopped");
    await destroyMachine(CTX, "demo", "m1", http, undefined, { ...NO_WAIT, state: "stopping" });
    expect(calls).not.toContain("POST /v1/apps/demo/machines/m1/stop");
    expect(calls).toContain("GET /v1/apps/demo/machines/m1/wait?state=stopped&timeout=60");
  });

  test("force sends DELETE ?force=true and no stop", async () => {
    const { http, calls } = scripted("started");
    await destroyMachine(CTX, "demo", "m1", http, undefined, { ...NO_WAIT, state: "started", force: true });
    expect(mutations(calls)).toEqual([
      "POST /v1/apps/demo/machines/m1/lease",
      "DELETE /v1/apps/demo/machines/m1?force=true",
      "DELETE /v1/apps/demo/machines/m1/lease",
    ]);
  });

  test("a 412 from the delete (state unknown, or started since the list) gets one stop and a retry", async () => {
    const { http, calls } = scripted("started");
    await destroyMachine(CTX, "demo", "m1", http, undefined, NO_WAIT);
    expect(mutations(calls).filter((c) => !c.endsWith("/lease"))).toEqual([
      "DELETE /v1/apps/demo/machines/m1",
      "POST /v1/apps/demo/machines/m1/stop",
      "DELETE /v1/apps/demo/machines/m1",
    ]);
  });

  test("a stop that never reaches stopped fails naming the machine, and no delete is sent", async () => {
    const { http, calls } = scripted("started", (method, path) =>
      method === "POST" && path.endsWith("/stop") ? { status: 200, text: "{}" } : undefined,
    );
    await expect(
      destroyMachine(CTX, "demo", "m1", http, undefined, { intervalMs: 0, deadlineMs: 20, state: "started", name: "web" }),
    ).rejects.toThrow(/machine demo\/web \(m1\) did not stop, so it was not destroyed.*force: true/);
    expect(calls).not.toContain("DELETE /v1/apps/demo/machines/m1");
  });

  test("a failed stop fails naming the machine", async () => {
    const { http } = scripted("started", (method, path) =>
      method === "POST" && path.endsWith("/stop") ? { status: 500, text: "boom" } : undefined,
    );
    await expect(
      destroyMachine(CTX, "demo", "m1", http, undefined, { ...NO_WAIT, state: "started", name: "web" }),
    ).rejects.toThrow("machine demo/web (m1) stop before destroy failed (500): boom");
  });

  test("the in-memory flaps refuses a bare DELETE on a started machine and honours force", async () => {
    const fake = createMachinesFake();
    await flyApply({ planPath: planWith({ app, web: machine("web") }), endpoint: CTX.base, wait: NO_WAIT }, undefined, fake.http);
    const id = fake.machine("demo", "web")!.id;
    expect((await fake.http("DELETE", `${CTX.base}/v1/apps/demo/machines/${id}`)).status).toBe(412);
    expect((await fake.http("DELETE", `${CTX.base}/v1/apps/demo/machines/${id}?force=true`)).status).toBe(200);
    expect(fake.machine("demo", "web")).toBeUndefined();
  });

  test("prune removes a running machine: stop, then delete", async () => {
    const fake = createMachinesFake();
    await flyApply({ planPath: planWith({ app, web: machine("web"), worker: machine("worker") }), endpoint: CTX.base, wait: NO_WAIT }, undefined, fake.http);
    const id = fake.machine("demo", "worker")!.id;
    expect(fake.machine("demo", "worker")!.state).toBe("started");

    const out = await flyApply({ planPath: planWith({ app, web: machine("web") }), endpoint: CTX.base, wait: NO_WAIT, prune: true }, undefined, fake.http);
    expect(out.pruned).toEqual([{ app: "demo", name: "worker", id }]);
    expect(fake.machine("demo", "worker")).toBeUndefined();
    expect(fake.machine("demo", "web")!.state).toBe("started");
    expect(fake.calls).toContain(`POST /v1/apps/demo/machines/${id}/stop`);
  });

  test("prune with force removes a running machine without a stop", async () => {
    const fake = createMachinesFake();
    await flyApply({ planPath: planWith({ app, web: machine("web"), worker: machine("worker") }), endpoint: CTX.base, wait: NO_WAIT }, undefined, fake.http);
    const id = fake.machine("demo", "worker")!.id;
    await flyApply({ planPath: planWith({ app, web: machine("web") }), endpoint: CTX.base, wait: NO_WAIT, prune: true, force: true }, undefined, fake.http);
    expect(fake.machine("demo", "worker")).toBeUndefined();
    expect(fake.calls).not.toContain(`POST /v1/apps/demo/machines/${id}/stop`);
  });

  test("flyDelete tears down an app whose machines are running", async () => {
    const fake = createMachinesFake();
    const planPath = planWith({ app, web: machine("web"), worker: machine("worker") });
    await flyApply({ planPath, endpoint: CTX.base, wait: NO_WAIT }, undefined, fake.http);
    const out = await flyDelete({ planPath, endpoint: CTX.base, wait: NO_WAIT }, undefined, fake.http);
    expect(out.machines).toEqual([
      { app: "demo", name: "web" },
      { app: "demo", name: "worker" },
    ]);
    expect(out.apps).toEqual([{ app: "demo", deleted: true }]);
    expect(fake.calls.filter((c) => c.endsWith("/stop"))).toHaveLength(2);
  });
});

// ── destroyMachine + waitForMachine ──────────────────────────────────────────

describe("destroy + wait", () => {
  test("destroy leases, deletes, then waits for destroyed", async () => {
    const order: string[] = [];
    const http: FlyHttp = async (method, url) => {
      if (method === "POST" && url.endsWith("/lease")) { order.push("lease"); return { status: 200, text: JSON.stringify({ status: "success", data: { nonce: "N" } }) }; }
      if (method === "DELETE" && /\/machines\/m1$/.test(url)) { order.push("destroy"); return { status: 200, text: "{}" }; }
      if (method === "DELETE" && url.endsWith("/lease")) { order.push("release"); return { status: 200, text: "{}" }; }
      if (method === "GET" && url.includes("/wait")) { order.push("wait"); expect(url).toContain("state=destroyed"); return { status: 200, text: JSON.stringify({ ok: true }) }; }
      return { status: 500, text: url };
    };
    await destroyMachine(CTX, "demo", "m1", http, undefined, NO_WAIT);
    expect(order).toEqual(["lease", "destroy", "release", "wait"]);
  });

  test("waitForMachine re-polls past a 408 timeout", async () => {
    let n = 0;
    const http: FlyHttp = async () => {
      n++;
      return n < 2 ? { status: 408, text: "timeout" } : { status: 200, text: JSON.stringify({ ok: true }) };
    };
    await waitForMachine(CTX, "demo", "m1", "INST", http, undefined, { intervalMs: 0, deadlineMs: 5_000 });
    expect(n).toBe(2);
  });
});

// ── #741 breadth: Volume + IPAddress + Certificate + Secret ───────────────────

describe("app-scoped resource classification + segments", () => {
  test("each kind is recognized by its endpoint", () => {
    const at = (endpoint: string): FlapsRequest => ({ endpoint, method: "POST", body: {} });
    expect(isVolumeRequest(at("/v1/apps/demo/volumes"))).toBe(true);
    expect(isIpRequest(at("/v1/apps/demo/ip_assignments"))).toBe(true);
    expect(isCertRequest(at("/v1/apps/demo/certificates/acme"))).toBe(true);
    // A plan built before #3114 names the list path; it still classifies.
    expect(isCertRequest(at("/v1/apps/demo/certificates"))).toBe(true);
    expect(isCertRequest(at("/v1/apps/demo/certificates/custom"))).toBe(false);
    expect(isSecretRequest(at("/v1/apps/demo/secrets/db"))).toBe(true);
    // Cross-checks: a secret endpoint is not a machine/volume request.
    expect(isMachineRequest(at("/v1/apps/demo/secrets/db"))).toBe(false);
    expect(isVolumeRequest(at("/v1/apps/demo/machines"))).toBe(false);
  });

  test("resourceAppSegment / secretNameSegment", () => {
    expect(resourceAppSegment("/v1/apps/demo/volumes")).toBe("demo");
    expect(resourceAppSegment("/v1/apps/demo/secrets/db-password")).toBe("demo");
    expect(secretNameSegment("/v1/apps/demo/secrets/db-password")).toBe("db-password");
  });

  test("ipType / declaredIpType collapse to a stable family key", () => {
    expect(ipType(true, "66.241.125.1")).toBe("shared_v4");
    expect(ipType(false, "137.66.1.2")).toBe("v4");
    expect(ipType(false, "2604:1380:ab::1")).toBe("v6");
    expect(declaredIpType("shared_v4")).toBe("shared_v4");
    expect(declaredIpType("v6")).toBe("v6");
    expect(declaredIpType("private_v6")).toBe("v6");
    expect(declaredIpType("dedicated_v4")).toBe("v4");
  });
});

describe("applyVolume / applyIp / applyCert idempotency (drift handling)", () => {
  const volReq: FlapsRequest = { endpoint: "/v1/apps/demo/volumes", method: "POST", body: { name: "data", region: "iad", size_gb: 10 } };

  test("volume absent → create; present (by name) → no-op", async () => {
    let posted = 0;
    const empty: FlyHttp = async (method) => (method === "GET" ? { status: 200, text: "[]" } : ((posted++), { status: 200, text: "{}" }));
    expect(await applyVolume(CTX, "demo", "data", volReq, empty)).toEqual({ action: "created", name: "data" });
    expect(posted).toBe(1);

    const present: FlyHttp = async (method) =>
      method === "GET" ? { status: 200, text: JSON.stringify([{ id: "v1", name: "data" }]) } : { status: 500, text: "" };
    expect(await applyVolume(CTX, "demo", "data", volReq, present)).toEqual({ action: "noop", name: "data" });
  });

  test("ip absent type → assign; same declared family present → no-op", async () => {
    const req: FlapsRequest = { endpoint: "/v1/apps/demo/ip_assignments", method: "POST", body: { type: "shared_v4", region: "iad", org_slug: "acme" } };
    let posted = 0;
    const empty: FlyHttp = async (method) => (method === "GET" ? { status: 200, text: JSON.stringify({ ips: [] }) } : ((posted++), { status: 200, text: "{}" }));
    expect(await applyIp(CTX, "demo", req, empty)).toEqual({ action: "created", type: "shared_v4" });
    expect(posted).toBe(1);

    const present: FlyHttp = async (method) =>
      method === "GET" ? { status: 200, text: JSON.stringify({ ips: [{ ip: "66.241.125.1", shared: true }] }) } : { status: 500, text: "" };
    expect(await applyIp(CTX, "demo", req, present)).toEqual({ action: "noop", type: "shared_v4" });
  });

  test("cert absent → create; present (by hostname) → no-op", async () => {
    const req: FlapsRequest = { endpoint: "/v1/apps/demo/certificates/acme", method: "POST", body: { hostname: "example.com" } };
    const posts: Array<{ url: string; body: unknown }> = [];
    const empty: FlyHttp = async (method, url, body) =>
      method === "GET"
        ? { status: 200, text: JSON.stringify({ certificates: [] }) }
        : (posts.push({ url, body }), { status: 201, text: JSON.stringify({ hostname: "example.com" }) });
    expect(await applyCert(CTX, "demo", req, empty)).toEqual({ action: "created", hostname: "example.com" });
    expect(posts).toEqual([{ url: "http://localhost:4280/v1/apps/demo/certificates/acme", body: { hostname: "example.com" } }]);

    const present: FlyHttp = async (method) =>
      method === "GET" ? { status: 200, text: JSON.stringify({ certificates: [{ hostname: "example.com" }] }) } : { status: 500, text: "" };
    expect(await applyCert(CTX, "demo", req, present)).toEqual({ action: "noop", hostname: "example.com" });
  });
});

/**
 * #3114: flaps has no POST on `.../certificates` and answers one with 404; ACME
 * certificates are created at `.../certificates/acme`. The in-memory flaps
 * routes certificates the same way, so a wrong path fails here.
 */
describe("flyApply creates certificates at /certificates/acme (#3114)", () => {
  const app = { endpoint: "/v1/apps", method: "POST", body: { app_name: "demo" } };
  const planWith = (entries: Record<string, unknown>): string => {
    const dir = mkdtempSync(join(tmpdir(), "fly-3114-"));
    const planPath = join(dir, "plan.json");
    writeFileSync(planPath, JSON.stringify(entries));
    return planPath;
  };
  const run = (fake: ReturnType<typeof createMachinesFake>, entries: Record<string, unknown>, prune = false) =>
    flyApply({ planPath: planWith(entries), endpoint: CTX.base, wait: NO_WAIT, prune }, undefined, fake.http);

  test("the in-memory flaps answers a POST to the bare list path with 404, as Fly does", async () => {
    const fake = createMachinesFake();
    fake.apps.add("demo");
    const res = await fake.http("POST", `${CTX.base}/v1/apps/demo/certificates`, { hostname: "example.com" });
    expect(res.status).toBe(404);
    expect(fake.certs.get("demo") ?? []).toEqual([]);
  });

  test("a certificate is created once, and a re-apply is a no-op", async () => {
    const fake = createMachinesFake();
    const cert = { endpoint: "/v1/apps/demo/certificates/acme", method: "POST", body: { hostname: "example.com" } };
    const first = await run(fake, { app, cert });
    expect(first.certs).toEqual([{ app: "demo", hostname: "example.com", action: "created" }]);
    expect(fake.certs.get("demo")).toEqual(["example.com"]);
    expect(fake.calls).toContain("POST /v1/apps/demo/certificates/acme");
    expect(fake.calls).not.toContain("POST /v1/apps/demo/certificates");

    const second = await run(fake, { app, cert });
    expect(second.certs).toEqual([{ app: "demo", hostname: "example.com", action: "noop" }]);
    expect(fake.calls.filter((c) => c === "POST /v1/apps/demo/certificates/acme")).toHaveLength(1);
  });

  test("a plan built before #3114, naming /certificates, still creates the certificate at /acme", async () => {
    const fake = createMachinesFake();
    const legacy = { endpoint: "/v1/apps/demo/certificates", method: "POST", body: { hostname: "example.com" } };
    const out = await run(fake, { app, cert: legacy });
    expect(out.certs).toEqual([{ app: "demo", hostname: "example.com", action: "created" }]);
    expect(fake.certs.get("demo")).toEqual(["example.com"]);
  });

  test("prune deletes a certificate the plan no longer declares", async () => {
    const fake = createMachinesFake();
    const cert = (hostname: string) => ({ endpoint: "/v1/apps/demo/certificates/acme", method: "POST", body: { hostname } });
    await run(fake, { app, keep: cert("keep.com"), drop: cert("drop.com") });
    const out = await run(fake, { app, keep: cert("keep.com") }, true);
    expect(out.prunedCerts).toEqual([{ app: "demo", hostname: "drop.com" }]);
    expect(fake.certs.get("demo")).toEqual(["keep.com"]);
  });
});

/**
 * #4696: a scheduled Machine is stopped between runs. The applier creates and
 * updates it with `skip_launch`, so Fly doesn't start it, and waits for it to
 * rest unstarted instead of waiting for `started`.
 */
describe("a scheduled Machine is applied without starting it (#4696)", () => {
  const app = { endpoint: "/v1/apps", method: "POST", body: { app_name: "demo" } };
  const dump = (image: string, extra: Record<string, unknown> = {}) => ({
    endpoint: "/v1/apps/demo/machines",
    method: "POST",
    body: { name: "dump", config: { image, schedule: "hourly", metadata: { ...OWNED_META } }, ...extra },
  });
  const run = (fake: ReturnType<typeof createMachinesFake>, entries: Record<string, unknown>, prune = false) =>
    flyApply({ plan: entries as never, endpoint: CTX.base, wait: NO_WAIT, prune }, undefined, fake.http);
  /** The bodies of the machine creates and updates the fake saw. */
  function recording() {
    const fake = createMachinesFake();
    const bodies: Array<Record<string, unknown>> = [];
    const http: FlyHttp = (method, url, body, headers, signal) => {
      if (method === "POST" && /\/machines(\/[^/]+)?$/.test(new URL(url).pathname)) bodies.push(body as Record<string, unknown>);
      return fake.http(method, url, body, headers, signal);
    };
    return { fake: { ...fake, http }, raw: fake, bodies };
  }

  test("which Machines skip launch: a schedule, unless skip_launch says otherwise", () => {
    expect(skipsLaunch({ config: { image: "x" } })).toBe(false);
    expect(skipsLaunch({ config: { image: "x", schedule: "daily" } })).toBe(true);
    expect(skipsLaunch({ config: { image: "x", schedule: "daily" }, skip_launch: false })).toBe(false);
    expect(skipsLaunch({ config: { image: "x" }, skip_launch: true })).toBe(true);
    expect(machineSchedule({ schedule: "hourly" })).toBe("hourly");
    expect(machineSchedule({ schedule: "" })).toBeUndefined();
  });

  test("created with skip_launch and left created; updated with skip_launch and left stopped; a re-apply is a no-op", async () => {
    const { fake, raw, bodies } = recording();
    const first = await run(fake, { app, dump: dump("dump:1") });
    expect(first.machines).toEqual([{ app: "demo", name: "dump", action: "created" }]);
    expect(bodies[0]).toMatchObject({ name: "dump", skip_launch: true });
    expect(raw.machine("demo", "dump")!.state).toBe("created");
    expect(raw.calls.some((c) => c.endsWith("/wait"))).toBe(false);

    raw.machine("demo", "dump")!.state = "stopped"; // it ran once, on its schedule
    const second = await run(fake, { app, dump: dump("dump:2") });
    expect(second.machines).toEqual([{ app: "demo", name: "dump", action: "updated" }]);
    expect(bodies[1]).toMatchObject({ skip_launch: true });
    expect(raw.machine("demo", "dump")).toMatchObject({ state: "stopped", config: { image: "dump:2", schedule: "hourly" } });

    const third = await run(fake, { app, dump: dump("dump:2") });
    expect(third.machines[0].action).toBe("noop");
    expect(bodies).toHaveLength(2);
  });

  test("skip_launch: false starts a scheduled Machine, as a plain create does", async () => {
    const { fake, raw, bodies } = recording();
    await run(fake, { app, dump: dump("dump:1", { skip_launch: false }) });
    expect(bodies[0].skip_launch).toBe(false);
    expect(raw.machine("demo", "dump")!.state).toBe("started");
  });

  test("a Machine that never rests unstarted fails the apply at the deadline, naming its state", async () => {
    // A flaps that starts every Machine, skip_launch or not.
    const fake = createMachinesFake();
    const http: FlyHttp = async (method, url, body, headers, signal) => {
      const out = await fake.http(method, url, body, headers, signal);
      for (const m of fake.machines.get("demo") ?? []) m.state = "started";
      return out;
    };
    await expect(
      flyApply({ plan: { app, dump: dump("dump:1") } as never, endpoint: CTX.base, wait: { intervalMs: 0, deadlineMs: 50 } }, undefined, http),
    ).rejects.toThrow(/did not settle unstarted .*last started/);
  });

  test("prune keeps a declared scheduled Machine", async () => {
    const fake = createMachinesFake();
    await run(fake, { app, dump: dump("dump:1") });
    const out = await run(fake, { app, dump: dump("dump:1") }, true);
    expect(out.pruned).toEqual([]);
    expect(fake.machine("demo", "dump")).toBeDefined();
  });
});

/**
 * #3224: Fly pages the certificate list (25 by default, 500 at most, with a
 * `next_cursor`), and the in-memory flaps does the same. Every reader goes
 * through listCerts, which follows the cursor to the end.
 */
describe("certificate list pagination (#3224)", () => {
  const app = { endpoint: "/v1/apps", method: "POST", body: { app_name: "demo" } };
  const cert = (hostname: string) => ({ endpoint: "/v1/apps/demo/certificates/acme", method: "POST", body: { hostname } });
  const hosts = (n: number) => Array.from({ length: n }, (_, i) => `h${String(i).padStart(4, "0")}.example.com`);
  const planOf = (hostnames: string[]): string => {
    const dir = mkdtempSync(join(tmpdir(), "fly-3224-"));
    const planPath = join(dir, "plan.json");
    writeFileSync(planPath, JSON.stringify({ app, ...Object.fromEntries(hostnames.map((h) => [h, cert(h)])) }));
    return planPath;
  };
  const run = (fake: ReturnType<typeof createMachinesFake>, hostnames: string[], prune = false) =>
    flyApply({ planPath: planOf(hostnames), endpoint: CTX.base, wait: NO_WAIT, prune }, undefined, fake.http);
  const certGets = (fake: ReturnType<typeof createMachinesFake>) => fake.calls.filter((c) => c === "GET /v1/apps/demo/certificates");

  test("the in-memory flaps pages the list at 25 with a next_cursor, as Fly does", async () => {
    const fake = createMachinesFake();
    fake.apps.add("demo");
    fake.certs.set("demo", hosts(30));
    const first = JSON.parse((await fake.http("GET", `${CTX.base}/v1/apps/demo/certificates`)).text);
    expect(first.certificates).toHaveLength(CERT_PAGE_DEFAULT);
    expect(first.total_count).toBe(30);
    expect(typeof first.next_cursor).toBe("string");
    const second = JSON.parse((await fake.http("GET", `${CTX.base}/v1/apps/demo/certificates?cursor=${first.next_cursor}`)).text);
    expect(second.certificates).toHaveLength(5);
    expect(second.next_cursor).toBeUndefined();
  });

  test("a re-apply of more certificates than one page is a no-op", async () => {
    const fake = createMachinesFake();
    const all = hosts(30);
    await run(fake, all);
    expect(fake.certs.get("demo")).toEqual(all);
    const again = await run(fake, all);
    expect(again.certs.every((c) => c.action === "noop")).toBe(true);
    expect(fake.calls.filter((c) => c === "POST /v1/apps/demo/certificates/acme")).toHaveLength(30);
  });

  test("prune removes undeclared certificates past the first page", async () => {
    const fake = createMachinesFake();
    const all = hosts(30);
    await run(fake, all);
    const out = await run(fake, all.slice(0, 3), true);
    expect(out.prunedCerts.map((c) => c.hostname)).toEqual(all.slice(3));
    expect(fake.certs.get("demo")).toEqual(all.slice(0, 3));
  });

  test("listCerts asks for the largest page and follows the cursor past it", async () => {
    const fake = createMachinesFake();
    fake.apps.add("demo");
    const all = hosts(2 * CERT_PAGE_LIMIT + 3);
    fake.certs.set("demo", all);
    const listed = await listCerts(CTX, "demo", fake.http);
    expect(listed.map((c) => c.hostname)).toEqual(all);
    expect(certGets(fake)).toHaveLength(3);
  });

  test("an absent app lists no certificates", async () => {
    const fake = createMachinesFake();
    expect(await listCerts(CTX, "nope", fake.http)).toEqual([]);
  });

  test("a repeated cursor fails loudly instead of looping", async () => {
    let gets = 0;
    const http: FlyHttp = async () => {
      gets++;
      return { status: 200, text: JSON.stringify({ certificates: [{ hostname: `h${gets}` }], next_cursor: "same" }) };
    };
    await expect(listCerts(CTX, "demo", http)).rejects.toThrow(/repeated cursor "same"/);
    expect(gets).toBe(2);
  });

  test("a cursor that never ends fails after the page cap", async () => {
    let gets = 0;
    const http: FlyHttp = async () => {
      gets++;
      return { status: 200, text: JSON.stringify({ certificates: [], next_cursor: `c${gets}` }) };
    };
    await expect(listCerts(CTX, "demo", http)).rejects.toThrow(new RegExp(`after ${MAX_CERT_PAGES} pages`));
    expect(gets).toBe(MAX_CERT_PAGES);
  });

  test("a failed later page is an error, not a short list", async () => {
    let gets = 0;
    const http: FlyHttp = async () =>
      ++gets === 1
        ? { status: 200, text: JSON.stringify({ certificates: [{ hostname: "a" }], next_cursor: "n" }) }
        : { status: 404, text: "gone" };
    await expect(listCerts(CTX, "demo", http)).rejects.toThrow(/certificate list failed for demo \(404\)/);
  });
});

describe("secret is apply-only (D7): set, never read-diffed", () => {
  test("applySecret POSTs the value with no read-back GET", async () => {
    const calls: string[] = [];
    const http: FlyHttp = async (method, url) => {
      calls.push(`${method} ${url}`);
      return { status: 200, text: JSON.stringify({ name: "db", digest: "sha256:..." }) };
    };
    const req: FlapsRequest = { endpoint: "/v1/apps/demo/secrets/db", method: "POST", body: { value: "s3cret" }, applyOnly: true };
    expect(await applySecret(CTX, "demo", "db", req, http)).toEqual({ action: "set", name: "db" });
    // No GET — the digest-only read can't diff, so the secret never enters one.
    expect(calls).toEqual(["POST http://localhost:4280/v1/apps/demo/secrets/db"]);
  });
});

describe("app-scoped prune (D2) — metadata-less types prune wholesale", () => {
  test("pruneVolumes destroys an undeclared volume even with NO ownership marker", async () => {
    // Unlike a machine (which survives when unmarked), a metadata-less volume is
    // owned at the app boundary, so an undeclared one is pruned regardless.
    const deleted: string[] = [];
    const http: FlyHttp = async (method, url) => {
      if (method === "GET") return { status: 200, text: JSON.stringify([{ id: "v-data", name: "data" }, { id: "v-old", name: "old" }]) };
      if (method === "DELETE") { deleted.push(url.split("/").pop() ?? ""); return { status: 200, text: "{}" }; }
      return { status: 500, text: "" };
    };
    const pruned = await pruneVolumes(CTX, "demo", new Set(["data"]), http);
    expect(pruned).toEqual([{ app: "demo", name: "old", id: "v-old" }]);
    expect(deleted).toEqual(["v-old"]);
  });

  test("pruneIps releases IPs whose family is not declared", async () => {
    const deleted: string[] = [];
    const http: FlyHttp = async (method, url) => {
      if (method === "GET") return { status: 200, text: JSON.stringify({ ips: [{ ip: "66.241.125.1", shared: true }, { ip: "2604:1380:ab::1", shared: false }] }) };
      if (method === "DELETE") { deleted.push(url.split("/").pop() ?? ""); return { status: 200, text: "{}" }; }
      return { status: 500, text: "" };
    };
    const pruned = await pruneIps(CTX, "demo", new Set(["shared_v4"]), http);
    expect(pruned).toEqual([{ app: "demo", address: "2604:1380:ab::1" }]);
    expect(deleted).toEqual(["2604%3A1380%3Aab%3A%3A1"]); // v6 released, shared_v4 kept
  });

  test("pruneCerts and pruneSecrets drop undeclared entries by name", async () => {
    const certHttp: FlyHttp = async (method) =>
      method === "GET"
        ? { status: 200, text: JSON.stringify({ certificates: [{ hostname: "keep.com" }, { hostname: "drop.com" }] }) }
        : { status: 200, text: "{}" };
    expect(await pruneCerts(CTX, "demo", new Set(["keep.com"]), certHttp)).toEqual([{ app: "demo", hostname: "drop.com" }]);

    const secretHttp: FlyHttp = async (method) =>
      method === "GET"
        ? { status: 200, text: JSON.stringify({ secrets: [{ name: "keep" }, { name: "drop" }] }) }
        : { status: 200, text: "{}" };
    expect(await pruneSecrets(CTX, "demo", new Set(["keep"]), secretHttp)).toEqual([{ app: "demo", name: "drop" }]);
  });
});

describe("flyApply orders volumes before the machines that mount them", () => {
  test("a mounting machine finds its volume already created", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "fly-order-"));
    try {
      const plan = {
        app: { endpoint: "/v1/apps", method: "POST", body: { app_name: "demo" } },
        web: {
          endpoint: "/v1/apps/demo/machines",
          method: "POST",
          body: { name: "web", config: { image: "img:1", mounts: [{ volume: "data", path: "/data" }], metadata: { "managed-by": "chant" } } },
        },
        data: { endpoint: "/v1/apps/demo/volumes", method: "POST", body: { name: "data", region: "iad", size_gb: 10 } },
      };
      const planPath = join(tmp, "plan.json");
      writeFileSync(planPath, JSON.stringify(plan));

      const order: string[] = [];
      const vols: Array<{ id: string; name: string }> = [];
      const http: FlyHttp = async (method, url) => {
        if (method === "GET" && /\/apps\/demo$/.test(url)) return { status: 404, text: "" };
        if (method === "POST" && /\/apps$/.test(url)) { order.push("app"); return { status: 200, text: "{}" }; }
        if (method === "GET" && url.endsWith("/volumes")) return { status: 200, text: JSON.stringify(vols) };
        if (method === "POST" && url.endsWith("/volumes")) { order.push("volume"); vols.push({ id: "vol_1", name: "data" }); return { status: 200, text: JSON.stringify(vols[0]) }; }
        if (method === "GET" && url.endsWith("/machines")) return { status: 200, text: "[]" };
        if (method === "POST" && url.endsWith("/machines")) { order.push("machine"); return { status: 200, text: JSON.stringify({ id: "m1", name: "web", state: "created", instance_id: "I1", config: { image: "img:1" } }) }; }
        if (method === "GET" && url.includes("/wait")) return { status: 200, text: JSON.stringify({ ok: true }) };
        return { status: 500, text: url };
      };

      const out = await flyApply({ planPath, endpoint: "http://localhost:4280", wait: { intervalMs: 0, deadlineMs: 5_000 } }, undefined, http);
      expect(out.volumes).toEqual([{ app: "demo", name: "data", action: "created" }]);
      expect(out.machines).toEqual([{ app: "demo", name: "web", action: "created" }]);
      // The volume was created before the machine that mounts it.
      expect(order).toEqual(["app", "volume", "machine"]);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

/**
 * #4717 — the Machines API takes a volume's id in `config.mounts[].volume`.
 * A mount that names a volume is sent with the id of the app's live volume of
 * that name, and the name in the mount's `name`.
 */
describe("a mount's volume name is sent as the volume's id (#4717)", () => {
  const WAIT = { intervalMs: 0, deadlineMs: 5_000 };
  const app = { endpoint: "/v1/apps", method: "POST", body: { app_name: "demo" } };
  const volume = (name: string, region = "iad") => ({ endpoint: "/v1/apps/demo/volumes", method: "POST", body: { name, region, size_gb: 1 } });
  const machine = (image: string, mount: Record<string, unknown>, region = "iad") => ({
    endpoint: "/v1/apps/demo/machines",
    method: "POST",
    body: { name: "web", region, config: { image, mounts: [mount], metadata: { ...OWNED_META } } },
  });
  /** The bodies the applier POSTs to create or update a Machine. */
  const machinePosts = (fake: ReturnType<typeof createMachinesFake>) => {
    const posts: Array<Record<string, unknown>> = [];
    const http: FlyHttp = async (method, url, body, headers, signal) => {
      if (method === "POST" && /\/machines(\/[^/]+)?$/.test(new URL(url).pathname)) posts.push(body as Record<string, unknown>);
      return fake.http(method, url, body, headers, signal);
    };
    return { http, posts };
  };
  const mountsOf = (body: Record<string, unknown> | undefined) => (body?.config as { mounts?: unknown[] } | undefined)?.mounts;
  const vol = (id: string, name: string, extra: Partial<FlapsVolume> = {}): FlapsVolume => ({ id, name, state: "created", ...extra });

  test("isVolumeId tells an id from a name", () => {
    expect(isVolumeId("vol_r68lmz2doox9myd4")).toBe(true);
    expect(isVolumeId("control_data")).toBe(false);
    expect(isVolumeId("vol_")).toBe(false);
  });

  test("a volume declared in the same apply is created first and its id is mounted; a re-apply is a no-op", async () => {
    const fake = createMachinesFake();
    const { http, posts } = machinePosts(fake);
    const plan: FlyPlan = { app, web: machine("img:1", { volume: "data", path: "/data" }), data: volume("data") };
    const out = await flyApply({ plan, endpoint: CTX.base, wait: WAIT }, undefined, http);
    expect(out.volumes).toEqual([{ app: "demo", name: "data", action: "created" }]);
    expect(out.machines).toEqual([{ app: "demo", name: "web", action: "created" }]);
    const [created] = fake.volumes.get("demo")!;
    expect(created.id).toMatch(/^vol_/);
    expect(mountsOf(posts[0])).toEqual([{ volume: created.id, name: "data", path: "/data" }]);
    expect(fake.machine("demo", "web")!.config.mounts).toEqual([{ volume: created.id, name: "data", path: "/data" }]);
    expect(created.attached_machine_id).toBe(fake.machine("demo", "web")!.id);

    const again = await flyApply({ plan, endpoint: CTX.base, wait: WAIT }, undefined, http);
    expect(again.machines).toEqual([{ app: "demo", name: "web", action: "noop" }]);
    expect(posts).toHaveLength(1);
  });

  test("an update sends the id of the volume the Machine already has", async () => {
    const fake = createMachinesFake();
    const { http, posts } = machinePosts(fake);
    await flyApply({ plan: { app, data: volume("data"), web: machine("img:1", { volume: "data", path: "/data" }) }, endpoint: CTX.base, wait: WAIT }, undefined, http);
    const id = fake.volumes.get("demo")![0].id;
    // A second volume of the same name, free in the same region: the Machine keeps its own.
    fake.volumes.get("demo")!.push({ id: "vol_spare", name: "data", region: "iad", state: "created", attached_machine_id: null });

    const out = await flyApply({ plan: { app, data: volume("data"), web: machine("img:2", { volume: "data", path: "/data" }) }, endpoint: CTX.base, wait: WAIT }, undefined, http);
    expect(out.machines).toEqual([{ app: "demo", name: "web", action: "updated" }]);
    expect(mountsOf(posts[1])).toEqual([{ volume: id, name: "data", path: "/data" }]);
    expect(fake.machine("demo", "web")!.config.image).toBe("img:2");
  });

  test("a mount given an id goes through as it is, and no volume list is read for it", async () => {
    const fake = createMachinesFake();
    const { http, posts } = machinePosts(fake);
    const mount = { volume: "vol_r68lmz2doox9myd4", name: "control_data", path: "/data" };
    await flyApply({ plan: { app, web: machine("img:1", mount) }, endpoint: CTX.base, wait: WAIT }, undefined, http);
    expect(mountsOf(posts[0])).toEqual([mount]);
    expect(fake.calls.filter((c) => c.endsWith("/volumes"))).toEqual([]);
  });

  test("a mount naming no volume in the app fails clearly, and no Machine is posted", async () => {
    const fake = createMachinesFake();
    const { http, posts } = machinePosts(fake);
    await expect(
      flyApply({ plan: { app, logs: volume("logs"), web: machine("img:1", { volume: "data", path: "/data" }) }, endpoint: CTX.base, wait: WAIT }, undefined, http),
    ).rejects.toThrow(/no volume named "data" in app demo .*the app's volumes: logs.*vol_\.\.\./);
    expect(posts).toEqual([]);
  });

  test("two free volumes of the name in the Machine's region are refused, naming both", async () => {
    const fake = createMachinesFake();
    const { http, posts } = machinePosts(fake);
    await flyApply({ plan: { app }, endpoint: CTX.base, wait: WAIT }, undefined, http);
    fake.volumes.set("demo", [
      { id: "vol_a", name: "data", region: "iad", state: "created", attached_machine_id: null },
      { id: "vol_b", name: "data", region: "iad", state: "created", attached_machine_id: null },
    ]);
    await expect(
      flyApply({ plan: { app, web: machine("img:1", { volume: "data", path: "/data" }) }, endpoint: CTX.base, wait: WAIT }, undefined, http),
    ).rejects.toThrow(/volume name "data" is ambiguous in app demo for a new Machine in iad: 2 are free in iad \(vol_a in iad, unattached; vol_b in iad, unattached\)/);
    expect(posts).toEqual([]);
  });

  test("of several volumes of the name, the one in the Machine's region that is free is picked", async () => {
    const fake = createMachinesFake();
    const { http, posts } = machinePosts(fake);
    await flyApply({ plan: { app }, endpoint: CTX.base, wait: WAIT }, undefined, http);
    fake.volumes.set("demo", [
      { id: "vol_iad", name: "data", region: "iad", state: "created", attached_machine_id: null },
      { id: "vol_ordtaken", name: "data", region: "ord", state: "created", attached_machine_id: "m-other" },
      { id: "vol_ord", name: "data", region: "ord", state: "created", attached_machine_id: null },
    ]);
    await flyApply({ plan: { app, web: machine("img:1", { volume: "data", path: "/data" }, "ord") }, endpoint: CTX.base, wait: WAIT }, undefined, http);
    expect(mountsOf(posts[0])).toEqual([{ volume: "vol_ord", name: "data", path: "/data" }]);
  });

  test("a mount naming a Volume's declaration resolves to that Volume's name, which goes in `name`", async () => {
    const fake = createMachinesFake();
    const { http, posts } = machinePosts(fake);
    // A `Volume` reference serializes to the declaration's name, here `store`.
    const plan: FlyPlan = { app, store: volume("files"), web: machine("img:1", { volume: "store", path: "/data" }) };
    expect(volumeAliases(plan)).toEqual(new Map([["store", "files"]]));
    await flyApply({ plan, endpoint: CTX.base, wait: WAIT }, undefined, http);
    expect(mountsOf(posts[0])).toEqual([{ volume: fake.volumes.get("demo")![0].id, name: "files", path: "/data" }]);
  });

  test("pickVolume: the Machine's own volume first, then a free one in its region; destroyed volumes never count", () => {
    const vols = [
      vol("vol_mine", "data", { region: "iad", attached_machine_id: "m1" }),
      vol("vol_free", "data", { region: "iad", attached_machine_id: null }),
      vol("vol_gone", "data", { region: "iad", state: "pending_destroy" }),
    ];
    expect(pickVolume("demo", "data", vols, { machineId: "m1", region: "iad" }).id).toBe("vol_mine");
    expect(pickVolume("demo", "data", vols, { machineId: "m2", region: "iad" }).id).toBe("vol_free");
    expect(pickVolume("demo", "data", vols, {}).id).toBe("vol_free");
    expect(() => pickVolume("demo", "data", [vols[2]], {})).toThrow(/no volume named "data"/);
  });

  test("pickVolume: a volume attached to another Machine, or only in another region, is refused naming it", () => {
    expect(() => pickVolume("demo", "data", [vol("vol_x", "data", { region: "iad", attached_machine_id: "m9" })], { machineId: "m1", region: "iad" })).toThrow(
      /ambiguous.*none is attached to Machine m1 or free in iad \(vol_x in iad, attached to m9\)/,
    );
    expect(() => pickVolume("demo", "data", [vol("vol_y", "data", { region: "ord" })], { region: "iad" })).toThrow(/vol_y in ord, unattached/);
  });

  test("resolveMountsWith keeps a mount's own name, passes ids and other config through, and returns config itself when nothing names a volume", () => {
    const vols = [vol("vol_1", "data")];
    const config = { image: "x", mounts: [{ volume: "data", name: "custom", path: "/d" }, { volume: "vol_2", path: "/e" }] };
    expect(resolveMountsWith("demo", config, vols, {})).toEqual({
      image: "x",
      mounts: [{ volume: "vol_1", name: "custom", path: "/d" }, { volume: "vol_2", path: "/e" }],
    });
    const byId = { image: "x", mounts: [{ volume: "vol_2", path: "/e" }] };
    expect(resolveMountsWith("demo", byId, [], {})).toBe(byId);
    expect(resolveMountsWith("demo", undefined, [], {})).toBeUndefined();
  });

  test("alignMountsWithLive takes the live id where the live mount carries the declared name at the same path", () => {
    const declared = { image: "x", mounts: [{ volume: "data", path: "/data" }] };
    const live = { image: "x", mounts: [{ volume: "vol_1", name: "data", path: "/data" }] };
    expect(configEqual(alignMountsWithLive(declared, live), live)).toBe(true);
    const elsewhere = { image: "x", mounts: [{ volume: "vol_1", name: "data", path: "/other" }] };
    expect(alignMountsWithLive(declared, elsewhere)).toBe(declared);
    expect(configEqual(alignMountsWithLive({ mounts: [{ volume: "store", path: "/d" }] }, { mounts: [{ volume: "vol_1", name: "files", path: "/d" }] }, new Map([["store", "files"]])), { mounts: [{ volume: "vol_1", name: "files", path: "/d" }] })).toBe(true);
  });
});

/**
 * #2516 — a Secret declared without a value is set outside chant. Posting it
 * as `{}` on every apply clobbered or no-oped the real secret. Apply checks the
 * app has it instead, and fails naming it when the app does not.
 */
describe("flyApply never sends a value-less secret (#2516)", () => {
  const planWith = (entry: Record<string, unknown>): string => {
    const dir = mkdtempSync(join(tmpdir(), "fly-2516-"));
    const planPath = join(dir, "plan.json");
    writeFileSync(planPath, JSON.stringify(entry));
    return planPath;
  };
  const app = { endpoint: "/v1/apps", method: "POST", body: { app_name: "demo" } };
  const valueless = { endpoint: "/v1/apps/demo/secrets/DATABASE_URL", method: "POST", body: {}, applyOnly: true, mustExist: true };
  const scripted = (liveSecrets: string[], calls: string[]): FlyHttp => async (method, url) => {
    calls.push(`${method} ${url}`);
    if (method === "GET" && /\/apps\/demo$/.test(url)) return { status: 200, text: JSON.stringify({ name: "demo" }) };
    if (method === "GET" && url.endsWith("/secrets")) {
      return { status: 200, text: JSON.stringify({ secrets: liveSecrets.map((name) => ({ name })) }) };
    }
    return { status: 200, text: "{}" };
  };

  test("an existing value-less secret is checked, never posted, and reports unchanged", async () => {
    const calls: string[] = [];
    const out = await flyApply(
      { planPath: planWith({ app, db: valueless }), endpoint: "http://localhost:4280" },
      undefined,
      scripted(["DATABASE_URL"], calls),
    );
    expect(out.secrets).toEqual([{ app: "demo", name: "DATABASE_URL", action: "exists" }]);
    expect(calls.filter((c) => c.includes("/secrets"))).toEqual(["GET http://localhost:4280/v1/apps/demo/secrets"]);
    expect(toApplyResult(out).applied).toContainEqual({ kind: "secret", name: "DATABASE_URL", action: "unchanged" });
  });

  test("a missing value-less secret fails with its name and posts nothing", async () => {
    const calls: string[] = [];
    await expect(
      flyApply({ planPath: planWith({ app, db: valueless }), endpoint: "http://localhost:4280" }, undefined, scripted([], calls)),
    ).rejects.toThrow(/secret demo\/DATABASE_URL is declared without a value.*does not have it/);
    expect(calls.some((c) => c.startsWith("POST") && c.includes("/secrets"))).toBe(false);
  });

  test("a plan from before mustExist, with an empty body, is treated the same", async () => {
    const calls: string[] = [];
    const legacy = { endpoint: "/v1/apps/demo/secrets/DATABASE_URL", method: "POST", body: {}, applyOnly: true };
    await flyApply({ planPath: planWith({ app, db: legacy }), endpoint: "http://localhost:4280" }, undefined, scripted(["DATABASE_URL"], calls));
    expect(calls.some((c) => c.startsWith("POST") && c.includes("/secrets"))).toBe(false);
  });

  test("a secret with a value is still set", async () => {
    const calls: string[] = [];
    const withValue = { endpoint: "/v1/apps/demo/secrets/API_KEY", method: "POST", body: { value: "k" }, applyOnly: true };
    const out = await flyApply({ planPath: planWith({ app, key: withValue }), endpoint: "http://localhost:4280" }, undefined, scripted([], calls));
    expect(out.secrets).toEqual([{ app: "demo", name: "API_KEY", action: "set" }]);
    expect(calls).toContain("POST http://localhost:4280/v1/apps/demo/secrets/API_KEY");
  });
});

/**
 * #2516 — an Op step's stdout is its output, so the applier writes progress to
 * stderr and leaves stdout clean.
 */
describe("flyApply keeps stdout clean (#2516)", () => {
  afterEach(() => vi.restoreAllMocks());

  test("apply, prune and delete write progress to stderr only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fly-2516-out-"));
    const planPath = join(dir, "plan.json");
    writeFileSync(
      planPath,
      JSON.stringify({
        app: { endpoint: "/v1/apps", method: "POST", body: { app_name: "demo" } },
        key: { endpoint: "/v1/apps/demo/secrets/API_KEY", method: "POST", body: { value: "k" }, applyOnly: true },
      }),
    );
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const stderr: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      stderr.push(String(chunk));
      return true;
    });
    const http: FlyHttp = async (method, url) => {
      if (method === "GET" && /\/apps\/demo$/.test(url)) return { status: 404, text: "" };
      if (method === "GET" && url.endsWith("/secrets")) return { status: 200, text: JSON.stringify({ secrets: [{ name: "OLD" }] }) };
      if (method === "GET" && /\/(volumes|machines)$/.test(url)) return { status: 200, text: "[]" };
      return { status: 200, text: "{}" };
    };
    try {
      await flyApply({ planPath, endpoint: "http://localhost:4280", prune: true }, undefined, http);
      await flyDelete({ planPath, endpoint: "http://localhost:4280" }, undefined, http);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(stdout).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(stderr.join("")).toMatch(/created: app\/demo/);
    expect(stderr.join("")).toMatch(/set: secret\/demo\/API_KEY/);
    expect(stderr.join("")).toMatch(/pruned: secret\/demo\/OLD/);
  });
});

/**
 * #1457 — a plan entry matching none of the six request predicates used to fall
 * off the end of the classification chain. No log, no bucket, absent from all
 * eleven arrays `flyApply` returns, and the result read as a full apply. Worse
 * than the gcp version, which at least printed `skip:`.
 *
 * The trigger is serializer/applier version skew: the serializer emits a request
 * shape the applier's predicates do not recognise, which is exactly what happens
 * when a new Fly resource type lands on the serializer side alone.
 *
 * It fails rather than reporting not-attempted. The serializer produced the
 * entry, so the applier not recognising it is a bug in one half or the other —
 * not a resource the user chose to skip.
 */
describe("flyApply refuses a plan entry it cannot classify (#1457)", () => {
  const planWith = (entry: Record<string, unknown>): string => {
    const dir = mkdtempSync(join(tmpdir(), "fly-1457-"));
    const planPath = join(dir, "plan.json");
    writeFileSync(planPath, JSON.stringify(entry));
    return planPath;
  };

  test("an unrecognised endpoint fails, naming the entity and the request", async () => {
    const planPath = planWith({
      widget: { endpoint: "/v1/apps/foo/widgets", method: "POST", body: {} },
    });
    await expect(
      flyApply({ planPath, endpoint: "http://localhost:4280" }, undefined, async () => ({
        status: 200,
        text: "{}",
      })),
    ).rejects.toThrow(/widget.*POST \/v1\/apps\/foo\/widgets.*out of sync/s);
  });

  test("it fails before issuing any request, so nothing is half-applied", async () => {
    const planPath = planWith({
      app: { endpoint: "/v1/apps", method: "POST", body: { app_name: "a" } },
      widget: { endpoint: "/v1/apps/a/widgets", method: "POST", body: {} },
    });
    const calls: string[] = [];
    await expect(
      flyApply({ planPath, endpoint: "http://localhost:4280" }, undefined, async (method, url) => {
        calls.push(`${method} ${url}`);
        return { status: 200, text: "{}" };
      }),
    ).rejects.toThrow(/out of sync/);
    // Classification happens up front, so the app was never created either.
    expect(calls).toEqual([]);
  });

  test("a plan of only recognised shapes is unaffected", async () => {
    const planPath = planWith({
      app: { endpoint: "/v1/apps", method: "POST", body: { app_name: "solo" } },
    });
    const out = await flyApply({ planPath, endpoint: "http://localhost:4280" }, undefined, async () => ({
      status: 200,
      text: "{}",
    }));
    expect(out.apps.map((a) => a.app)).toEqual(["solo"]);
  });
});

/**
 * The shared apply-contract suite (#1446) against fly's own mocked transport.
 *
 * fly's plan axis is entity names, not kind/name pairs, so the plan is expressed
 * in the envelope's vocabulary — which is the projection working, not a
 * workaround: `toApplyResult` is what maps fly's six entity classes onto it.
 */
describeApplyConformance({
  lexicon: "fly",
  scenarios: [
    {
      name: "an app and a machine",
      plan: [
        { kind: "app", name: "solo" },
        { kind: "machine", name: "web" },
      ],
      run: async () => {
        const dir = mkdtempSync(join(tmpdir(), "fly-1446-"));
        const planPath = join(dir, "plan.json");
        writeFileSync(
          planPath,
          JSON.stringify({
            app: { endpoint: "/v1/apps", method: "POST", body: { app_name: "solo" } },
            web: {
              endpoint: "/v1/apps/{app}/machines",
              method: "POST",
              body: { name: "web", config: { image: "nginx" } },
            },
          }),
        );
        try {
          // The same mock shape the ordering test above uses — flaps responses
          // the applier actually parses, not a bare {}.
          const http: FlyHttp = async (method, url) => {
            if (method === "GET" && /\/apps\/solo$/.test(url)) return { status: 404, text: "" };
            if (method === "POST" && /\/apps$/.test(url)) return { status: 200, text: "{}" };
            if (method === "GET" && url.endsWith("/machines")) return { status: 200, text: "[]" };
            if (method === "POST" && url.endsWith("/machines")) {
              return {
                status: 200,
                text: JSON.stringify({ id: "m1", name: "web", state: "created", instance_id: "I1", config: { image: "nginx" } }),
              };
            }
            if (method === "GET" && url.includes("/wait")) return { status: 200, text: JSON.stringify({ ok: true }) };
            return { status: 200, text: "[]" };
          };
          return toApplyResult(
            await flyApply(
              { planPath, endpoint: "http://localhost:4280", wait: { intervalMs: 0, deadlineMs: 5_000 } },
              undefined,
              http,
            ),
          );
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      },
      expectApplied: ["app/solo", "machine/web"],
    },
  ],
  pruneScenarios: [
    {
      // The orphan is running, so it is stopped before the delete (#3115). The
      // stop is a POST and lease releases are not resource deletes, so neither
      // is captured: the one delete is the machine's own.
      name: "a running owned orphan and a foreign machine in one app",
      run: async () => {
        const dir = mkdtempSync(join(tmpdir(), "fly-3115-prune-"));
        const write = (entries: Record<string, unknown>) => {
          const planPath = join(dir, `plan-${Object.keys(entries).length}.json`);
          writeFileSync(planPath, JSON.stringify(entries));
          return planPath;
        };
        const app = { endpoint: "/v1/apps", method: "POST", body: { app_name: "solo" } };
        const machine = (name: string) => ({
          endpoint: "/v1/apps/solo/machines",
          method: "POST",
          body: { name, config: { image: "nginx" } },
        });
        try {
          const fake = createMachinesFake();
          const wait = { intervalMs: 0, deadlineMs: 5_000 };
          await flyApply({ planPath: write({ app, web: machine("web"), orphan: machine("orphan") }), endpoint: CTX.base, wait }, undefined, fake.http);
          // A machine chant did not create: no ownership marker, running.
          fake.machines.get("solo")!.push({ id: "m-foreign", name: "foreign", state: "started", instance_id: "I-foreign", config: { image: "redis" } });
          // The serializer stamps the marker; this plan is hand-written, so stamp it on the fake.
          for (const m of fake.machines.get("solo")!) if (m.name !== "foreign") m.config.metadata = { ...OWNED_META };
          const orphanId = fake.machine("solo", "orphan")!.id;

          const deletes: string[] = [];
          const http: FlyHttp = async (method, url, body, headers, signal) => {
            if (method === "DELETE" && !url.endsWith("/lease")) deletes.push(url.replace(orphanId, "orphan"));
            return fake.http(method, url, body, headers, signal);
          };
          const result = toApplyResult(
            await flyApply({ planPath: write({ app, web: machine("web") }), endpoint: CTX.base, wait, prune: true }, undefined, http),
          );
          return { result, deletes };
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      },
      ownedOrphan: "/machines/orphan",
      foreign: "m-foreign",
    },
  ],
});

describe("a deprecated region in the in-memory flaps", () => {
  test.each(["machines", "volumes"])("refuses new %s in ams", async (kind) => {
    const fake = createMachinesFake();
    await fake.http("POST", `${CTX.base}/v1/apps`, { app_name: "demo" });
    const res = await fake.http("POST", `${CTX.base}/v1/apps/demo/${kind}`, { name: "x", region: "ams", config: {} });
    expect(res.status).toBe(400);
    expect(res.text).toContain("Region ams is deprecated");
  });
});

describe("a declared autostop", () => {
  test.each([
    ["off", false],
    ["stop", true],
    ["suspend", "suspend"],
  ])("%j reads back as %j, and a second apply is a no-op", async (declared, readBack) => {
    const fake = createMachinesFake();
    await fake.http("POST", `${CTX.base}/v1/apps`, { app_name: "demo" });
    const req: FlapsRequest = {
      endpoint: "/v1/apps/demo/machines",
      method: "POST",
      body: { name: "web", config: { ...machineConfig("img:1"), services: [{ internal_port: 80, autostop: declared }] } },
    };
    await applyMachine(CTX, "demo", "web", req, fake.http, undefined, NO_WAIT);
    expect(fake.machine("demo", "web")!.config.services).toEqual([{ internal_port: 80, autostop: readBack }]);
    expect((await applyMachine(CTX, "demo", "web", req, fake.http, undefined, NO_WAIT)).action).toBe("noop");
  });
});

// ── Updating a Machine that is not running ──────────────────────────────────

describe("updating a Machine that is not running", () => {
  const request = (image: string): FlapsRequest => ({
    endpoint: "/v1/apps/demo/machines",
    method: "POST",
    body: { name: "web", config: machineConfig(image) },
  });

  async function atRest(state: "created" | "stopped" | "suspended") {
    const fake = createMachinesFake();
    await fake.http("POST", `${CTX.base}/v1/apps`, { app_name: "demo" });
    await applyMachine(CTX, "demo", "web", request("img:1"), fake.http, undefined, NO_WAIT);
    fake.machine("demo", "web")!.state = state;
    fake.calls.length = 0;
    return fake;
  }

  test("the in-memory flaps leaves it stopped, as the Machines API does", async () => {
    const fake = await atRest("suspended");
    const id = fake.machine("demo", "web")!.id;
    await fake.http("POST", `${CTX.base}/v1/apps/demo/machines/${id}`, { config: machineConfig("img:2") });
    expect(fake.machine("demo", "web")!.state).toBe("stopped");
  });

  test.each(["created", "stopped", "suspended"] as const)("an update of a %s Machine starts it", async (state) => {
    const fake = await atRest(state);
    const res = await applyMachine(CTX, "demo", "web", request("img:2"), fake.http, undefined, NO_WAIT);
    expect(res.action).toBe("updated");
    expect(fake.machine("demo", "web")!.state).toBe("started");
    expect(fake.calls.filter((c) => c.endsWith("/start"))).toHaveLength(1);
  });

  test("an unchanged stopped Machine is left stopped", async () => {
    const fake = await atRest("stopped");
    expect((await applyMachine(CTX, "demo", "web", request("img:1"), fake.http, undefined, NO_WAIT)).action).toBe("noop");
    expect(fake.machine("demo", "web")!.state).toBe("stopped");
  });

  test("an update of a running Machine sends no start", async () => {
    const fake = createMachinesFake();
    await fake.http("POST", `${CTX.base}/v1/apps`, { app_name: "demo" });
    await applyMachine(CTX, "demo", "web", request("img:1"), fake.http, undefined, NO_WAIT);
    await applyMachine(CTX, "demo", "web", request("img:2"), fake.http, undefined, NO_WAIT);
    expect(fake.calls.filter((c) => c.endsWith("/start"))).toHaveLength(0);
  });

  test("a start refused while the new version is replacing is sent again", async () => {
    const fake = await atRest("stopped");
    let refused = 0;
    const http: FlyHttp = async (method, url, body, headers) =>
      url.endsWith("/start") && refused++ < 2
        ? { status: 412, text: JSON.stringify({ error: "failed_precondition: machine getting replaced, refusing to start" }) }
        : fake.http(method, url, body, headers);
    await applyMachine(CTX, "demo", "web", request("img:2"), http, undefined, NO_WAIT);
    expect(fake.machine("demo", "web")!.state).toBe("started");
    expect(refused).toBe(3);
  });

  test("a start refused for another reason fails", async () => {
    const fake = await atRest("stopped");
    const http: FlyHttp = async (method, url, body, headers) =>
      url.endsWith("/start") ? { status: 500, text: "boom" } : fake.http(method, url, body, headers);
    await expect(applyMachine(CTX, "demo", "web", request("img:2"), http, undefined, NO_WAIT)).rejects.toThrow(
      /start after update failed \(500\): boom/,
    );
  });
});
