/** Runs that take turns on a pool of stopped machines, over the in-memory Machines API. */

import { describe, expect, it } from "vitest";
import { RunMachineExistsError, runMachineName, type RunMachineHost, type RunMachineSpec } from "@intentius/chant/op/host";
import type { FlyHttp } from "./activities/fly-apply";
import { createMachinesFake, type FakeMachine, type MachinesFakeOptions } from "./activities/machines-fake";
import { flyRunMachines, HAND_SCRIPT, handLine, type FlyRunMachinesOptions } from "./run-machines";
import { flyPoolMachineNames, pooledExit } from "./run-pool";

const APP = "acme-ops";
const REPO = "https://github.com/acme/infra.git";
const [POOL_1, POOL_2] = flyPoolMachineNames({ size: 2, profile: "prod" }, REPO);

const spec = (op: string, runId = `${op}-1`, over: Partial<RunMachineSpec> = {}): RunMachineSpec => ({
  run: { repo: REPO, op, runId, startedAt: "2026-12-01T10:00:00.000Z" },
  name: runMachineName(REPO, op),
  command: ["bash", "-c", `echo ${runId}`],
  env: { CHANT_HOSTED_RUN_ID: runId },
  secretEnv: { CHANT_GIT_TOKEN: "s3cret" },
  ...over,
});

function setup(opts: Partial<FlyRunMachinesOptions> & { size?: number; whenFull?: "wait" | "machine" } = {}, fakeOpts: MachinesFakeOptions = {}) {
  const { size = 2, whenFull, ...rest } = opts;
  const started: string[] = [];
  const fake = createMachinesFake({ onStart: (_app, m) => void started.push(`${m.name} ${m.config.metadata?.["chant/run-id"]}`), ...fakeOpts });
  fake.apps.add(APP);
  const notes: string[] = [];
  /** A process of its own. */
  const client = (over: Partial<FlyRunMachinesOptions> = {}, http: FlyHttp = fake.http) => flyRunMachines({
    base: "http://flaps", http, app: APP, image: "node:22-bookworm", guest: { cpu_kind: "shared", cpus: 2, memory_mb: 2048 },
    pollMs: 1, patienceMs: 40, note: (line) => void notes.push(line), pool: { size, profile: "prod", ...(whenFull ? { whenFull } : {}) }, ...rest, ...over,
  });
  const all = () => fake.machines.get(APP) ?? [];
  const named = (name: string) => fake.machine(APP, name) as FakeMachine;
  /** A whole run: start, end, give back. */
  const run = async (host: RunMachineHost, s: RunMachineSpec, exitCode = 0) => {
    const machine = await host.start(s);
    fake.exit(APP, machine.id, { exit_code: exitCode });
    const exit = await host.wait(machine);
    await host.remove(machine);
    return { machine, exit };
  };
  return { fake, client, host: client(), all, named, run, started, notes };
}

