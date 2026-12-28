/**
 * An op wave's apply on an op runtime, over the in-memory machine host: the
 * forge's applying job starts a run and waits, and the "machine" is a second
 * directory that gets the files the entrypoint writes and runs the job's own
 * command line there.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChantConfig } from "../config";
import { opWaveKeptMachines, opWaveMachines } from "../cli/handlers/wave-host";
import type { LexiconPlugin } from "../lexicon";
import { parseArgs } from "../cli/parse-args";
import { memoryGateLedgerPort } from "./gate";
import { fakeRunMachineHost, memoryRunLedger, type FakeRunMachine } from "./host/fake";
import { createMachinePerRunRuntime } from "./host/machine-runtime";
import { HOSTED_RUN_ID_ENV } from "./host/scripts";
import { BEFORE_MERGE_HEAD_ENV, BEFORE_MERGE_PR_ENV } from "./before-merge";
import { assertOpWavesSpec, opWaveOutcomeDir, opWaveOutcomePath, type OpWavesSpec } from "./op-waves";
import { opWaveRunRecordFileName } from "./op-waves-split";
import { opWaveHostLine, opWaveHostUnit, type OpWaveHost } from "./op-waves-host";
import { runOpWave, type OpWaveExec, type RunOpWaveOptions } from "./op-waves-run";
import type { OpRunRecord, OpRunRecordInput, OpRuntimeProvider } from "./runtime";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const BASE = "b".repeat(40);
const digest = (n: string) => `sha256:${n.repeat(64)}`;
const spec: OpWavesSpec = {
  name: "tf-apply",
  op: "tf-apply",
  plan: ["tool", "plan", "{target}", "--out", "{plan}"],
  apply: ["tool", "apply", "{target}", "--plan", "{plan}"],
  waves: [{ name: "apply", runs: [{ target: "a" }, { target: "b" }, { target: "c" }], shares: 2, gate: "never" }],
};

afterEach(() => {
  delete process.env[HOSTED_RUN_ID_ENV];
});

type Play = (m: FakeRunMachine, run: () => Promise<void>) => void | Promise<void>;

/** The forge's runner and the machine, each a directory of its own with its own plans. */
function setup(play: Play = (_m, run) => run()) {
  const forge = mkdtempSync(join(tmpdir(), "op-wave-host-forge-"));
  const plans: Record<string, string> = { a: "1", b: "2", c: "3" };
  /** Exit codes of the tool's commands, by verb. */
  const fail: Record<string, number> = {};
  const calls = { forge: [] as string[], machine: [] as string[] };
  const exec = (where: "forge" | "machine"): OpWaveExec => (argv, dir) => {
    calls[where].push(argv.join(" "));
    if (fail[argv[1]!]) return fail[argv[1]!]!;
    if (argv[1] === "plan") writeFileSync(join(dir, argv[4]!), JSON.stringify({ planDigest: digest(plans[argv[2]!]!) }));
    return 0;
  };
  const records = { forge: [] as OpRunRecordInput[], machine: [] as OpRunRecordInput[] };
  const log: string[] = [];
  const common = { spec, specFile: "waves.json", wave: 1, head: COMMIT, show: () => ({ sha: BASE, text: JSON.stringify(spec) }), gates: memoryGateLedgerPort() };
  const host = fakeRunMachineHost({
    onStart: (m) => play(m, async () => {
      const script = m.spec.command[2]!;
      const machine = mkdtempSync(join(tmpdir(), "op-wave-host-machine-"));
      // The entrypoint's own lines, so the files land as they do on a machine.
      const writes = script.split("\n").filter((l) => l.includes("gunzipSync"));
      execFileSync("bash", ["-c", writes.join("\n")], { cwd: machine });
      const line = /exec (chant run wave .*) \) & child=\$!/.exec(script)![1]!;
      const args = parseArgs(line.split(" ").slice(1));
      process.env[HOSTED_RUN_ID_ENV] = m.spec.env[HOSTED_RUN_ID_ENV]!;
      const stdout = process.stdout.write;
      process.stdout.write = ((text: string) => { m.print(text); return true; }) as typeof process.stdout.write;
      try {
        // Its clone is at the commit the script checks out.
        const head = /git checkout --quiet --force --detach ([0-9a-f]{40})/.exec(script)![1]!;
        const result = await runOpWave({ ...common, head, cwd: machine, exec: exec("machine"), runs: { append: async (r) => void records.machine.push(r) }, log: () => {}, ...(args.phase !== undefined ? { phase: args.phase as RunOpWaveOptions["phase"] } : {}), ...(args.share !== undefined ? { share: args.share } : {}), ...(args.base ? { base: args.base } : {}) });
        expect(process.env[HOSTED_RUN_ID_ENV]).toBeUndefined();
        m.end({ kind: "exited", exitCode: result.exitCode });
      } catch {
        m.end({ kind: "exited", exitCode: 1 });
      } finally {
        process.stdout.write = stdout;
      }
    }),
  });
  const ledger = memoryRunLedger();
  const git: Record<string, string> = { "remote get-url origin": "https://github.com/acme/infra.git", "rev-parse HEAD": COMMIT, "rev-parse --show-prefix": "", "status --porcelain --untracked-files=no": "" };
  const provider = createMachinePerRunRuntime({ name: "test", config: {} as ChantConfig, env: {}, git: async (args) => git[args.join(" ")], ledger, stderr: () => {}, outputDrainMs: 50, resolve: () => ({ host }) });
  const run = (over: Partial<RunOpWaveOptions>) => runOpWave({ ...common, cwd: forge, exec: exec("forge"), runs: { append: async (r) => void records.forge.push(r) }, log: (l) => void log.push(l), ...over });
  const outcome = (share: number) => (JSON.parse(readFileSync(join(forge, opWaveOutcomePath(spec, 1, { share })), "utf-8")) as { members: Record<string, { status: string }> }).members;
  return { forge, plans, fail, calls, records, log, host, provider, ledger, run, outcome, on: { provider } as OpWaveHost };
}

