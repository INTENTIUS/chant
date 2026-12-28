/** `createMachinePerRunRuntime` over the in-memory host and ledger: no machine, no repository. */

import { describe, expect, it } from "vitest";
import type { ChantConfig } from "../../config";
import type { StepRecord } from "../local-executor";
import type { OpRunRecord } from "../runtime";
import type { OpConfig } from "../types";
import { fakeRunMachineHost, memoryRunLedger, type FakeRunMachineHostOptions } from "./fake";
import { createMachinePerRunRuntime, runIdentityOf, runMachineName, runMetadata, type MachinePerRunTarget, type RunMachineHost } from "./machine-runtime";
import { GIT_READ_TOKEN_ENV, GIT_TOKEN_ENV, HOSTED_RUN_ID_ENV } from "./scripts";

const OP = { name: "deploy", overview: "Deploy", phases: [], labels: { Env: "prod" } } as unknown as OpConfig;
const REPO = "https://github.com/acme/infra.git";
const STEP: StepRecord = { phase: "Apply", fn: "shellCmd", status: "ok", durationMs: 5 };

function record(id: string, over: Partial<OpRunRecord> = {}): OpRunRecord {
  return {
    version: 1, id, op: "deploy", env: "prod", started: "2026-12-01T10:00:00.000Z", ended: "2026-12-01T10:01:00.000Z",
    status: "ok", labels: {}, outcomes: {}, phases: [{ name: "Apply", status: "ok", steps: [{ fn: "shellCmd", status: "ok", durationMs: 5 }] }], ...over,
  };
}

function setup(opts: FakeRunMachineHostOptions & { target?: Partial<MachinePerRunTarget>; env?: NodeJS.ProcessEnv; git?: Record<string, string>; records?: OpRunRecord[] } = {}) {
  const host = fakeRunMachineHost(opts);
  const ledger = memoryRunLedger(opts.records);
  const stderr: string[] = [];
  const git: Record<string, string> = {
    "remote get-url origin": "git@github.com:acme/infra.git",
    "rev-parse HEAD": "0123456789abcdef0123456789abcdef01234567",
    "rev-parse --show-prefix": "",
    "status --porcelain --untracked-files=no": "",
    ...opts.git,
  };
  const profiles: (string | undefined)[] = [];
  /** A client: a process of its own, sharing the host and the repository. */
  const client = (h: RunMachineHost = host) => createMachinePerRunRuntime({
    name: "test",
    config: {} as ChantConfig,
    env: opts.env ?? {},
    git: async (args) => git[args.join(" ")],
    ledger,
    now: () => new Date("2026-12-01T10:00:00.000Z"),
    stderr: (c) => void stderr.push(c),
    outputDrainMs: 50,
    resolve: ({ profile }) => { profiles.push(profile); return { host: h, ...opts.target }; },
  });
  return { host, ledger, stderr, profiles, client, provider: client() };
}