describe("a run on a pool machine", () => {
  it("makes the first machine, gives it back without the run, and starts the next run on it", async () => {
    const { fake, host, client, all, named, run, started } = setup({ region: "fra" });
    const machine = await host.start(spec("deploy"));
    expect(named(POOL_1)).toMatchObject({
      id: machine.id, state: "started", region: "fra",
      config: {
        env: { CHANT_HOSTED_RUN_ID: "deploy-1" },
        metadata: { "chant/run-op": "deploy", "chant/run-id": "deploy-1" },
        restart: { policy: "no" },
      },
    });
    expect(await client().list()).toEqual([machine]);
    fake.exit(APP, machine.id, { exit_code: 3 });
    expect(await host.wait(machine)).toEqual({ kind: "exited", exitCode: 3 });
    expect(await client().list()).toEqual([{ ...machine, exit: { kind: "exited", exitCode: 3 } }]);
    await host.remove(machine);
    expect(named(POOL_1)).toMatchObject({ id: machine.id, state: "stopped" });
    expect(JSON.stringify(named(POOL_1))).not.toMatch(/s3cret|deploy/);
    expect(await host.list()).toEqual([]);

    const next = await run(client(), spec("migrate"));
    expect(next).toMatchObject({ machine: { id: machine.id }, exit: { kind: "exited", exitCode: 0 } });
    expect(all()).toHaveLength(1);
    expect(started).toEqual([`${POOL_1} deploy-1`, `${POOL_1} migrate-1`]);
    expect(fake.calls.filter((c) => c === `POST /v1/apps/${APP}/machines`)).toHaveLength(1);
    expect(fake.calls.filter((c) => c.startsWith("DELETE") && !c.endsWith("/lease"))).toEqual([]);
  });

  it("works while Fly takes a moment to apply an update", async () => {
    const { client, run, all } = setup({ size: 1 }, { promoteMs: 20 });
    expect((await run(client(), spec("deploy"))).exit).toEqual({ kind: "exited", exitCode: 0 });
    // The machine is still being given back.
    expect((await run(client(), spec("deploy", "deploy-2"), 4)).exit).toEqual({ kind: "exited", exitCode: 4 });
    expect(all()).toHaveLength(1);
  });

  it.each(["/start", "read"])("starts though Fly never answers one request (%s)", async (which) => {
    const { fake, client, run, started } = setup({ requestMs: 20 });
    await run(client(), spec("deploy"));
    let updated = false, hung = false;
    const mute: FlyHttp = async (method, url, body, headers, signal) => {
      const isRead = updated && method === "GET" && /\/machines\/[^/?]+$/.test(url);
      if (!hung && (which === "read" ? isRead : url.endsWith(which))) {
        hung = true;
        return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason as Error)));
      }
      updated ||= method === "POST" && /\/machines\/[^/?]+$/.test(url);
      return fake.http(method, url, body, headers);
    };
    await client({}, mute).start(spec("deploy", "deploy-2"));
    expect(hung).toBe(true);
    expect(started.at(-1)).toBe(`${POOL_1} deploy-2`);
  });

  it("is stopped with SIGTERM like any other", async () => {
    const { host, client, named } = setup();
    const machine = await host.start(spec("deploy"));
    await client().stop((await client().list())[0]);
    expect(await host.wait(machine)).toEqual({ kind: "stopped" });
    await host.remove(machine);
    expect(named(POOL_1).state).toBe("stopped");
  });

  it("is lost when its machine is destroyed, and the next run makes another", async () => {
    const { fake, host, all } = setup();
    const machine = await host.start(spec("deploy"));
    await fake.http("DELETE", `http://flaps/v1/apps/${APP}/machines/${machine.id}?force=true`);
    expect(await host.wait(machine)).toEqual({ kind: "lost", reason: "the machine no longer exists" });
    await host.remove(machine);
    await host.start(spec("deploy", "deploy-2"));
    expect(all().map((m) => m.name)).toEqual([POOL_1]);
  });

  it("destroys a machine whose host is out of reach", async () => {
    const { host, named, all } = setup();
    const machine = await host.start(spec("deploy"));
    named(POOL_1).host_status = "unreachable";
    expect(await host.wait(machine)).toEqual({ kind: "lost", reason: "Fly cannot reach the machine's host" });
    await host.remove(machine);
    expect(all()).toEqual([]);
  });
});

