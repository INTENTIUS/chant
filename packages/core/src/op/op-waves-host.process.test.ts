/**
 * An op wave applied on an op runtime from end to end on this computer: the
 * forge's jobs in one clone, and a "machine" that is a bash process running
 * the runtime's own entrypoint, with a home, a clone and a chant CLI process
 * of its own. The repository between them is a bare one in a temp dir.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { build } from "esbuild";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createMachinePerRunRuntime, type RunMachine, type RunMachineExit, type RunMachineHost } from "./host/machine-runtime";
import { composeChangeSet, type ChangeSetMember } from "../change-set";
import type { GateResolutionRecord } from "../lifecycle/gate-ledger";
import { gitGateLedgerPort, memoryGateLedgerPort, type GateLedgerPort } from "./gate";
import { HOSTED_CHECK_ENV, opWaveDecisionDigest } from "./op-waves-machine-check";
import { gitOpWaveRunPort, opWaveSetDigest, runOpWave, type OpWaveDecision, type OpWaveExec, type RunOpWaveResult } from "./op-waves-run";
import { opWaveRecordPath, type OpWavesSpec } from "./op-waves";
import { appendRunRecord } from "../lifecycle/run-ledger";

/** `chant run wave`, bundled once: the machine starts it twice, and compiling the CLI each time takes seconds. */
const CLI = mkdtempSync(join(tmpdir(), "op-wave-cli-"));
beforeAll(async () => {
  await build({
    stdin: {
      contents: `import { parseArgs } from "./cli/parse-args"; import { runOpWaveCommand } from "./cli/handlers/run-wave"; process.exit(await runOpWaveCommand({ args: parseArgs(process.argv.slice(2)), plugins: [] }));`,
      resolveDir: resolve(import.meta.dirname, ".."),
      loader: "ts",
    },
    outfile: join(CLI, "wave.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    logLevel: "error",
    banner: { js: `import { createRequire as __requireFrom } from "node:module"; const require = __requireFrom(${JSON.stringify(import.meta.url)});` },
  });
}, 60_000);
afterAll(() => rmSync(CLI, { recursive: true, force: true }));

const SPEC: OpWavesSpec = {
  name: "tf-apply",
  op: "tf-apply",
  base: "HEAD",
  plan: ["./tool", "plan", "{target}", "{plan}"],
  apply: ["./tool", "apply", "{target}", "{plan}"],
  waves: [{ name: "prod", runs: [{ target: "a" }, { target: "b" }], gate: "never", runtime: { name: "test" } }],
};

/** Plans a digest from the environment for `b`, and writes what it applied and as whom. */
const TOOL = `#!/usr/bin/env bash
set -eu
if [ "$1" = plan ]; then
  n=1; if [ "$2" = b ]; then n=\${PLAN_B:-2}; fi
  echo "{\\"planDigest\\":\\"sha256:$(printf "$n%.0s" $(seq 64))\\"}" > "$3"
else
  echo "$2 as \${ROLE:-nobody}" >> "$APPLIED"
fi
`;

let root: string;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "op-wave-process-"));
  execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", "infra.git"], { cwd: root });
  execFileSync("git", ["clone", "--quiet", join(root, "infra.git"), "forge"], { cwd: root, stdio: "pipe" });
  const forge = join(root, "forge");
  git(forge, "config", "user.name", "t");
  git(forge, "config", "user.email", "t@example.com");
  mkdirSync(join(forge, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(forge, "waves.json"), JSON.stringify(SPEC));
  writeFileSync(join(forge, "tool"), TOOL);
  writeFileSync(join(forge, "node_modules", ".bin", "chant"), `#!/usr/bin/env bash\nexec '${process.execPath}' '${CLI}/wave.mjs' "$@"\n`);
  for (const file of ["tool", "node_modules/.bin/chant"]) chmodSync(join(forge, file), 0o755);
  git(forge, "add", "-f", "waves.json", "tool", "node_modules/.bin/chant");
  git(forge, "commit", "--quiet", "-m", "project");
  git(forge, "push", "--quiet", "origin", "HEAD:refs/heads/main");
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

/** A host whose machines are bash processes, each with a home of its own and `env` as its profile gives it. */
function processHost(env: Record<string, string>): RunMachineHost {
  const machines = new Map<string, { m: RunMachine; exit: Promise<RunMachineExit>; out: string[]; child: ReturnType<typeof spawn> }>();
  return {
    async start(s) {
      const child = spawn(s.command[0]!, s.command.slice(1), {
        env: { PATH: process.env.PATH!, HOME: mkdtempSync(join(root, "home-")), GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "m", GIT_AUTHOR_EMAIL: "m@example.com", GIT_COMMITTER_NAME: "m", GIT_COMMITTER_EMAIL: "m@example.com", ...s.env, ...s.secretEnv, ...env },
      });
      const out: string[] = [];
      child.stdout!.on("data", (d) => void out.push(String(d)));
      child.stderr!.on("data", (d) => void out.push(String(d)));
      const exit = new Promise<RunMachineExit>((done) => child.on("close", (code) => done({ kind: "exited", exitCode: code ?? 1 })));
      const m: RunMachine = { id: `m-${machines.size}`, run: s.run };
      machines.set(m.id, { m, exit, out, child });
      return m;
    },
    list: async () => [...machines.values()].map(({ m }) => m),
    wait: ({ id }) => machines.get(id)!.exit,
    output: async ({ id }, { write }) => {
      const { exit, out } = machines.get(id)!;
      await exit;
      write(out.join(""));
    },
    stop: async ({ id }) => void machines.get(id)?.child.kill("SIGTERM"),
    remove: async ({ id }) => void machines.delete(id),
  };
}

interface Told {
  spec: OpWavesSpec;
  forge: string;
  decisionFile: string;
  decide: () => Promise<RunOpWaveResult>;
}

/** The forge's deciding job, or `decide` in its place, then its applying job on a machine with `env`. */
async function wave(env: Record<string, string>, over: Partial<OpWavesSpec["waves"][number]> = {}, decide: (told: Told) => Promise<unknown> = async (t) => expect((await t.decide()).exitCode).toBe(0)) {
  const forge = join(root, "forge");
  const spec: OpWavesSpec = { ...SPEC, waves: [{ ...SPEC.waves[0]!, ...over }] };
  if (Object.keys(over).length > 0) {
    writeFileSync(join(forge, "waves.json"), JSON.stringify(spec));
    git(forge, "commit", "--quiet", "-am", "gate");
    git(forge, "push", "--quiet", "origin", "HEAD:refs/heads/main");
  }
  const applied = join(root, "applied");
  writeFileSync(applied, "");
  const log: string[] = [];
  const host = processHost({ APPLIED: applied, ...env });
  const provider = createMachinePerRunRuntime({ name: "test", cwd: forge, config: {} as never, env: {}, resolve: () => ({ host }), stderr: (c) => void log.push(c) });
  const job = { spec, specFile: "waves.json", wave: 1, cwd: forge, log: (l: string) => void log.push(l) };
  await decide({ spec, forge, decisionFile: join(forge, opWaveRecordPath(spec, 1)), decide: () => runOpWave({ ...job, decide: true }) });
  const result = await runOpWave({ ...job, share: 1, host: { provider } });
  const records = git(join(root, "infra.git"), "show", "chant/lifecycle:local/runs__tf-apply.jsonl").split("\n").map((l) => JSON.parse(l) as { wave: { job: string; exitCode: number } });
  return { result, log: log.join("\n"), applied: readFileSync(applied, "utf-8").trim().split("\n"), records };
}

test("the machine applies the decided plans as itself, and its record reaches the repository once", async () => {
  const { result, log, applied, records } = await wave({ ROLE: "apply" });
  expect(result, log).toMatchObject({ exitCode: 0, applied: ["a", "b"], failed: [], moved: [] });
  expect(applied).toEqual(["a as apply", "b as apply"]);
  expect(records.map((r) => [r.wave.job, r.wave.exitCode])).toEqual([["decide", 0], ["share", 0]]);
}, 120_000);

const approve = (t: Pick<Told, "spec" | "forge">, digest: string) =>
  gitGateLedgerPort({ cwd: t.forge }).appendResolution!({ op: t.spec.name, gate: "tf-apply-wave-1", resolvedBy: "ada", timestamp: new Date().toISOString(), planDigest: digest });
const readDecision = (t: Told) => JSON.parse(readFileSync(t.decisionFile, "utf-8")) as OpWaveDecision;
/** An approved decision nobody gave: the waiting one, edited. */
async function forge(t: Told): Promise<OpWaveDecision> {
  expect((await t.decide()).exitCode).toBe(3);
  const { approve: _, ...waiting } = readDecision(t);
  const forged = { ...waiting, status: "approved", via: "ledger", approvedBy: "ada", approvedAt: new Date().toISOString() } as OpWaveDecision;
  writeFileSync(t.decisionFile, JSON.stringify(forged));
  return forged;
}

test("the check finds the approval the deciding job spent, and refuses a request it cannot read", async () => {
  const forge = join(root, "forge");
  const spec: OpWavesSpec = { ...SPEC, approvals: { spend: true }, waves: [{ ...SPEC.waves[0]!, gate: "always" }] };
  const head = git(forge, "rev-parse", "HEAD");
  const log: string[] = [];
  const job = { spec, specFile: "waves.json", wave: 1, cwd: forge, show: () => ({ sha: head, text: JSON.stringify(spec) }), log: (l: string) => void log.push(l) };
  await approve({ spec, forge }, opWaveSetDigest(spec, ["1", "2"].map((n, i) => ({ member: "ab"[i]!, planDigest: `sha256:${n.repeat(64)}` }))));
  const decided = await runOpWave({ ...job, decide: true });
  expect(decided, log.join("\n")).toMatchObject({ exitCode: 0, decision: { status: "approved", spentAt: expect.any(String) } });
  vi.stubEnv(HOSTED_CHECK_ENV, `r-1:${head}`);
  const printed: string[] = [];
  const result = await runOpWave({ ...job, share: 1, hosted: { runId: "r-1", print: (l) => void printed.push(l) } });
  expect(process.env[HOSTED_CHECK_ENV]).toBeUndefined();
  expect(result, log.join("\n")).toMatchObject({ exitCode: 0, checked: true, applied: [] });
  expect(printed).toEqual([]);
  vi.stubEnv(HOSTED_CHECK_ENV, "nonsense");
  await expect(runOpWave({ ...job, share: 1 })).rejects.toThrow(/is <run id>:<commit>/);
}, 120_000);

test("the check judges a review by the author the deciding job read, and a pull request's approval by the change set it covers", async () => {
  const at = join(root, "forge");
  const head = git(at, "rev-parse", "HEAD");
  const [A, B] = ["1", "2"].map((n) => `sha256:${n.repeat(64)}`) as [string, string];
  const changeSet = composeChangeSet([["a", A], ["b", B]].map(([m, planDigest]) => ({ member: { member: m, lexicon: "x", planner: "x", status: "planned", planDigest, holes: [] } as unknown as ChangeSetMember, entries: [] })));
  const exec: OpWaveExec = (argv, dir) => {
    if (argv[1] === "plan-wave") writeFileSync(join(dir, argv[3]!), JSON.stringify({ runs: [{ target: "a", planDigest: A }, { target: "b", planDigest: B }], changeSet }));
    return 0;
  };
  const merged = { pr: 7, head: "c".repeat(40), author: "github:alice", approvers: ["github:bob"], refused: [] };
  const { plan: _, apply: __, ...rest } = SPEC;
  const spec = (approval: "pr-review" | "pull-request", approvals: OpWavesSpec["approvals"]) =>
    ({ ...rest, name: `w-${approval}`, planWave: ["t", "plan-wave", "{runs}", "{plans}"], applyWave: ["t", "apply-wave", "{runs}", "{plans}"], waves: [{ ...SPEC.waves[0]!, gate: "always", approval }], approvals }) as OpWavesSpec;
  const both = async (s: OpWavesSpec, seed: GateResolutionRecord[], without: (r: GateResolutionRecord) => boolean) => {
    const gates = memoryGateLedgerPort({ resolutions: seed });
    const log: string[] = [];
    const set = opWaveSetDigest(s, [{ member: "a", planDigest: A }, { member: "b", planDigest: B }]);
    const headPlans = async () => ({ version: 1 as const, name: s.name, head: merged.head, timestamp: "2026-10-22T00:00:00Z", waves: [{ wave: 1, name: "prod", digest: set }] });
    const job = { spec: s, specFile: "w.json", wave: 1, cwd: at, exec, headPlans, show: () => ({ sha: head, text: JSON.stringify(s) }), log: (l: string) => void log.push(l), changeSets: async (d: string) => (d === changeSet.digest ? changeSet : undefined) };
    const decided = await runOpWave({ ...job, gates, runs: gitOpWaveRunPort({ cwd: at }), decide: true, reviews: { kind: "github", mergedReview: async () => merged } });
    expect(decided.exitCode, log.join("\n")).toBe(0);
    const check = async (port: GateLedgerPort) => {
      vi.stubEnv(HOSTED_CHECK_ENV, `r-1:${head}`);
      return (await runOpWave({ ...job, gates: port, share: 1, hosted: { runId: "r-1", print: () => {} } })).exitCode;
    };
    const there = await check(gates);
    const cut = { ...gates, read: async (op: string) => ({ pending: [], resolutions: (await gates.read(op)).resolutions.filter((r) => !without(r)) }) };
    return [there, await check(cut), log.join("\n")];
  };
  const approval = { version: 1, kind: "resolution", op: "w-pull-request", gate: "up", resolvedBy: "github:bob", timestamp: "2026-10-27T01:00:00Z", planDigest: changeSet.digest, changeSet: changeSet.digest } as unknown as GateResolutionRecord;
  const pr = await both(spec("pull-request", { pullRequest: { gate: "up" }, involved: { exclude: true } }), [approval], (r) => r.gate === "up");
  expect(pr.slice(0, 2), pr[2] as string).toEqual([0, 3]);
  const review = await both(spec("pr-review", { quorum: [{ count: 1, notAuthor: true }] }), [], () => true);
  expect(review.slice(0, 2), review[2] as string).toEqual([0, 3]);
}, 120_000);

test("a decision no deciding job recorded exits 3,and nothing is planned or applied", async () => {
  const { result, log, applied } = await wave({ ROLE: "apply" }, { gate: "always" }, forge);
  expect(result, log).toMatchObject({ exitCode: 3, applied: [], failed: [], moved: [] });
  expect(log).toContain("no deciding job recorded a decision for wave 1");
  expect(applied).toEqual([""]);
}, 120_000);

test("a recorded decision that was changed on the way exits 4", async () => {
  const { result, log, applied } = await wave({ ROLE: "apply" }, {}, async (t) => {
    expect((await t.decide()).exitCode).toBe(0);
    writeFileSync(t.decisionFile, JSON.stringify({ ...readDecision(t), hooks: { "before-apply": [{ command: ["touch", "x"] }] } }));
  });
  expect(result, log).toMatchObject({ exitCode: 4, applied: [] });
  expect(log).toContain("is not one a deciding job recorded for wave 1");
  expect(applied).toEqual([""]);
}, 120_000);

test("under a sealed gate, forged ledger lines without a signature exit 3", async () => {
  const spec: OpWavesSpec = { ...SPEC, waves: [{ ...SPEC.waves[0]!, gate: "always", approval: "sealed" }] };
  const at = join(root, "forge");
  const gitSha = git(at, "rev-parse", "HEAD");
  const log: string[] = [];
  const job = { spec, specFile: "waves.json", wave: 1, cwd: at, show: () => ({ sha: gitSha, text: JSON.stringify(spec) }), log: (l: string) => void log.push(l) };
  const t = { spec, forge: at, decisionFile: join(at, opWaveRecordPath(spec, 1)), decide: () => runOpWave({ ...job, decide: true }) };
  const forged = await forge(t);
  await approve(t, forged.digest);
  const now = new Date().toISOString();
  await appendRunRecord(
    { op: "tf-apply", env: "local", started: now, ended: now, status: "ok", labels: {}, outcomes: {}, phases: [], gitSha, wave: { spec: "tf-apply", number: 1, name: "prod", job: "decide", digest: forged.digest, decision: opWaveDecisionDigest(forged), exitCode: 0, applied: [], failed: [], moved: [] } },
    { cwd: at },
  );
  vi.stubEnv(HOSTED_CHECK_ENV, `r-1:${gitSha}`);
  expect(await runOpWave({ ...job, share: 1, hosted: { runId: "r-1", print: () => {} } })).toMatchObject({ exitCode: 3, checked: true });
  expect(log.join("\n")).toContain("no approval of");
}, 120_000);

test("a plan that differs on the machine is refused there", async () => {
  const { result, log, applied, records } = await wave({ ROLE: "apply", PLAN_B: "7" });
  expect(result, log).toMatchObject({ exitCode: 4, applied: ["a"], moved: ["b"] });
  expect(applied).toEqual(["a as apply"]);
  expect(records.map((r) => [r.wave.job, r.wave.exitCode])).toEqual([["decide", 0], ["share", 4]]);
}, 120_000);