describe("start", () => {
  it("starts one machine with the run's identity, streams it and removes it", async () => {
    const { provider, host, ledger, stderr } = setup({
      env: { [GIT_TOKEN_ENV]: "s3cret" },
      target: { env: { REGION: "ams" }, secretEnv: { KEY: "k" }, preamble: "export ROLE=x" },
      onStart: (m) => {
        const rec = record(m.spec.run.runId);
        ledger.records.push(rec);
        m.print(`cloning\n${JSON.stringify(STEP)}\n${JSON.stringify(rec).slice(0, 30)}`);
        m.print(`${JSON.stringify(rec).slice(30)}\n`);
        m.end({ kind: "exited", exitCode: 0 });
      },
    });
    const steps: StepRecord[] = [];
    const handle = await provider.start(OP, { env: "prod", progress: (s) => void steps.push(s) });
    expect(await handle.result()).toMatchObject({ op: "deploy", runId: handle.runId, state: "completed" });
    expect(steps).toEqual([STEP]);
    expect(stderr.join("")).toBe("cloning\n");

    const [{ spec, calls }] = host.started;
    expect(calls).toEqual(["remove"]);
    expect(spec.run).toEqual({ repo: REPO, op: "deploy", runId: handle.runId, startedAt: "2026-12-01T10:00:00.000Z" });
    expect(spec.env).toEqual({ REGION: "ams", [HOSTED_RUN_ID_ENV]: handle.runId });
    expect(spec.secretEnv).toEqual({ KEY: "k", [GIT_TOKEN_ENV]: "s3cret" });
    expect(spec.command.slice(0, 2)).toEqual(["bash", "-c"]);
    expect(spec.command[2]).toContain("export ROLE=x");
    expect(spec.command[2]).toContain("chant run deploy --env prod --on local");
    expect(spec.command[2]).not.toContain("s3cret");
    expect(ledger.records).toHaveLength(1);
  });

  it("refuses an op that is already running, and runs another op beside it", async () => {
    const { provider, client } = setup();
    const first = await provider.start(OP, {});
    await expect(client().start(OP, {})).rejects.toThrow(
      `test runtime: machine m-1 is running op "deploy" (run ${first.runId}). One run of an op at a time: wait for it, or \`chant run cancel deploy --on test --force\`.`,
    );
    await expect(client().start({ ...OP, name: "migrate" }, {})).resolves.toBeDefined();
  });

  it("refuses the second of two runs started at once, by the machine's name", async () => {
    const { client, host } = setup();
    const both = await Promise.allSettled([client().start(OP, {}), client().start(OP, {})]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((both.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toContain('is running op "deploy"');
    expect(host.started).toHaveLength(1);
  });

  it("hands the host the signal, and is cancelled when the start gives up on it", async () => {
    const { host, client, stderr } = setup();
    const cancel = new AbortController();
    const waits: RunMachineHost = {
      ...host,
      start: ({ signal }) => new Promise((_done, reject) => {
        signal!.addEventListener("abort", () => reject(new Error("gave up waiting")));
        setTimeout(() => cancel.abort(), 1);
      }),
    };
    const handle = await client(waits).start(OP, { signal: cancel.signal });
    expect(await handle.result()).toMatchObject({ op: "deploy", runId: handle.runId, state: "cancelled" });
    expect(stderr.join("")).toBe("test: gave up waiting\n");
    await expect(client({ ...host, start: async () => { throw new Error("no capacity"); } }).start(OP, {})).rejects.toThrow("no capacity");
  });

  it("does not see another repository's machines", async () => {
    const { host, provider, client } = setup();
    await host.start({ run: { repo: "https://github.com/acme/other.git", op: "deploy", runId: "x", startedAt: "2026-12-01T09:00:00.000Z" }, name: "other", command: [], env: {}, secretEnv: {} });
    await expect(provider.start(OP, {})).resolves.toBeDefined();
    expect((await client().status("deploy"))?.runId).not.toBe("x");
  });

  it("tells a lost machine from a failed run, and records it", async () => {
    const { provider, host, ledger, client } = setup({
      onStart: (m) => { m.print(`${JSON.stringify(STEP)}\n`); m.end({ kind: "lost", reason: "evicted:\nnode pressure" }); },
    });
    const handle = await provider.start(OP, {});
    const status = await handle.result();
    expect(status).toMatchObject({
      state: "failed",
      runId: handle.runId,
      failure: { code: "machine-lost", reason: "machine m-1 was lost before the run ended: evicted: node pressure" },
    });
    expect(ledger.records).toMatchObject([{ id: handle.runId, env: "prod", status: "fail", phases: [{ name: "Apply" }] }]);
    expect(host.started[0].calls).toEqual(["remove"]);
    expect(await client().status("deploy")).toMatchObject({ failure: { code: "machine-lost" } });

    // Its own record, should it turn up after all, wins.
    ledger.records.push(record(handle.runId));
    expect(await client().status("deploy")).toMatchObject({ state: "completed" });
  });

  it("records a run that ended without recording itself, so status does not answer with the one before", async () => {
    const ends = [
      [{ kind: "exited", exitCode: 137, reason: "OOMKilled" }, "failed", { code: "command-failed", exitCode: 137 }],
      [{ kind: "exited", exitCode: 125 }, "failed", { code: "setup-failed", exitCode: 125 }],
      [{ kind: "exited", exitCode: 143 }, "cancelled", { code: "cancelled" }],
      [{ kind: "stopped" }, "cancelled", { code: "cancelled" }],
    ] as const;
    for (const [exit, state, failure] of ends) {
      const { provider, client, ledger } = setup({
        records: [record("yesterday", { started: "2026-11-30T10:00:00.000Z" })],
        onStart: (m) => { m.print(`${JSON.stringify(STEP)}\nlast words\n`); m.end(exit); },
      });
      const handle = await provider.start(OP, {});
      expect(await handle.result()).toMatchObject({ runId: handle.runId, state });
      expect(ledger.records.slice(1)).toMatchObject([{ id: handle.runId, env: "prod", status: "fail", gitSha: "0123456789abcdef0123456789abcdef01234567", phases: [{ name: "Apply" }], failure }]);
      expect(ledger.records[1].failure?.reason).not.toContain("last words");
      expect(await client().status("deploy")).toMatchObject({ runId: handle.runId, state });
      expect((await client().log("deploy")).map((r) => r.id)).toEqual([handle.runId, "yesterday"]);
    }
  });

  it("goes by chant's exit code when the run passed, found drift or waits and its record reached nobody", async () => {
    for (const [exitCode, state, status, drift] of [[0, "completed", "ok", undefined], [2, "completed", "ok", true], [3, "gated", "gated", undefined]] as const) {
      const { provider, client, ledger, stderr } = setup({ output: false, onStart: (m) => m.end({ kind: "exited", exitCode }) });
      const handle = await provider.start(OP, {});
      const ended = await handle.result();
      expect(ended).toMatchObject({ runId: handle.runId, state });
      expect(ended.drift).toBe(drift);
      expect(ended.error).toBeUndefined();
      expect(ended.failure).toBeUndefined();
      expect(stderr.join("")).toContain(`chant exited ${exitCode} on machine m-1 and its run record did not arrive`);
      expect(ledger.records).toMatchObject([{ id: handle.runId, status }]);
      expect(ledger.records[0].failure).toBeUndefined();
      const later = await client().status("deploy");
      expect(later).toMatchObject({ state });
      expect(later?.drift).toBe(drift);
    }
    // A machine whose client died answers the same.
    const { host, client } = setup();
    await host.start({ run: { repo: REPO, op: "deploy", runId: "left", startedAt: "2026-12-01T09:00:00.000Z" }, name: "left", command: [], env: {}, secretEnv: {} });
    host.started[0].end({ kind: "exited", exitCode: 0 });
    expect(await client().status("deploy")).toMatchObject({ runId: "left", state: "completed" });
  });

  it("asks chant on the machine to fail on drift when the caller does", async () => {
    const { provider, host } = setup();
    await provider.start(OP, { failOnDrift: true });
    expect(host.started[0].spec.command[2]).toContain("chant run deploy --fail-on-drift --on local");
  });

  it("lets a run's own record win over the one its client wrote for it, whichever came first", async () => {
    for (const ownFirst of [true, false]) {
      const { provider, client, ledger } = setup({ onStart: (m) => m.end({ kind: "exited", exitCode: 1 }) });
      const handle = await provider.start(OP, {});
      await handle.result();
      const own = record(handle.runId, { status: "gated", gate: { name: "ok", since: "2026-12-01T10:00:30.000Z" } });
      if (ownFirst) ledger.records.unshift(own);
      else ledger.records.push(own);
      expect(await client().status("deploy")).toMatchObject({ state: "gated", gate: { name: "ok" } });
    }
  });

  it("keeps the reason a machine was lost for when the run still recorded its failure", async () => {
    const { provider, ledger } = setup({
      onStart: (m) => {
        ledger.records.push(record(m.spec.run.runId, { status: "fail", phases: [{ name: "Apply", status: "fail", steps: [{ fn: "x", status: "fail", durationMs: 1, error: "The operation was aborted" }] }] }));
        m.end({ kind: "lost", reason: "DeadlineExceeded: the run took\nlonger than 7200 s" });
      },
    });
    const status = await (await provider.start(OP, {})).result();
    expect(status).toMatchObject({
      state: "failed",
      failure: { code: "machine-lost", reason: "machine m-1 was lost: DeadlineExceeded: the run took longer than 7200 s" },
      error: "Apply: The operation was aborted\nmachine m-1 was lost: DeadlineExceeded: the run took longer than 7200 s",
    });
    expect(ledger.records).toHaveLength(1);
  });

  it("trusts the record of a machine that went away after the run had ended", async () => {
    const { provider, ledger } = setup({
      output: false,
      onStart: (m) => { ledger.records.push(record(m.spec.run.runId)); m.end({ kind: "lost", reason: "gone" }); },
    });
    const status = await (await provider.start(OP, {})).result();
    expect(status.state).toBe("completed");
    expect(status.failure).toBeUndefined();
  });

  it("gives the steps from the record when the host cannot stream", async () => {
    const { provider, ledger } = setup({
      output: false,
      onStart: (m) => { ledger.records.push(record(m.spec.run.runId)); m.end({ kind: "exited", exitCode: 0 }); },
    });
    const steps: StepRecord[] = [];
    await (await provider.start(OP, { progress: (s) => void steps.push(s) })).result();
    expect(steps).toEqual([STEP]);
  });

  it("says a completed run found drift, from its output, from its record and from the ledger", async () => {
    const outcome = { name: "Drift", value: true };
    const found = (id: string) => record(id, { outcomes: { Drift: true }, phases: [{ name: "Watch", status: "ok", steps: [{ fn: "lifecycleDiff", status: "ok", durationMs: 5, outcome }] }] });
    for (const output of [true, false]) {
      const { provider, client, ledger } = setup({
        output,
        onStart: (m) => {
          if (output) m.print(`${JSON.stringify(found(m.spec.run.runId))}\n`);
          else ledger.records.push(found(m.spec.run.runId));
          m.end({ kind: "exited", exitCode: 2 });
        },
      });
      expect(await (await provider.start(OP, {})).result()).toMatchObject({ state: "completed", drift: true });
      expect(await client().status("deploy")).toMatchObject({ state: "completed", drift: true });
    }
    const { provider } = setup({ onStart: (m) => { m.print(`${JSON.stringify(record(m.spec.run.runId))}\n`); m.end({ kind: "exited", exitCode: 0 }); } });
    expect((await (await provider.start(OP, {})).result()).drift).toBeUndefined();
  });

  it("pushes the record itself when the machine could not", async () => {
    const { provider, ledger } = setup({
      onStart: (m) => { m.print(`${JSON.stringify(record(m.spec.run.runId))}\n`); m.end({ kind: "exited", exitCode: 0 }); },
    });
    const handle = await provider.start(OP, {});
    await handle.result();
    expect(ledger.records.map((r) => r.id)).toEqual([handle.runId]);
  });

  it("names a setup failure and a crash apart", async () => {
    const run = async (exitCode: number, reason?: string) =>
      (await setup({ onStart: (m) => { m.print("push it first\n"); m.end({ kind: "exited", exitCode, ...(reason ? { reason } : {}) }); } }).provider.start(OP, {})).result();
    expect(await run(125)).toMatchObject({ state: "failed", failure: { code: "setup-failed" }, error: expect.stringContaining("push it first") });
    expect(await run(137, "OOMKilled")).toMatchObject({ state: "failed", failure: { code: "command-failed", exitCode: 137, reason: expect.stringContaining("OOMKilled") } });
  });

  it("stops the machine when the caller aborts", async () => {
    const { provider, host } = setup();
    const controller = new AbortController();
    const handle = await provider.start(OP, { signal: controller.signal });
    controller.abort();
    expect((await handle.result()).state).toBe("cancelled");
    expect(host.started[0].calls).toEqual(["stop", "remove"]);
  });

  it("starts nothing for a caller that already aborted", async () => {
    const { provider, host } = setup();
    expect((await (await provider.start(OP, { signal: AbortSignal.abort() })).result()).state).toBe("cancelled");
    expect(host.started).toEqual([]);
  });

  it("leaves the machine alone when it can no longer be watched", async () => {
    const { host, client } = setup();
    const handle = await client({ ...host, wait: async () => { throw new Error("401"); } }).start(OP, {});
    await expect(handle.result()).rejects.toThrow(/lost touch with machine m-1 \(401\).*goes on without this client/);
    expect(host.started[0].calls).toEqual([]);
    expect((await client().status("deploy"))?.state).toBe("running");
  });

  it("takes credentials in the origin URL out of the script and uses them as the token", async () => {
    const { provider, host } = setup({ git: { "remote get-url origin": "https://ci:t0ken@github.com/acme/infra.git" } });
    await provider.start(OP, {});
    const { spec } = host.started[0];
    expect(spec.run.repo).toBe(REPO);
    expect(spec.command[2]).not.toContain("t0ken");
    expect(spec.secretEnv[GIT_TOKEN_ENV]).toBe("t0ken");
  });

  it("refuses a directory below the repository's root", async () => {
    const { provider } = setup({ git: { "rev-parse --show-prefix": "apps/web/" } });
    await expect(provider.start(OP, {})).rejects.toThrow(/root of the repository/);
  });

  it("refuses a named git token that is not set", async () => {
    const { provider } = setup({ target: { gitToken: { env: "PROD_GIT" } } });
    await expect(provider.start(OP, {})).rejects.toThrow(/git token variable PROD_GIT is not set/);
  });

  it("resolves the profile a run names", async () => {
    const { provider, profiles } = setup();
    await provider.start(OP, { profile: "prod" });
    expect(profiles).toEqual(["prod"]);
  });

  it("status, list and cancel look under the profile they name", async () => {
    const { client, profiles } = setup();
    await client().status(OP.name, { profile: "prod" });
    await client().list([OP], { profile: "staging" });
    await expect(client().cancel(OP.name, { force: true, profile: "dev" })).rejects.toThrow("no machine is running");
    expect(profiles).toEqual(["prod", "staging", "dev"]);
  });
});

describe("a client that died", () => {
  it("is answered for by the machine while it runs and by the ledger after", async () => {
    const { provider, client, host, ledger } = setup();
    const { runId } = await provider.start(OP, {});
    expect(await client().status("deploy")).toEqual({ op: "deploy", runId, state: "running", startedAt: "2026-12-01T10:00:00.000Z" });
    ledger.records.push(record(runId, { status: "gated", gate: { name: "ok", since: "2026-12-01T10:00:30.000Z" } }));
    expect(await client().status("deploy")).toMatchObject({ runId, state: "gated", gate: { name: "ok" } });
    expect((await client().log("deploy", { limit: 1 })).map((r) => r.id)).toEqual([runId]);
    expect(host.started[0].calls).not.toContain("stop");
  });

  it("leaves a lost machine that status reports, and the next run records and clears", async () => {
    const { host, client, ledger } = setup();
    const run = { repo: REPO, op: "deploy", runId: "dead", startedAt: "2026-12-01T09:00:00.000Z" };
    await host.start({ run, name: runMachineName(REPO, "deploy"), command: [], env: {}, secretEnv: {} });
    host.started[0].end({ kind: "lost", reason: "host failure" });
    expect(await client().status("deploy")).toMatchObject({ runId: "dead", state: "failed", failure: { code: "machine-lost" } });
    await client().start(OP, {});
    expect(host.started[0].calls).toEqual(["remove"]);
    expect(ledger.records).toMatchObject([{ id: "dead", failure: { code: "machine-lost" } }]);
  });

  it("leaves a crashed machine that the next run records and clears, once", async () => {
    const { host, client, ledger } = setup({ records: [record("done", { started: "2026-12-01T08:00:00.000Z" })] });
    for (const [runId, exitCode] of [["done", 0], ["dead", 137]] as const) {
      const at = host.started.length;
      await host.start({ run: { repo: REPO, op: "deploy", runId, startedAt: `2026-12-01T0${8 + at}:00:00.000Z` }, name: `left-${at}`, command: [], env: {}, secretEnv: {} });
      host.started[at].end({ kind: "exited", exitCode });
    }
    await client().start(OP, {});
    expect(host.started.slice(0, 2).map((m) => m.calls)).toEqual([["remove"], ["remove"]]);
    expect(ledger.records).toMatchObject([{ id: "done" }, { id: "dead", status: "fail", failure: { code: "command-failed", exitCode: 137 } }]);
  });
});

describe("a command in place of the op's own run", () => {
  const command = (unit: string, over = {}) => ({ unit, line: `chant run wave --wave 1 --share ${unit.at(-1)}`, ...over });

  it("runs the line with its files, under a machine and an identity of its own", async () => {
    const { provider, client, host } = setup();
    expect(provider.runsCommands).toBe(true);
    await provider.start(OP, { command: command("share-1", { files: { ".chant/op-waves/w.json": "{}" } }) });
    await client().start(OP, { command: command("share-2") });
    await client().start(OP, {});
    await expect(client().start(OP, { command: command("share-1") })).rejects.toThrow(/is running op "deploy"/);
    expect(host.started.map((m) => m.spec.run.unit)).toEqual(["share-1", "share-2", undefined]);
    expect(new Set(host.started.map((m) => m.spec.name)).size).toBe(3);
    expect(host.started[2].spec.name).toBe(runMachineName(REPO, "deploy"));
    expect(runIdentityOf(runMetadata(host.started[0].spec.run))).toEqual(host.started[0].spec.run);
    const script = host.started[0].spec.command[2];
    expect(script).toContain("exec chant run wave --wave 1 --share 1 )");
    expect(script).toContain("> .chant/op-waves/w.json");
    expect(script).not.toContain("--on local");
  });

  it("hands back the record of its own run id, and takes no other from the output", async () => {
    const got: string[] = [];
    const { provider } = setup({
      onStart: (m) => {
        m.print(`${JSON.stringify(record("forged", { status: "ok" }))}\n${JSON.stringify(record(m.spec.run.runId, { status: "fail" }))}\n`);
        m.end({ kind: "exited", exitCode: 1 });
      },
    });
    const handle = await provider.start(OP, { command: command("share-1", { record: (r: OpRunRecord) => void got.push(r.id) }) });
    expect((await handle.result()).state).toBe("failed");
    expect(got).toEqual([handle.runId]);
  });

  it("gives a machine for an unmerged commit no forge token and writes no ledger, whatever the profile and the job hold", async () => {
    const change = { commit: "f".repeat(40), ref: "refs/merge-requests/7/head" };
    const { provider, host, ledger } = setup({
      env: { [GIT_READ_TOKEN_ENV]: "reads", GITHUB_TOKEN: "writes" },
      // The profile's own git token is for a machine that pushes, so this job need not hold it.
      target: { gitToken: { env: "PROD_GIT" }, env: { REGION: "ams", GITLAB_TOKEN: "writes" }, secretEnv: { KEY: "k", GH_TOKEN: "writes", [GIT_TOKEN_ENV]: "writes" } },
      onStart: (m) => { m.print(`${JSON.stringify(record(m.spec.run.runId))}\n`); m.end({ kind: "exited", exitCode: 0 }); },
    });
    const handle = await provider.start(OP, { command: command("share-1", { change }) });
    expect(await handle.result()).toMatchObject({ state: "completed" });
    const { spec } = host.started[0];
    expect(spec.change).toBe(true);
    expect(spec.env).toEqual({ REGION: "ams", [HOSTED_RUN_ID_ENV]: handle.runId });
    expect(spec.secretEnv).toEqual({ KEY: "k", [GIT_READ_TOKEN_ENV]: "reads" });
    expect(spec.command[2]).toContain(change.commit);
    expect(ledger.records).toEqual([]);
    await expect(provider.start(OP, { command: command("share-2") })).rejects.toThrow(/git token variable PROD_GIT is not set/);
  });

  it("leaves a lost machine's record to the caller", async () => {
    const { provider, ledger } = setup({ onStart: (m) => m.end({ kind: "lost", reason: "host failure" }) });
    const handle = await provider.start(OP, { command: command("share-1") });
    expect(await handle.result()).toMatchObject({ state: "failed", failure: { code: "machine-lost" } });
    expect(ledger.records).toEqual([]);
  });

  it("does not take a command's exit 0 for a result without its record", async () => {
    const { provider, ledger } = setup({ onStart: (m) => m.end({ kind: "exited", exitCode: 0 }) });
    expect(await (await provider.start(OP, { command: command("share-1") })).result()).toMatchObject({ state: "failed", failure: { code: "command-failed", exitCode: 0 } });
    expect(ledger.records).toEqual([]);
  });

  it("refuses a bad unit, a line break, a path outside the clone and files a command line cannot hold", async () => {
    const { provider, host } = setup();
    await expect(provider.start(OP, { command: command("a b") })).rejects.toThrow(/not a unit/);
    await expect(provider.start(OP, { command: { unit: "a", line: "a\nb" } })).rejects.toThrow(/one line/);
    for (const path of ["../x", "/etc/x", ".git/config", "a//b", "a b"]) {
      await expect(provider.start(OP, { command: command("share-1", { files: { [path]: "" } }) })).rejects.toThrow(/not a path inside the clone/);
    }
    const noise = Array.from({ length: 20_000 }, (_, i) => `${Math.sin(i)}`).join("");
    await expect(provider.start(OP, { command: command("share-1", { files: { "x.json": noise } }) })).rejects.toThrow(/command line holds/);
    expect(host.started).toEqual([]);
  });
});

describe("reads", () => {
  it("lists the machine's run over the record, per op", async () => {
    const { provider, client } = setup({ records: [record("old", { started: "2026-11-01T00:00:00.000Z" }), record("m-1", { op: "migrate" })] });
    const { runId } = await provider.start(OP, {});
    const states = await client().list([OP, { ...OP, name: "migrate" }, { ...OP, name: "never" }]);
    expect(states.get("deploy")).toMatchObject({ runId, state: "running" });
    expect(states.get("migrate")).toMatchObject({ runId: "m-1", state: "completed" });
    expect(states.has("never")).toBe(true);
    expect(states.get("never")).toBeUndefined();
  });

  it("answers from the ledger when the host does not", async () => {
    const { client, host, stderr } = setup({ records: [record("r-1")] });
    expect(await client({ ...host, list: async () => { throw new Error("503"); } }).status("deploy")).toMatchObject({ runId: "r-1" });
    expect(stderr.join("")).toContain("a run in progress is not shown");
  });
});

describe("cancel", () => {
  it("stops the op's machine, and refuses when none is running", async () => {
    const { provider, client, host } = setup();
    const handle = await provider.start(OP, {});
    await expect(client().cancel("migrate", { force: true })).rejects.toThrow('test runtime: no machine is running op "migrate".');
    await client().cancel("deploy", { force: true });
    expect((await handle.result()).state).toBe("cancelled");
    expect(host.started[0].calls).toEqual(["stop", "remove"]);
  });
});

describe("identity", () => {
  it("round-trips through metadata", () => {
    const run = { repo: REPO, op: "deploy", runId: "r", startedAt: "2026-12-01T10:00:00.000Z" };
    expect(runIdentityOf(runMetadata(run))).toEqual(run);
    expect(runIdentityOf({ app: "web" })).toBeUndefined();
  });

  it("makes a name a platform accepts, one per op and repository", () => {
    const name = runMachineName(REPO, `Deploy_${"x".repeat(80)}`);
    expect(name).toMatch(/^[a-z][a-z0-9-]*[a-z0-9]$/);
    expect(name.length).toBeLessThanOrEqual(56);
    expect(runMachineName(REPO, "a")).not.toBe(runMachineName("https://github.com/acme/other.git", "a"));
  });

  it("gives a repository one name, whichever way its clone URL ends", () => {
    const name = runMachineName("https://gitlab.com/acme/infra", "up", "wave-1");
    expect(runMachineName("https://gitlab.com/acme/infra.git", "up", "wave-1")).toBe(name);
    expect(runMachineName("https://gitlab.com/acme/infra/", "up", "wave-1")).toBe(name);
    expect(runMachineName("https://gitlab.com/acme/infra.github", "up", "wave-1")).not.toBe(name);
  });
});