describe("claims made at once", () => {
  it.each([undefined, 10])("give every run a machine of its own (updates take %s ms)", async (promoteMs) => {
    const { client, all, run } = setup({ size: 3 }, promoteMs === undefined ? {} : { promoteMs });
    // Three machines at rest, and three clients that see all of them free.
    await Promise.all(["a", "b", "c"].map((op) => run(client(), spec(op))));
    const machines = await Promise.all(["d", "e", "f"].map((op) => client().start(spec(op))));
    expect(new Set(machines.map((m) => m.id)).size).toBe(3);
    for (const m of machines) expect(all().find((x) => x.id === m.id)!.config.metadata!["chant/run-id"]).toBe(m.run.runId);
    expect(all().length).toBeLessThanOrEqual(3);
  });

  it("on an empty pool each make a machine, without waiting for the other's to start", async () => {
    const { fake, client, all } = setup({}, { promoteMs: 100 });
    await Promise.all(["a", "b"].map((op) => client().start(spec(op))));
    expect(all().map((m) => m.name).sort()).toEqual([POOL_1, POOL_2]);
    const made = fake.calls.lastIndexOf(`POST /v1/apps/${APP}/machines`);
    expect(made).toBeLessThan(fake.calls.findIndex((c) => c.endsWith("/start")));
  });

  it("that make one name twice start without waiting for the second to be destroyed", async () => {
    const { fake, client, all } = setup();
    let open = () => {};
    const gate = new Promise<void>((done) => { open = done; });
    let held = 0;
    // Fly answers the delete of a machine it has just made after half a minute.
    const slow: FlyHttp = async (method, url, ...rest) => {
      if (method === "DELETE" && !url.endsWith("/lease")) { held++; await gate; }
      return fake.http(method, url, ...rest);
    };
    await Promise.all(["a", "b"].map((op) => client({}, slow).start(spec(op))));
    expect(held).toBe(1);
    open();
    await expect.poll(() => all().map((m) => m.name).sort()).toEqual([POOL_1, POOL_2]);
  });

  it("on one machine: one has it, and the other waits its turn", async () => {
    const { fake, client, run, all } = setup({ size: 1 });
    await run(client(), spec("warm"));
    const order: string[] = [];
    const go = async (op: string) => {
      const host = client();
      const machine = await host.start(spec(op));
      // Nobody else has it now.
      expect(all()[0].config.metadata!["chant/run-id"]).toBe(`${op}-1`);
      order.push(`${op} on`);
      await new Promise((done) => setTimeout(done, 10));
      order.push(`${op} off`);
      fake.exit(APP, machine.id);
      await host.wait(machine);
      await host.remove(machine);
    };
    await Promise.all([go("a"), go("b")]);
    expect(order.map((x) => x.split(" ")[1])).toEqual(["on", "off", "on", "off"]);
    expect(all()).toHaveLength(1);
  });

  it.each([undefined, 10])("for one op: one starts and the other is refused (updates take %s ms)", async (promoteMs) => {
    const { client, run, started, all } = setup({}, promoteMs === undefined ? {} : { promoteMs });
    await Promise.all([run(client(), spec("a")), run(client(), spec("b"))]);
    const before = started.length;
    const both = await Promise.allSettled([client().start(spec("deploy", "x")), client().start(spec("deploy", "y"))]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(RunMachineExistsError);
    expect(started.length - before).toBe(1);
    // The refused run's machine is without it once Fly has applied the update that gives it back.
    await expect.poll(() => all().filter((m) => m.config.metadata?.["chant/run-op"] === "deploy")).toHaveLength(1);
  });
});

describe("the credentials of a run on a pool machine", () => {
  const secret = "s3cret";
  /** Every body sent to Fly, which keeps each config it was ever given. */
  const watched = (http: FlyHttp, bodies: { url: string; body: unknown }[]): FlyHttp => (method, url, body, ...rest) => {
    bodies.push({ url, body });
    return http(method, url, body, ...rest);
  };
  const refuses = { exec: () => ({ exit_code: 1, stderr: "not yet" }) };

  it("arrive on an exec's standard input after the start, and are in no config, first run or later", async () => {
    const { fake, client, run, named } = setup({ size: 1 });
    const bodies: { url: string; body: unknown }[] = [];
    const host = client({}, watched(fake.http, bodies));
    for (const id of ["deploy-1", "deploy-2"]) {
      bodies.length = 0;
      await run(host, spec("deploy", id));
      const holds = (b: { body: unknown }) => /s3cret|CHANT_GIT_TOKEN/.test(JSON.stringify(b.body) ?? "") || (b.body as { stdin?: string } | undefined)?.stdin !== undefined;
      const handed = bodies.filter(holds);
      expect(handed).toHaveLength(1);
      expect(handed[0].url).toBe(`http://flaps/v1/apps/${APP}/machines/${named(POOL_1).id}/exec`);
      expect(handed[0].body).toMatchObject({ command: ["bash", "-c", HAND_SCRIPT], stdin: handLine({ CHANT_GIT_TOKEN: secret }) });
      expect(bodies.indexOf(handed[0])).toBeGreaterThan(bodies.findIndex((b) => b.url.endsWith("/start")));
    }
  });

  it("are asked for again while Fly still reads the started machine as stopped", async () => {
    const { fake, client, run } = setup({ size: 1 });
    await run(client(), spec("warm"));
    let stale = 3;
    const http: FlyHttp = async (method, url, ...rest) => {
      if (url.endsWith("/exec") && stale > 0) return { status: 412, text: "machine not running" };
      const res = await fake.http(method, url, ...rest);
      if (fake.calls.filter((c) => c.endsWith("/start")).length < 2 || method !== "GET" || !/\/machines\/[^/?]+$/.test(url) || stale-- <= 0) return res;
      const m = JSON.parse(res.text) as { events: { type: string }[] };
      return { ...res, text: JSON.stringify({ ...m, state: "stopped", events: m.events.filter((e) => e.type === "launch") }) };
    };
    const before = fake.execs.length;
    await client({}, http).start(spec("deploy"));
    expect(fake.execs.slice(before).map((e) => e.command)).toEqual([["bash", "-c", HAND_SCRIPT]]);
  });

  it("that a machine does not take leave no machine waiting, and the next run gets one", async () => {
    let refuse = true;
    const { client, all, run } = setup({ size: 1, handOverMs: 5 }, { exec: () => (refuse ? refuses.exec() : { exit_code: 0 }) });
    await expect(client().start(spec("deploy"))).rejects.toThrow("did not get its credentials: exit 1: not yet");
    expect(all()).toEqual([]);
    refuse = false;
    expect((await run(client(), spec("deploy", "deploy-2"))).exit).toEqual({ kind: "exited", exitCode: 0 });
  });

  it("aside, a claimed machine runs what a machine of its own would, its script and environment included", async () => {
    const { client, named, fake } = setup();
    await client().start(spec("deploy"));
    await client({ pool: undefined }).start(spec("migrate", "deploy-1"));
    const own = fake.machine(APP, runMachineName(REPO, "migrate"))!;
    for (const field of ["init", "env", "image", "guest", "restart", "stop_config"]) expect(named(POOL_1).config[field]).toEqual(own.config[field]);
  });
});

describe("a client that went away", () => {
  it("leaves its running machine to its run", async () => {
    const { host, client, notes } = setup({ size: 1, poolWaitMs: 20 });
    await host.start(spec("deploy"));
    await expect(client().start(spec("migrate"))).rejects.toThrow(`no pool machine came free. In use: ${POOL_1} (deploy)`);
    expect(notes).toEqual([`every pool machine is in use: ${POOL_1} (deploy). Waiting for one.`]);
  });

  it("has its ended machine taken after a while, not at once", async () => {
    const { fake, host, client, named } = setup({ size: 1, poolWaitMs: 60_000, reclaimAfterMs: 60 });
    const machine = await host.start(spec("deploy"));
    fake.exit(APP, machine.id);
    const ended = Date.now();
    await client().start(spec("migrate"));
    expect(Date.now() - ended).toBeGreaterThanOrEqual(59);
    expect(named(POOL_1).config.metadata!["chant/run-op"]).toBe("migrate");
    // Its own client, back after all, does not take the other run for its own, nor the machine away.
    expect(await host.wait(machine)).toEqual({ kind: "lost", reason: "the pool machine has been given to another run" });
    await host.remove(machine);
    expect(named(POOL_1).state).toBe("started");
  });

  it("between its claim and its start holds the machine for as long as the lease", async () => {
    const { fake, client, named } = setup({ size: 1 });
    const dead = client({}, async (method, url, ...rest) => {
      // The process dies: no request of it goes out any more.
      if (url.endsWith("/start") || dying) { dying = true; return new Promise<never>(() => {}); }
      return fake.http(method, url, ...rest);
    });
    let dying = false;
    void dead.start(spec("deploy"));
    await expect.poll(() => dying).toBe(true);
    expect(await client().list()).toEqual([{ id: named(POOL_1).id, run: spec("deploy").run }]);
    // The lease runs out.
    const later = client({}, async (method, url, body, headers) =>
      url.endsWith("/lease") && method === "GET" ? { status: 404, text: "" } : fake.http(method, url, body, headers));
    expect(await later.list()).toEqual([]);
  });
});

describe("the pool", () => {
  it("grows to its size and no further, and can start a machine for the run alone instead of waiting", async () => {
    const { client, all } = setup({ whenFull: "machine" });
    for (const op of ["a", "b", "c"]) await client().start(spec(op));
    expect(all().map((m) => m.name)).toEqual([POOL_1, POOL_2, runMachineName(REPO, "c")]);
    const host = client();
    const own = (await host.list()).find((m) => m.run.op === "c")!;
    await host.remove(own);
    expect(all().map((m) => m.name)).toEqual([POOL_1, POOL_2]);
  });

  it("stops waiting when the run is cancelled", async () => {
    const { host, client } = setup({ size: 1 });
    await host.start(spec("deploy"));
    const cancel = new AbortController();
    const waiting = client().start(spec("migrate", "m", { signal: cancel.signal }));
    setTimeout(() => cancel.abort(), 10);
    await expect(waiting).rejects.toThrow("cancelled while waiting");
  });

  it("gives a machine the profile's image and size with each run", async () => {
    const { client, run, all } = setup();
    const before = await run(client(), spec("deploy"));
    const guest = { cpu_kind: "performance", cpus: 4, memory_mb: 8192 };
    const after = await client({ image: "acme/ops:2", guest }).start(spec("deploy", "deploy-2"));
    expect(after.id).toBe(before.machine.id);
    expect(all()[0].config).toMatchObject({ image: "acme/ops:2", guest });
  });

  it("replaces a machine that Fly cannot resize, or that is in another region", async () => {
    const { fake, client, run, all } = setup({ region: "fra" });
    const first = await run(client(), spec("deploy"));
    const guest = { cpu_kind: "performance", cpus: 16, memory_mb: 32768 };
    const full: FlyHttp = async (method, url, body, headers) =>
      method === "POST" && url.endsWith(`/machines/${first.machine.id}`) ? { status: 412, text: "insufficient resources" } : fake.http(method, url, body, headers);
    const second = await run(client({ guest }, full), spec("deploy", "deploy-2"));
    expect(second.machine.id).not.toBe(first.machine.id);
    const third = await client({ guest, region: "ord" }).start(spec("deploy", "deploy-3"));
    expect(third.id).not.toBe(second.machine.id);
    expect(all().map((m) => [m.name, m.region])).toEqual([[POOL_1, "ord"]]);
    // A group of regions says nothing against where a machine is.
    const { client: c2, run: r2 } = setup({ region: "eu" });
    const a = await r2(c2(), spec("deploy"));
    expect((await c2().start(spec("deploy", "deploy-2"))).id).toBe(a.machine.id);
  });

  it("is not destroyed by a profile without one", async () => {
    const { fake, host, client, named } = setup();
    const machine = await host.start(spec("deploy"));
    fake.exit(APP, machine.id);
    const plain = client({ pool: undefined });
    const [seen] = await plain.list();
    await plain.remove(seen);
    expect(named(POOL_1)).toMatchObject({ id: machine.id, state: "stopped" });
  });

  it("leaves another profile's machines alone", async () => {
    const { client, run, all } = setup({ size: 1 });
    await run(client(), spec("deploy"));
    await run(client({ pool: { size: 1, profile: "dev" } }), spec("deploy", "deploy-2"));
    expect(all().map((m) => m.name)).toEqual([POOL_1, flyPoolMachineNames({ size: 1, profile: "dev" }, REPO)[0]]);
  });
});

describe("pooledExit", () => {
  const launch = { type: "launch", status: "created" };
  const start = { type: "start", status: "started" };
  const exit = (exit_code: number) => ({ type: "exit", request: { exit_event: { exit_code } } });

  it("reads the newest version's events alone", () => {
    expect(pooledExit("stopped", [launch])).toBe("unstarted");
    expect(pooledExit("stopped", [launch, exit(0), start, launch])).toBe("unstarted");
    expect(pooledExit("started", [start, launch])).toBeUndefined();
    expect(pooledExit("stopped", [exit(2), start, launch, exit(0), start])).toEqual({ kind: "exited", exitCode: 2 });
    // Being given back, while reads still show the run.
    expect(pooledExit("replacing", [exit(0), start, launch])).toEqual({ kind: "exited", exitCode: 0 });
    expect(pooledExit("failed", [{ type: "start", status: "failed" }, launch])).toMatchObject({ kind: "exited", exitCode: 125 });
    expect(pooledExit("stopped", [])).toBe("unknown");
  });
});
