/** The host of op runs over the in-memory Machines API, and its two scripts under a real bash. */

import { execFile, spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { RunMachineExistsError, type RunMachineSpec } from "@intentius/chant/op/host";
import type { FlyHttp } from "./activities/fly-apply";
import { createMachinesFake, type FakeExecResult, type MachinesFakeOptions } from "./activities/machines-fake";
import { exitFromEvents, flyRunMachines, HAND_SCRIPT, handLine, READ_SCRIPT, runVolumeName, STOP_TIMEOUT_S, wrapper, type FlyRunMachinesOptions } from "./run-machines";

const APP = "acme-ops";
const spec = (runId = "run-1", name = "chant-deploy-1234"): RunMachineSpec => ({
  run: { repo: "https://github.com/acme/infra.git", op: "deploy", runId, startedAt: "2026-12-01T10:00:00.000Z" },
  name,
  command: ["bash", "-c", "echo hi"],
  env: { CHANT_HOSTED_RUN_ID: runId },
  secretEnv: { CHANT_GIT_TOKEN: "s3cret" },
});

function setup(opts: Partial<FlyRunMachinesOptions> = {}, fakeOpts: MachinesFakeOptions = {}) {
  const fake = createMachinesFake(fakeOpts);
  fake.apps.add(APP);
  const client = (http: FlyHttp = fake.http) => flyRunMachines({
    base: "http://flaps", http, app: APP, image: "node:22-bookworm", guest: { cpu_kind: "shared", cpus: 2, memory_mb: 2048 },
    pollMs: 1, patienceMs: 40, detachMs: 40, ...opts,
  });
  return { fake, client, host: client() };
}

/** Answer reads of `text` as the machine would. */
const reader = (text: () => string, state: () => string) => (command: string[]): FakeExecResult => {
  const [offset, most] = command.slice(-2).map(Number);
  return { exit_code: 0, stdout: `${state()}\n${Buffer.from(text()).subarray(offset, offset + most).toString("base64")}\n` };
};

describe("start", () => {
  it("creates one machine that is never restarted, with the run on it", async () => {
    const { fake, host } = setup({ region: "fra" });
    const machine = await host.start(spec());
    const m = fake.machine(APP, "chant-deploy-1234")!;
    expect(machine).toEqual({ id: m.id, run: spec().run });
    expect(m.region).toBe("fra");
    expect(m.config).toEqual({
      image: "node:22-bookworm",
      guest: { cpu_kind: "shared", cpus: 2, memory_mb: 2048 },
      init: { exec: ["bash", "-c", wrapper(["CHANT_HOSTED_RUN_ID"], true), "chant", "echo hi"] },
      env: { CHANT_HOSTED_RUN_ID: "run-1" },
      metadata: { "chant/run-repo": "https://github.com/acme/infra.git", "chant/run-op": "deploy", "chant/run-id": "run-1", "chant/run-started": "2026-12-01T10:00:00.000Z" },
      restart: { policy: "no" },
      stop_config: { signal: "SIGTERM", timeout: `${STOP_TIMEOUT_S}s` },
    });
    expect(await host.list()).toEqual([machine]);
  });

  it("hands the credentials to the running machine on an exec's standard input, and asks again until it has them", async () => {
    const given: Array<{ command: string[]; stdin?: string }> = [];
    const answers = [{ exit_code: 1, stderr: "not yet" }, { exit_code: 0 }];
    const { fake, client } = setup({}, { exec: (_app, _m, command, stdin) => { given.push({ command, stdin }); return answers.shift()!; } });
    let booting = 2;
    const host = client(async (method, url, ...rest) =>
      url.endsWith("/exec") && booting-- > 0 ? { status: 412, text: "not running" } : fake.http(method, url, ...rest));
    await host.start(spec());
    expect(given).toEqual([1, 2].map(() => ({ command: ["bash", "-c", HAND_SCRIPT], stdin: handLine({ CHANT_GIT_TOKEN: "s3cret" }) })));
    expect(JSON.stringify([...fake.machines.values(), fake.execs])).not.toContain("s3cret");

    await expect(client(fake.http).start({ ...spec("run-2", "chant-none"), secretEnv: {} })).resolves.toBeDefined();
    expect(given).toHaveLength(2);
  });

  it("leaves no machine behind that could not be given its credentials", async () => {
    const { fake, host } = setup({ handOverMs: 5 }, { exec: () => ({ exit_code: 1, stderr: "no standard input came with the exec" }) });
    await expect(host.start(spec())).rejects.toThrow("did not get its credentials: exit 1: no standard input");
    expect(fake.machines.get(APP)).toEqual([]);
  });

  it("says a name Fly refuses is taken", async () => {
    const { host } = setup({}, { uniqueNames: true });
    await host.start(spec("run-1"));
    await expect(host.start(spec("run-2"))).rejects.toBeInstanceOf(RunMachineExistsError);
  });

  it("keeps the earlier of two machines Fly let have one name", async () => {
    const { fake, host } = setup({ volume: { sizeGb: 20 } });
    const results = await Promise.allSettled([host.start(spec("run-1")), host.start(spec("run-2"))]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(RunMachineExistsError);
    expect(fake.machines.get(APP)).toHaveLength(1);
    expect(fake.volumes.get(APP)).toHaveLength(1);
  });

  it("adopts its machine when the answer to the create was lost", async () => {
    const { fake, client } = setup();
    const host = client(async (method, url, ...rest) => {
      const res = await fake.http(method, url, ...rest);
      if (method === "POST" && url.endsWith("/machines")) throw new Error("socket hang up");
      return res;
    });
    expect((await host.start(spec())).id).toBe(fake.machine(APP, "chant-deploy-1234")!.id);
  });

  it("names the missing app", async () => {
    const { host } = setup({ app: "nope" });
    await expect(host.start(spec())).rejects.toThrow('there is no app "nope"');
  });

  it("deletes the volume of a machine Fly refused", async () => {
    const { fake, client } = setup({ volume: { sizeGb: 20 } });
    const host = client(async (method, url, ...rest) =>
      method === "POST" && url.endsWith("/machines") ? { status: 422, text: "no capacity" } : fake.http(method, url, ...rest));
    await expect(host.start(spec())).rejects.toThrow("no capacity");
    expect(fake.volumes.get(APP)).toEqual([]);
  });
});

describe("a volume", () => {
  it("is made for the run, mounted, and deleted with the machine", async () => {
    const { fake, host } = setup({ volume: { sizeGb: 20 }, region: "fra" });
    const machine = await host.start(spec());
    const [v] = fake.volumes.get(APP)!;
    expect(v).toMatchObject({ name: runVolumeName("chant-deploy-1234", "run-1"), size_gb: 20, region: "fra", attached_machine_id: machine.id });
    expect(v.name).toMatch(/^[a-z0-9_]{1,30}$/);
    expect(fake.machine(APP, "chant-deploy-1234")!.config.mounts).toEqual([{ volume: v.id, path: "/chant" }]);
    await host.remove(machine);
    expect(fake.volumes.get(APP)).toEqual([]);
  });

  it("left by an earlier run of the op goes, and others stay", async () => {
    const { fake, host } = setup({ volume: { sizeGb: 20 } });
    const make = (name: string) => fake.http("POST", `http://flaps/v1/apps/${APP}/volumes`, { name, size_gb: 1 });
    await make(runVolumeName("chant-deploy-1234", "run-0"));
    await make(runVolumeName("chant-other-1234", "run-0"));
    await make("data");
    await host.start(spec());
    expect(fake.volumes.get(APP)!.map((v) => v.name).sort()).toEqual(
      [runVolumeName("chant-deploy-1234", "run-1"), runVolumeName("chant-other-1234", "run-0"), "data"].sort());
  });

  it("that cannot be deleted is an error naming it", async () => {
    const { fake, client } = setup({ volume: { sizeGb: 20 } });
    const machine = await client().start(spec());
    const [v] = fake.volumes.get(APP)!;
    const stuck = client(async (method, url, ...rest) =>
      method === "DELETE" && url.includes("/volumes/") ? { status: 412, text: "still attached" } : fake.http(method, url, ...rest));
    await expect(stuck.remove(machine)).rejects.toThrow(v.id);
  });
});

describe("exit", () => {
  const ended = async (exit: Parameters<ReturnType<typeof createMachinesFake>["exit"]>[2]) => {
    const { fake, host } = setup();
    const machine = await host.start(spec());
    setTimeout(() => fake.exit(APP, machine.id, exit), 5);
    const result = await host.wait(machine);
    expect((await host.list())[0].exit).toEqual(result);
    return result;
  };

  it("is the exit event's code", async () => {
    expect(await ended({ exit_code: 0 })).toEqual({ kind: "exited", exitCode: 0 });
    expect(await ended({ exit_code: 3 })).toEqual({ kind: "exited", exitCode: 3 });
  });

  it("names an OOM kill, a stop and a code Fly does not have", async () => {
    expect(await ended({ exit_code: 137, oom_killed: true })).toMatchObject({ kind: "exited", exitCode: 137, reason: expect.stringContaining("out of memory") });
    expect(await ended({ exit_code: 143, requested_stop: true })).toEqual({ kind: "stopped" });
    expect(await ended({ exit_code: -1 })).toMatchObject({ kind: "lost" });
  });

  it("is lost when the machine is gone, destroyed, or its host stays out of reach", async () => {
    const { fake, host } = setup();
    const machine = await host.start(spec());
    fake.machine(APP, "chant-deploy-1234")!.host_status = "unreachable";
    expect(await host.wait(machine)).toEqual({ kind: "lost", reason: "Fly cannot reach the machine's host" });
    await host.remove(machine);
    expect(await host.wait(machine)).toEqual({ kind: "lost", reason: "the machine no longer exists" });
    expect(exitFromEvents("destroyed", [])).toEqual({ kind: "lost", reason: "it was destroyed" });
    // It ended by itself and was destroyed after: the code still holds.
    expect(exitFromEvents("destroyed", [{ type: "destroy" }, { type: "exit", request: { exit_event: { exit_code: 0 } } }])).toEqual({ kind: "exited", exitCode: 0 });
  });

  it("is a failed setup when the machine never started", async () => {
    const { host } = setup({}, { settle: () => "failed" });
    expect(await host.wait(await host.start(spec()))).toMatchObject({ kind: "exited", exitCode: 125, reason: expect.stringContaining("image") });
  });

  it("is looked for beyond the five newest events", async () => {
    const { fake, client } = setup();
    const machine = await client().start(spec());
    fake.exit(APP, machine.id, { exit_code: 4 });
    const host = client(async (method, url, ...rest) => {
      const res = await fake.http(method, url, ...rest);
      return method === "GET" && url.endsWith(machine.id) ? { ...res, text: JSON.stringify({ ...JSON.parse(res.text), events: [] }) } : res;
    });
    expect(await host.wait(machine)).toEqual({ kind: "exited", exitCode: 4 });
  });

  it("outlasts failing requests, and gives up on a refused token", async () => {
    const { fake, client } = setup({ patienceMs: 5_000 });
    const machine = await client().start(spec());
    fake.exit(APP, machine.id);
    let failures = 3;
    const flaky = client(async (...args) => {
      if (failures-- > 0) throw new Error("fetch failed");
      return fake.http(...args);
    });
    expect(await flaky.wait(machine)).toEqual({ kind: "exited", exitCode: 0 });
    await expect(client(async () => ({ status: 401, text: "unauthorized" })).wait(machine)).rejects.toThrow("401");
  });
});

describe("output", () => {
  it("is read from where the last read ended, whole characters at a time, until the run has ended", async () => {
    // Longer than one read, with characters of three bytes across the cuts.
    const text = "→".repeat(40_000);
    const { fake, host } = setup({}, { exec: (_app, _m, command) => reader(() => text, () => "ended")(command) });
    const chunks: string[] = [];
    await host.output!(await host.start(spec()), { write: (c) => void chunks.push(c), signal: new AbortController().signal });
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.join("")).toBe(text);
    // The last read finds nothing new, which is how the machine knows it may go.
    expect(fake.execs.at(-1)!.command.at(-2)).toBe(String(Buffer.byteLength(text)));
  });

  it("arrives while the run goes on, and stops on the signal", async () => {
    let text = "one\n";
    const { host } = setup({}, { exec: (_app, _m, command) => reader(() => text, () => "running")(command) });
    const reading = new AbortController();
    const seen: string[] = [];
    await host.output!(await host.start(spec()), {
      signal: reading.signal,
      write: (c) => { seen.push(c); if (seen.length === 1) text += "two\n"; else reading.abort(); },
    });
    expect(seen).toEqual(["one\n", "two\n"]);
  });

  it("asks for less when the answer was too large", async () => {
    const { fake, client } = setup({}, { exec: (_app, _m, command) => reader(() => "x".repeat(30_000), () => "ended")(command) });
    const machine = await client().start(spec());
    const host = client(async (method, url, body, ...rest) =>
      url.endsWith("/exec") && Number((body as { command: string[] }).command.at(-1)) > 10_000
        ? { status: 413, text: '{"status":"exec_output_too_large"}' }
        : fake.http(method, url, body, ...rest));
    let got = "";
    await host.output!(machine, { write: (c) => { got += c; }, signal: new AbortController().signal });
    expect(got).toHaveLength(30_000);
  });

  it("ends when the machine is no longer running", async () => {
    const { fake, client } = setup();
    const machine = await client().start(spec());
    fake.exit(APP, machine.id);
    const host = client(async (method, url, ...rest) => (url.endsWith("/exec") ? { status: 412, text: "machine not running" } : fake.http(method, url, ...rest)));
    await host.output!(machine, { write: () => {}, signal: new AbortController().signal });
  });
});

describe("stop and remove", () => {
  it("asks for SIGTERM with the grace period, and minds neither an ended nor a missing machine", async () => {
    const { fake, client } = setup();
    const bodies: unknown[] = [];
    const host = client(async (method, url, body, ...rest) => {
      if (url.endsWith("/stop")) bodies.push(body);
      return fake.http(method, url, body, ...rest);
    });
    const machine = await host.start(spec());
    await host.stop(machine);
    expect(bodies).toEqual([{ signal: "SIGTERM", timeout: `${STOP_TIMEOUT_S}s` }]);
    expect((await host.list())[0].exit).toEqual({ kind: "stopped" });
    await host.stop(machine);
    await host.remove(machine);
    await host.stop(machine);
    await host.remove(machine);
    expect(await host.list()).toEqual([]);
  });

  it("asks again while the machine is still booting", async () => {
    const { fake, client } = setup();
    let refusals = 2;
    const host = client(async (method, url, ...rest) =>
      url.endsWith("/stop") && refusals-- > 0 ? { status: 412, text: "not started" } : fake.http(method, url, ...rest));
    const machine = await host.start(spec());
    await host.stop(machine);
    expect(fake.machine(APP, "chant-deploy-1234")!.state).toBe("stopped");
  });

  it("does not list a machine that is no chant run", async () => {
    const { fake, host } = setup();
    await fake.http("POST", `http://flaps/v1/apps/${APP}/machines`, { name: "web", config: { image: "nginx" } });
    expect(await host.list()).toEqual([]);
  });
});

describe("the scripts on the machine", () => {
  const run = promisify(execFile);
  const here = async () => {
    const dir = await mkdtemp(join(tmpdir(), "chant-fly-run-"));
    const at = (script: string) => script.replaceAll("/tmp/chant-run", `${dir}/chant-run`);
    const read = async (offset: number, most = 1000) => {
      const { stdout } = await run("bash", ["-c", at(READ_SCRIPT), "chant", String(offset), String(most)]);
      const [state, ...rest] = stdout.split("\n");
      return { state, text: Buffer.from(rest.join(""), "base64").toString() };
    };
    return { dir, at, wrapper: at(wrapper(["KEEP"])), read };
  };

  it("waits for its credentials, and passes them to the entrypoint alone", async () => {
    const { dir, at } = await here();
    await writeFile(`${dir}/chant-run.read`, "");
    const hand = (stdin: string) => new Promise<{ code: unknown; err: string }>((done) => {
      const child = spawn("bash", ["-c", at(HAND_SCRIPT)]);
      let err = "";
      child.stderr.on("data", (d) => { err += String(d); });
      child.on("close", (code) => done({ code, err }));
      child.stdin.on("error", () => {}).end(stdin);
    });
    const child = spawn("bash", ["-c", at(wrapper([], true)), "chant", `eval "$(cat <&9)"; echo "got $CHANT_GIT_TOKEN and $OWN"; ps eww -p $PPID 2>/dev/null || tr '\\0' '\\n' < /proc/$PPID/environ`], { env: { PATH: process.env.PATH, OWN: "app secret" } });
    let out = "";
    child.stdout.on("data", (d) => { out += String(d); });
    const code = new Promise((done) => child.on("close", done));
    expect(await hand("")).toMatchObject({ code: 1, err: expect.stringContaining("no standard input") });
    expect(await hand(handLine({ CHANT_GIT_TOKEN: "it's a 's3cret'" }))).toEqual({ code: 0, err: "" });
    expect(await code).toBe(0);
    expect(out).toContain("got it's a 's3cret' and app secret");
    expect(out.split("\n").slice(1).join("\n")).not.toContain("s3cret");
    // A client whose first answer was lost asks again.
    expect(await hand(handLine({ CHANT_GIT_TOKEN: "x" }))).toEqual({ code: 0, err: "" });
    expect(await readdir(dir)).not.toContain("chant-run.hand");
  });

  it("reads the output in parts, keeps the machine up until all is read, and exits as the run did", async () => {
    const { dir, wrapper, read } = await here();
    expect(await read(0)).toEqual({ state: "running", text: "" });
    const child = spawn("bash", ["-c", wrapper, "chant", `printf 'hello\\nworld\\n' > ${dir}/chant-run.out; exit 3`]);
    const code = new Promise((done) => child.on("close", done));
    await expect.poll(() => readFile(`${dir}/chant-run.ended`, "utf8").catch(() => "")).toBe("3");
    expect(await read(0, 6)).toEqual({ state: "ended", text: "hello\n" });
    expect(await read(6)).toEqual({ state: "ended", text: "world\n" });
    expect(child.exitCode).toBeNull();
    expect(await read(12)).toEqual({ state: "ended", text: "" });
    expect(await code).toBe(3);
  });

  it("hands what an install does not need on by descriptor, out of every process's environment", async () => {
    const { dir, wrapper } = await here();
    await writeFile(`${dir}/chant-run.read`, "");
    const entrypoint = `got=$(cat <&9); exec 9<&-; echo "got $got"; env; ps eww -p $PPID 2>/dev/null || tr '\\0' '\\n' < /proc/$PPID/environ`;
    const child = spawn("bash", ["-c", wrapper, "chant", entrypoint], { env: { PATH: process.env.PATH, CHANT_GIT_READ_TOKEN: "s3cret", KEEP: "1" } });
    let out = "";
    child.stdout.on("data", (d) => { out += String(d); });
    expect(await new Promise((done) => child.on("close", done))).toBe(0);
    expect(out).toContain("got export CHANT_GIT_READ_TOKEN=s3cret");
    expect(out).toContain("KEEP=1");
    expect(out.replace("CHANT_GIT_READ_TOKEN=s3cret", "")).not.toContain("s3cret");
  });

  it("passes SIGTERM on and keeps the run's own exit code", async () => {
    const { dir, wrapper } = await here();
    await writeFile(`${dir}/chant-run.read`, "");
    const child = spawn("bash", ["-c", wrapper, "chant", `trap 'sleep 0.2; exit 7' TERM; echo up; while :; do sleep 0.05; done`]);
    const code = new Promise((done) => child.on("close", done));
    await new Promise((done) => child.stdout.once("data", done));
    child.kill("SIGTERM");
    expect(await code).toBe(7);
  });
});