describe("an applying job on a runtime", () => {
  test("starts a run, applies the decided plans on the machine and takes the result from its record", async () => {
    const h = setup();
    expect(await h.run({ decide: true })).toMatchObject({ exitCode: 0, decision: { status: "not-required" } });
    h.calls.forge.length = 0;
    expect(await h.run({ share: 1, host: { ...h.on, profile: "prod" } })).toMatchObject({ exitCode: 0, applied: ["a", "b"], failed: [], moved: [], decision: { status: "not-required" } });
    expect(h.calls.forge).toEqual([]);
    expect(h.calls.machine.map((c) => c.split(" ").slice(0, 3).join(" "))).toEqual(["tool plan a", "tool plan b", "tool apply a", "tool apply b"]);
    const { run, env, name } = h.host.started[0]!.spec;
    // The name a product prints for the cloud's trust policy is the one the machine gets.
    const declared = { ...spec, waves: [{ ...spec.waves[0]!, runtime: { name: "test" } }] };
    expect(opWaveMachines(declared, "git@github.com:acme/infra.git")).toMatchObject([{ job: "wave-1-apply-share-1", share: 1, machine: name }, { share: 2 }]);
    expect(run).toMatchObject({ op: "tf-apply", unit: "wave-1-share-1" });
    // One record of the job, the machine's, under the run's id.
    expect(h.records.machine.map((r) => r.id)).toEqual([env[HOSTED_RUN_ID_ENV]]);
    expect(h.records.forge.map((r) => r.wave!.job)).toEqual(["decide"]);
    expect(h.outcome(1)).toEqual({ a: { status: "applied" }, b: { status: "applied" } });
    // A product's report of the job names the run.
    expect((await h.run({ share: 2, host: h.on })).hosted).toEqual({ runtime: "test", runId: h.host.started[1]!.spec.run.runId, state: "completed" });
  });

  test("a profile that keeps machines prints each of them for every job, since any may take it", async () => {
    const declared: OpWavesSpec = { ...spec, waves: [{ ...spec.waves[0]!, runtime: { name: "test", profile: "prod" } }] };
    const asked: unknown[] = [];
    const plugin = (machineNames?: OpRuntimeProvider["machineNames"]) => ({ name: "test", opRuntime: { name: "test", ...(machineNames ? { machineNames } : {}) } }) as unknown as LexiconPlugin;
    const cwd = mkdtempSync(join(tmpdir(), "op-wave-kept-"));
    const kept = await opWaveKeptMachines(declared, { cwd, plugins: [plugin(({ repo, profile }) => (asked.push([repo, profile]), ["pool-1", "pool-2"]))] });
    expect(opWaveMachines(declared, "git@github.com:acme/infra.git", { kept }).map((m) => [m.share, m.machine, m.kept])).toEqual([[1, "pool-1", true], [1, "pool-2", true], [2, "pool-1", true], [2, "pool-2", true]]);
    expect(asked[0]).toEqual(["https://github.com/acme/infra.git", "prod"]);
    // A runtime that keeps none names each job's own machine, as without the option.
    const none = await opWaveKeptMachines(declared, { cwd, plugins: [plugin()] });
    expect(opWaveMachines(declared, "git@github.com:acme/infra.git", { kept: none })).toEqual(opWaveMachines(declared, "git@github.com:acme/infra.git"));
  });

  test("a plan that moved on the machine is refused with exit 4, and the rest applies", async () => {
    const h = setup();
    await h.run({ decide: true });
    h.plans.b = "9";
    expect(await h.run({ share: 1, host: h.on })).toMatchObject({ exitCode: 4, applied: ["a"], moved: ["b"] });
    expect(h.calls.machine.filter((c) => c.startsWith("tool apply"))).toHaveLength(1);
    expect(h.outcome(1)).toEqual({ a: { status: "applied" }, b: { status: "not-applied" } });
    expect(h.log.join("\n")).toContain("b: its plan moved since wave 1 was decided");
  });

  test("a lost machine fails the job, names machine-lost and records it once under the run's id", async () => {
    const h = setup((m) => m.end({ kind: "lost", reason: "host failure" }));
    await h.run({ decide: true });
    expect(await h.run({ share: 2, host: h.on })).toMatchObject({ exitCode: 1, applied: [], failed: ["c"] });
    const runId = h.host.started[0]!.spec.run.runId;
    expect(h.records.forge.at(-1)).toMatchObject({ id: runId, status: "fail", failure: { code: "machine-lost" }, wave: { share: 2, failed: ["c"] } });
    expect(h.ledger.records).toEqual([]);
    expect(h.outcome(2)).toEqual({ c: { status: "failed" } });
  });

  test("a record for another plan set, commit, job or target is refused", async () => {
    const wave = (over: object) => ({ spec: "tf-apply", number: 1, name: "apply", job: "share", share: 2, exitCode: 0, applied: ["c"], failed: [], moved: [], ...over });
    const cases: [object, object, RegExp][] = [
      [{ digest: digest("9") }, {}, /it is for the plan set sha256:9+, and the wave was decided for/],
      [{}, { gitSha: "f".repeat(40) }, /it is for commit f+, and the wave was decided at/],
      [{ share: 1 }, {}, /it is another job's/],
      [{ applied: ["a"] }, {}, /it names a, which is no run of this job/],
    ];
    for (const [over, record, why] of cases) {
      let set = "";
      const h = setup((m) => {
        const r = { version: 1, id: m.spec.run.runId, op: "tf-apply", env: "local", started: "2026-12-01T10:00:00.000Z", ended: "2026-12-01T10:01:00.000Z", status: "ok", labels: {}, outcomes: {}, phases: [], gitSha: COMMIT, wave: wave({ digest: set, ...over }), ...record } as unknown as OpRunRecord;
        m.print(`${JSON.stringify(r)}\n`);
        m.end({ kind: "exited", exitCode: 0 });
      });
      set = (await h.run({ decide: true })).decision!.digest;
      expect(await h.run({ share: 2, host: h.on })).toMatchObject({ exitCode: 1, applied: [], failed: ["c"] });
      expect(h.log.join("\n")).toMatch(why);
    }
  });

  test("a job that throws on the machine says why, and the forge writes no second record", async () => {
    const h = setup();
    await h.run({ decide: true });
    const before = h.records.forge.length;
    h.fail.plan = 1;
    expect(await h.run({ share: 2, host: h.on })).toMatchObject({ exitCode: 1, applied: [], failed: ["c"] });
    expect(h.log.join("\n")).toContain("planning c exited 1");
    expect(h.records.machine).toHaveLength(1);
    expect(h.records.forge).toHaveLength(before);
  });

  test("a hook with runsOn forge runs on the forge's job once the machine applied, and the machine leaves it out", async () => {
    const hooked: OpWavesSpec = { ...spec, waves: [{ ...spec.waves[0]!, hooks: { after: { apply: [{ command: ["tool", "smoke"] }, { name: "release-cut", command: ["tool", "cut", "{runs}"], runsOn: "forge" }] } } }] };
    const over = { spec: hooked, show: () => ({ sha: BASE, text: JSON.stringify(hooked) }) };
    const verbs = (calls: string[]) => calls.map((c) => c.split(" ")[1]);
    const h = setup();
    await h.run({ ...over, decide: true });
    h.calls.forge.length = 0;
    expect(await h.run({ ...over, share: 1, host: h.on })).toMatchObject({ exitCode: 0, applied: ["a", "b"], hooks: [{ moment: "after-apply", name: "release-cut", exit: 0 }] });
    expect(verbs(h.calls.machine)).toEqual(["plan", "plan", "apply", "apply", "smoke"]);
    expect(verbs(h.calls.forge)).toEqual(["cut"]);

    // A cut that fails fails the job after the apply, and the runs stay applied.
    h.fail.cut = 1;
    expect(await h.run({ ...over, share: 1, host: h.on })).toMatchObject({ exitCode: 1, applied: ["a", "b"], failed: [] });
    expect(h.log.join("\n")).toContain("a hook after the apply failed on this job");
    delete h.fail.cut;
    // A machine whose apply failed runs no cut anywhere.
    h.fail.apply = 1;
    h.calls.forge.length = 0;
    expect(await h.run({ ...over, share: 2, host: h.on })).toMatchObject({ exitCode: 1, failed: ["c"] });
    expect(h.calls.forge).toEqual([]);
  });

  test("runsOn is for an after-apply hook that runs once", () => {
    const at = (hooks: object) => () => assertOpWavesSpec({ ...spec, hooks } as OpWavesSpec);
    const hook = { command: ["tool", "cut"], runsOn: "forge" };
    expect(at({ after: { apply: [hook] } })).not.toThrow();
    expect(at({ after: { plan: [hook] } })).toThrow(/runsOn "forge", which is for a hook of hooks\.after\.apply/);
    expect(at({ after: { apply: [{ ...hook, perRun: true }] } })).toThrow(/runs once for the wave/);
    expect(at({ after: { apply: [{ ...hook, runsOn: "machine" }] } })).toThrow(/use "forge"/);
  });

  test("starts no machine for a wave that waits or has no decision, and stops it when the job is cancelled", async () => {
    const waits = setup();
    const gated: OpWavesSpec = { ...spec, waves: [{ ...spec.waves[0]!, gate: "always" }] };
    const over = { spec: gated, show: () => ({ sha: BASE, text: JSON.stringify(gated) }) };
    await expect(waits.run({ ...over, share: 1, host: waits.on })).rejects.toThrow(/found no decision/);
    expect(await waits.run({ ...over, decide: true })).toMatchObject({ exitCode: 3 });
    expect(await waits.run({ ...over, share: 1, host: waits.on })).toMatchObject({ exitCode: 3, applied: [] });
    expect(waits.host.started).toEqual([]);

    const stop = new AbortController();
    const h = setup(() => void setTimeout(() => stop.abort(), 5));
    await h.run({ decide: true });
    expect(await h.run({ share: 1, host: { ...h.on, signal: stop.signal } })).toMatchObject({ exitCode: 1, failed: ["a", "b"] });
    expect(h.host.started[0]!.calls).toContain("stop");
    expect(h.log.join("\n")).toContain("the run is cancelled");
  });

  test("a deciding job and a runtime that runs no command line are refused", async () => {
    const h = setup();
    await expect(h.run({ decide: true, host: h.on })).rejects.toThrow(/only a share's or a job group's job/);
    await h.run({ decide: true });
    await expect(h.run({ share: 1, host: { provider: { name: "local" } as OpRuntimeProvider } })).rejects.toThrow(/the local runtime does not run a command line/);
    expect(existsSync(join(h.forge, opWaveOutcomePath(spec, 1, { share: 1 })))).toBe(true);
  });
});

describe("an apply before merge on a runtime", () => {
  const HEAD = "a".repeat(40);
  const before = { [BEFORE_MERGE_PR_ENV]: "7", [BEFORE_MERGE_HEAD_ENV]: HEAD, CHANT_FORGE_TOKEN: "writes", GITHUB_TOKEN: "writes" };
  /** The wave planned and decided as its plan and gate jobs do, ready for share 1's applying job. */
  async function decided(play?: Play, plans?: Record<string, string>) {
    const h = setup(play);
    vi.stubEnv("GITLAB_CI", "");
    for (const [k, v] of Object.entries(before)) vi.stubEnv(k, v);
    const run = (over: Partial<RunOpWaveOptions>) => h.run({ head: HEAD, ...over });
    Object.assign(h.plans, plans);
    expect(await run({ phase: "plan" })).toMatchObject({ exitCode: 0 });
    expect(await run({ phase: "gate" })).toMatchObject({ exitCode: 0 });
    h.calls.forge.length = 0;
    h.records.forge.length = 0;
    const file = () => JSON.parse(readFileSync(join(h.forge, opWaveOutcomeDir(spec), opWaveRunRecordFileName(1, { share: 1 })), "utf-8")) as OpRunRecord;
    return { ...h, file, apply: (over: Partial<RunOpWaveOptions> = {}) => run({ phase: "apply", share: 1, host: h.on, ...over }) };
  }
  afterEach(() => void vi.unstubAllEnvs());

  test("the machine fetches the decided head, applies the approved digest, and holds no forge token", async () => {
    const h = await decided();
    expect(await h.apply(), h.log.join("\n")).toMatchObject({ exitCode: 0, applied: ["a", "b"], failed: [], moved: [] });
    // The forge's job ran none of the change's commands, and wrote its record as a file for the record job.
    expect(h.calls.forge).toEqual([]);
    expect(h.calls.machine.map((c) => c.split(" ").slice(0, 3).join(" "))).toEqual(["tool plan a", "tool plan b", "tool apply a", "tool apply b"]);
    expect(h.records).toEqual({ forge: [], machine: [] });
    expect(h.file()).toMatchObject({ id: h.host.started[0]!.spec.run.runId, wave: { share: 1, exitCode: 0, applied: ["a", "b"] } });
    expect(h.ledger.records).toEqual([]);
    const { command, env, secretEnv, change } = h.host.started[0]!.spec;
    expect(change).toBe(true);
    expect(command[2]).toContain(`+refs/pull/7/head:refs/remotes/chant/before-merge-head`);
    expect(command[2]).toContain(`git checkout --quiet --force --detach ${HEAD}`);
    expect(command[2]).not.toContain("git push");
    expect(JSON.stringify([command, env, secretEnv])).not.toContain("writes");
    expect(secretEnv).toEqual({});
  });

  test("a plan that moved is refused with exit 4", async () => {
    const h = await decided();
    h.plans.b = "9";
    expect(await h.apply()).toMatchObject({ exitCode: 4, applied: ["a"], moved: ["b"] });
    expect(h.file()).toMatchObject({ wave: { exitCode: 4, applied: ["a"], moved: ["b"] } });
  });

  test("a wave its gate has not approved starts no machine and exits 3", async () => {
    const h = setup();
    for (const [k, v] of Object.entries(before)) vi.stubEnv(k, v);
    const gated: OpWavesSpec = { ...spec, waves: [{ ...spec.waves[0]!, gate: "always" }] };
    const job = { head: HEAD, spec: gated, show: () => ({ sha: BASE, text: JSON.stringify(gated) }) };
    await h.run({ ...job, phase: "plan" });
    expect(await h.run({ ...job, phase: "gate" })).toMatchObject({ exitCode: 3 });
    expect(await h.run({ ...job, phase: "apply", share: 1, host: h.on })).toMatchObject({ exitCode: 3, applied: [] });
    expect(h.host.started).toEqual([]);
  });

  test("a run the target branch's job groups do not hold stops the job", async () => {
    const h = await decided();
    const grouped: OpWavesSpec = { ...spec, waves: [{ name: "apply", gate: "never", runs: [{ target: "a" }, { target: "b" }], jobs: [{ name: "one", runs: ["a", "b"] }] }] };
    expect(await h.apply({ spec: grouped, share: undefined, group: "one" })).toMatchObject({ exitCode: 1, applied: [] });
    expect(h.log.join("\n")).toMatch(/run "c" is in no job group.*as the target branch has them, so nothing is applied/);
    expect(h.host.started).toEqual([]);
  });
});

test("the machine's command line and unit", () => {
  const job = { specFile: "ci/waves.json", wave: 2, group: "prod", share: 3, decision: { base: BASE } };
  expect(opWaveHostUnit(job)).toBe("wave-2-prod-share-3");
  expect(opWaveHostLine({ bin: "npx --no-install tool", args: ["--render-spec"], env: { A: "x y" } }, job)).toBe(
    `env 'A=x y' npx --no-install tool run wave --spec ci/waves.json --wave 2 --base ${BASE} --render-spec --group prod --share 3`,
  );
});
