/**
 * An apply before merge in five jobs, run in turn in one directory: `check`,
 * `plan`, `gate`, `apply` and `record`, with and without a runtime. The forge
 * is a fake GitHub, and git, the derivation and the gate ledger are fakes, as
 * in pr-before-merge.test.ts. The runtime is the in-memory machine host; its
 * machine gets the files the entrypoint writes, the environment the spec
 * names and the command line it was given.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { DeployContext } from "../../components/capability";
import type { DriverComponent } from "../../components/driver";
import { prApplyPhaseDir } from "../../components/pr-pipeline";
import type { ChantConfig } from "../../config";
import { CHANT_EXIT } from "../../exit-codes";
import { fakeRunMachineHost, memoryRunLedger } from "../../op/host/fake";
import { createMachinePerRunRuntime } from "../../op/host/machine-runtime";
import { HOSTED_CHECK_ANSWER_ENV, HOSTED_CHECK_ENV, HOSTED_RUN_ID_ENV } from "../../op/host/scripts";
import { parseArgs } from "../parse-args";
import type { ParsedArgs } from "../registry";

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const TARGET = "c".repeat(40);

vi.mock("../../workspace/security", async (original) => ({ ...(await original<typeof import("../../workspace/security")>()), securityGroupsAt: () => new Set() }));
vi.mock("../../components/pr-hooks", async (original) => ({ ...(await original<typeof import("../../components/pr-hooks")>()), prLoopHooksAt: (_cwd: string, base: string) => ({ hooks: {}, base }) }));
vi.mock("../../workspace/ci-locks", () => ({ ciLocksAt: () => null }));
vi.mock("../../workspace/ci-workflow-at", () => ({ ciWorkflowAt: () => "apply-before-merge" }));
vi.mock("../../ref-gate-rules", async (original) => ({
  ...(await original<typeof import("../../ref-gate-rules")>()),
  refGateRulesAt: (_repo: string, opts: { ref: string }) => ({ ref: opts.ref, base: BASE, matched: false, status: null, checks: [], problems: [] }),
}));
vi.mock("../../components/pr-policy", async (original) => ({ ...(await original<typeof import("../../components/pr-policy")>()), prLoopPolicyAt: (_cwd: string, base: string) => ({ base }), runPrPolicy: () => undefined }));
/** Whether the code that runs now is in the target branch's checkout, as a machine's check is. */
let atTarget = false;
/** The commit the pull request's ref names when a machine fetches it. */
let pulled = HEAD;
vi.mock("../../components/changed-files", () => ({
  resolveCommit: async (_cwd: string, ref: string) =>
    ref === "main" ? TARGET : /^[0-9a-f]{40}$/.test(ref) ? ref : ref === "refs/remotes/chant/before-merge-head" ? pulled : atTarget ? TARGET : HEAD,
  resolveMergeBase: async (_cwd: string, a: string, b: string) => (a === b ? a : BASE),
}));
vi.mock("../../config", async () => ({ ...(await vi.importActual<typeof import("../../config")>("../../config")), loadChantConfig: async () => ({ config: {} }) }));
vi.mock("./fan-out", () => ({ resolveChangedUnits: async () => ({ units: { changed: ["net"], indeterminate: [] } }) }));
vi.mock("../../lifecycle/gate-change-set", () => ({ storeGateChangeSet: async () => ({ written: false }), readGraphIds: async () => ({ ids: [] }), setGraphIdReader: () => {}, gateGraphReader: () => async () => ({ ids: [] }) }));
vi.mock("../../lifecycle/git", async () => ({
  ...(await vi.importActual<typeof import("../../lifecycle/git")>("../../lifecycle/git")),
  pushLifecycleReport: async () => { throw new Error("this test must not push chant/lifecycle"); },
  pushLifecycleRebasing: async () => (writes.push("push chant/lifecycle"), { pushed: true }),
}));
/** What the record job writes to the release ledger. */
let released: Array<{ components: string[]; sha: unknown }> = [];
vi.mock("./run", () => ({
  GATED_EXIT_CODE: 3,
  autoReleaseRun: (id: string) => ({ runId: id, runOrigin: { forge: "local" } }),
  recordAutoReleasesForRun: async (...args: unknown[]) => {
    const results = args.find((a) => Array.isArray(a) && a.some((r) => (r as { component?: string })?.component)) as Array<{ component: string }> | undefined;
    released.push({ components: (results ?? []).map((r) => r.component), sha: args[8] });
    return [];
  },
}));

let gateLedger: ReturnType<typeof import("../../op/gate").memoryGateLedgerPort>;
vi.mock("../../op/gate", async () => ({ ...(await vi.importActual<typeof import("../../op/gate")>("../../op/gate")), gitGateLedgerPort: () => gateLedger, gateIsSealed: async () => false }));

/** What each root plans; a test moves one by changing it. */
const content: Record<string, string> = {};
/** Each apply that ran, and where. */
let applied: Array<{ root: string; dir: string }> = [];
/** The forge tokens each plan and apply saw. */
let tokens: Array<string | undefined> = [];
const root = (name: string, dependsOn: string[] = []): DriverComponent => ({ name, dependsOn, deploy: [{ phase: "Apply", steps: [{ kind: "fake-root", root: name }] }] });
const ESTATE: DriverComponent[] = [root("net"), root("app", ["net"])];
vi.mock("../../components/fan-out-support", async () => {
  const { CapabilityRegistry } = await import("../../components/capability");
  const { planFanOut } = await import("../../components/fan-out");
  const { computePlanDigest } = await import("../../lifecycle/plan-digest");
  const registry = new CapabilityRegistry();
  registry.register({
    kind: "fake-root",
    async plan(_ctx: DeployContext, input: { root: string }) {
      tokens.push(process.env.GITHUB_TOKEN);
      const planDigest = computePlanDigest("fake-root", { root: input.root, content: content[input.root] ?? "" });
      return { member: input.root, planDigest, artifact: { planDigest }, changeSet: { member: { member: input.root, lexicon: "terraform", planner: "tofu", status: "planned", planDigest, holes: [] }, entries: [] } };
    },
    async outputs() { return {}; },
    async run(_ctx: DeployContext, input: { root: string }) {
      tokens.push(process.env.GITHUB_TOKEN);
      applied.push({ root: input.root, dir: process.cwd() });
      return { outputs: {} };
    },
  } as never);
  return {
    fanOutRegistry: async () => registry,
    deriveFanOut: async () => ({ success: true, components: ESTATE, plan: planFanOut({ components: ESTATE, changed: ["net"] }), signal: { changed: ["net"], indeterminate: [], unclaimed: [] } }),
  };
});

const { memoryGateLedgerPort } = await import("../../op/gate");
const { runPrApplyPhase } = await import("./pr-apply-phases");

const home = process.cwd();
let dir: string;
let said: string[];
/** Every request the forge got that writes. */
let writes: string[];

/** Pull request 12 on a fake GitHub, which a job without a token cannot reach. */
function serveGithub(over: { reviews?: unknown[] } = {}): void {
  const ok = (value: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(value) });
  vi.stubGlobal("fetch", async (url: string, init: { method: string }) => {
    if (!process.env.GITHUB_TOKEN) throw new Error(`a job with no forge token asked ${url}`);
    const { pathname } = new URL(url);
    if (init.method !== "GET") return writes.push(`${init.method} ${pathname}`), ok({ id: 1, merged: true, sha: HEAD });
    const pull = "/repos/acme/infra/pulls/12";
    if (pathname === pull) return ok({ number: 12, state: "open", user: { login: "carol" }, head: { ref: "f", sha: HEAD }, base: { ref: "main" }, mergeable: true, mergeable_state: "clean" });
    if (pathname === `${pull}/reviews`) return ok(over.reviews ?? [{ user: { login: "bob" }, state: "APPROVED", commit_id: HEAD }]);
    if (pathname === "/repos/acme/infra/collaborators/bob/permission") return ok({ permission: "write" });
    if (pathname === `${pull}/commits`) return ok([{ author: { login: "carol" }, committer: { login: "carol" } }]);
    if (pathname === `/repos/acme/infra/compare/main...${HEAD}`) return ok({ behind_by: 0 });
    if (pathname === `/repos/acme/infra/commits/${HEAD}/status`) return ok({ statuses: [{ context: "chant/plan", state: "success" }] });
    if (pathname === `/repos/acme/infra/commits/${HEAD}/check-runs`) return ok({ check_runs: [] });
    return ok([]);
  });
}

const FORGE_JOBS = new Set(["check", "gate", "record"]);

/** Run one job: only the jobs at the target branch's commit hold the forge token. */
async function job(phase: string, more: Partial<ParsedArgs> = {}, seams: Parameters<typeof runPrApplyPhase>[2] = {}): Promise<number> {
  vi.stubEnv("GITHUB_TOKEN", FORGE_JOBS.has(phase) ? "t0k" : undefined);
  const forge = FORGE_JOBS.has(phase) || more.on ? { forge: "github" } : {};
  const args = { command: "components", path: "pr-apply", format: "", fix: false, watch: false, verbose: false, help: false, live: false, base: "main", env: "prod", output: dir, pr: 12, beforeMerge: true, phase, ...forge, ...(FORGE_JOBS.has(phase) ? { head: HEAD } : {}), ...more } as ParsedArgs;
  return runPrApplyPhase({ args, plugins: [] } as never, {} as never, seams);
}

const hand = <T>(phase: "check" | "plan" | "gate" | "apply", file: string): T => JSON.parse(readFileSync(join(prApplyPhaseDir(phase), file), "utf-8")) as T;
const report = () => JSON.parse(readFileSync(join(dir, "pr-apply.json"), "utf-8")) as Record<string, unknown>;

/** The check and the plan, then an approval of that plan. */
async function planned(approve = true): Promise<void> {
  expect(await job("check")).toBe(0);
  expect(await job("plan")).toBe(0);
  if (!approve) return;
  const { set } = hand<{ set: { doc: { digest: string } } }>("plan", "planned.json");
  gateLedger = memoryGateLedgerPort({ resolutions: [{ version: 1, kind: "resolution", op: "pr-12", gate: "pr-apply", resolvedBy: "github:bob", timestamp: new Date().toISOString(), planDigest: set.doc.digest }] });
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "pr-apply-phases-")));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  process.chdir(dir);
  for (const k of Object.keys(content)) delete content[k];
  atTarget = false;
  pulled = HEAD;
  applied = [];
  tokens = [];
  released = [];
  said = [];
  writes = [];
  gateLedger = memoryGateLedgerPort();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("GITHUB_REPOSITORY", "acme/infra");
  vi.stubEnv("GITHUB_API_URL", "https://api.github.test");
  vi.stubEnv("GITHUB_SERVER_URL", "https://github.com");
  vi.stubEnv("GITHUB_BASE_REF", "main");
  vi.spyOn(console, "error").mockImplementation((...m: unknown[]) => void said.push(m.map(String).join(" ")));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  serveGithub();
});

afterAll(() => {
  process.chdir(home);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("in the forge's own jobs", () => {
  test("the approved digest applies with no forge token, and the record job writes what it did", async () => {
    await planned();
    expect(writes).toEqual([]);
    expect(await job("gate")).toBe(0);
    expect(readFileSync(join(prApplyPhaseDir("gate"), "vars.env"), "utf-8")).toBe("CHANT_APPLY_APPROVED=true\n");
    expect(hand("gate", "decision.json")).toMatchObject({ pr: 12, env: "prod", head: HEAD, target: TARGET, approval: { status: "approved", approvedBy: ["github:bob"] } });
    writes = [];
    expect(await job("apply")).toBe(0);
    expect(applied.map((a) => a.root)).toEqual(["net", "app"]);
    expect(writes).toEqual([]);
    expect(released).toEqual([]);
    expect(await job("record")).toBe(0);
    expect(report()).toMatchObject({ stage: "apply", pr: 12, status: "applied", head: HEAD });
    expect(released).toEqual([{ components: ["net", "app"], sha: HEAD }]);
    expect(writes).toContain(`POST /repos/acme/infra/statuses/${HEAD}`);
    // Every plan and apply ran without the token.
    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.every((t) => t === undefined)).toBe(true);
  });

  test("a plan that moved after the decision applies nothing and exits 4, and the record job says so", async () => {
    await planned();
    expect(await job("gate")).toBe(0);
    content.app = "moved";
    expect(await job("apply")).toBe(CHANT_EXIT.moved);
    expect(applied).toEqual([]);
    expect(await job("record")).toBe(CHANT_EXIT.moved);
    expect(report()).toMatchObject({ status: "refused", refusal: "plan-changed" });
    expect(released).toEqual([]);
  });

  test("an unapproved plan exits 3 at the gate, and neither job after it does anything", async () => {
    await planned(false);
    expect(await job("gate")).toBe(CHANT_EXIT.waiting);
    expect(report()).toMatchObject({ status: "refused", refusal: "not-approved" });
    expect(existsSync(join(prApplyPhaseDir("gate"), "vars.env"))).toBe(false);
    expect(await job("apply")).toBe(CHANT_EXIT.waiting);
    expect(await job("record")).toBe(CHANT_EXIT.waiting);
    expect(applied).toEqual([]);
    expect(released).toEqual([]);
  });

  test("the gate asks the required checks again, after the plan", async () => {
    await planned();
    serveGithub({ reviews: [] });
    expect(await job("gate")).toBe(CHANT_EXIT.waiting);
    expect(report()).toMatchObject({ status: "refused", refusal: "requires-unmet" });
    expect(await job("apply")).toBe(CHANT_EXIT.waiting);
    expect(applied).toEqual([]);
  });

  test("the gate refuses a hand-over whose change set was edited, and one of another commit", async () => {
    await planned();
    const path = join(prApplyPhaseDir("plan"), "planned.json");
    const whole = readFileSync(path, "utf-8");
    const edited = JSON.parse(whole) as { set: { doc: { members: Array<{ planDigest: string }> } } };
    edited.set.doc.members[0]!.planDigest = `sha256:${"0".repeat(64)}`;
    writeFileSync(path, JSON.stringify(edited));
    expect(await job("gate")).toBe(1);
    expect(report().message).toContain("is not the one its digest");
    writeFileSync(path, JSON.stringify({ ...JSON.parse(whole), head: "d".repeat(40) }));
    expect(await job("gate")).toBe(1);
    expect(await job("apply")).toBe(CHANT_EXIT.waiting);
  });

  test("the record job refuses an outcome that names a component the plan does not", async () => {
    await planned();
    expect(await job("gate")).toBe(0);
    expect(await job("apply")).toBe(0);
    const path = join(prApplyPhaseDir("apply"), "outcome.json");
    const outcome = JSON.parse(readFileSync(path, "utf-8")) as { end: { results: Array<{ component: string }> } };
    outcome.end.results[0]!.component = "billing";
    writeFileSync(path, JSON.stringify(outcome));
    expect(await job("record")).toBe(1);
    expect(report().message).toContain("it names billing");
    expect(released).toEqual([]);
  });

  test("with --merge auto the record job merges, with the merge token", async () => {
    await planned();
    expect(await job("gate")).toBe(0);
    expect(await job("apply")).toBe(0);
    vi.stubEnv("MERGE_TOKEN", "m3rge");
    writes = [];
    expect(await job("record", { merge: "auto", mergeTokenEnv: "MERGE_TOKEN" })).toBe(0);
    // The records are pushed before the merge.
    expect(writes.slice(-2)).toEqual(["push chant/lifecycle", "PUT /repos/acme/infra/pulls/12/merge"]);
  });
});

describe("on a runtime", () => {
  /** The runtime, and what each machine was started with. */
  function runtime() {
    const profiles: Array<string | undefined> = [];
    const host = fakeRunMachineHost({
      onStart: async (m) => {
        const script = m.spec.command[2]!;
        const line = /exec (chant components .*) \) & child=\$!/.exec(script)![1]!;
        const words = line.split(" ").slice(1).map((w) => w.replace(/^'(.*)'$/, "$1"));
        /** Run the line in a checkout of its own that has the files and the ledger the entrypoint gives it. */
        const run = async (name: string, value: string): Promise<number> => {
          const machine = realpathSync(mkdtempSync(join(tmpdir(), "pr-apply-machine-")));
          execFileSync("git", ["init", "-q"], { cwd: machine });
          execFileSync("bash", ["-c", script.split("\n").filter((l) => l.includes("gunzipSync")).join("\n")], { cwd: machine });
          if (existsSync(join(dir, ".git/refs/heads/chant/lifecycle"))) execFileSync("git", ["fetch", "-q", dir, "chant/lifecycle:chant/lifecycle"], { cwd: machine });
          const print = process.stdout.write;
          process.stdout.write = ((text: string) => (m.print(text), true)) as typeof process.stdout.write;
          process.env[name] = value;
          atTarget = name === HOSTED_CHECK_ENV;
          process.chdir(machine);
          try {
            return await runPrApplyPhase({ args: parseArgs(words), plugins: [] } as never, {} as never);
          } finally {
            process.chdir(dir);
            atTarget = false;
            process.stdout.write = print;
            delete process.env[name];
          }
        };
        const id = m.spec.env[HOSTED_RUN_ID_ENV]!;
        const checks = script.includes(`${HOSTED_CHECK_ENV}="$${HOSTED_RUN_ID_ENV}:${HEAD}"`);
        const answer = join(mkdtempSync(join(tmpdir(), "pr-apply-answer-")), "answer");
        process.env[HOSTED_CHECK_ANSWER_ENV] = answer;
        const checked = checks ? await run(HOSTED_CHECK_ENV, `${id}:${HEAD}`) : 0;
        delete process.env[HOSTED_CHECK_ANSWER_ENV];
        // The entrypoint lets the apply through on chant's answer alone.
        expect(existsSync(answer) ? readFileSync(answer, "utf-8") : undefined).toBe(checks && checked === 0 ? `${id}:${HEAD}\n` : undefined);
        m.end({ kind: "exited", exitCode: checked === 0 ? await run(HOSTED_RUN_ID_ENV, id) : checked });
      },
    });
    const ledger = memoryRunLedger();
    const provider = createMachinePerRunRuntime({
      name: "fly",
      config: {} as ChantConfig,
      env: { GITHUB_TOKEN: "t0k", CHANT_GIT_TOKEN: "writes", CHANT_GIT_READ_TOKEN: "reads" },
      git: async (args) => (args.join(" ") === "remote get-url origin" ? "https://github.com/acme/infra.git" : args[0] === "rev-parse" && args[1] === "HEAD" ? TARGET : ""),
      ledger,
      stderr: () => {},
      outputDrainMs: 50,
      resolve: () => ({ host, env: { REGION: "ams" }, secretEnv: { GITHUB_TOKEN: "writes" } }),
    });
    const seams = { host: async (_on: string, profile: string | undefined, signal: AbortSignal) => (profiles.push(profile), { provider, ...(profile ? { profile } : {}), signal }) };
    return { host, ledger, profiles, apply: () => job("apply", { on: "fly", profile: "prod" }, seams) };
  }

  test("the approved digest applies on a machine at the head, with no token that writes", async () => {
    const rt = runtime();
    await planned();
    expect(await job("gate")).toBe(0);
    writes = [];
    tokens = [];
    expect(await rt.apply()).toBe(0);
    expect(applied.map((a) => a.root)).toEqual(["net", "app"]);
    expect(applied.every((a) => a.dir !== dir)).toBe(true);
    expect(writes).toEqual([]);
    expect(rt.profiles).toEqual(["prod"]);
    const { spec } = rt.host.started[0]!;
    expect(spec.change).toBe(true);
    expect(Object.keys(spec.env).sort()).toEqual([HOSTED_RUN_ID_ENV, "REGION"].sort());
    expect(spec.secretEnv).toEqual({ CHANT_GIT_READ_TOKEN: "reads" });
    expect(JSON.stringify(spec)).not.toMatch(/t0k|"writes"/);
    expect(spec.command[2]).toContain(HEAD);
    expect(spec.command[2]).toContain("refs/pull/12/head");
    // The machine writes no ledger: the record job does.
    expect(rt.ledger.records).toEqual([]);
    expect(await job("record")).toBe(0);
    expect(report()).toMatchObject({ status: "applied", head: HEAD });
    expect(released).toEqual([{ components: ["net", "app"], sha: HEAD }]);
  });

  test("a plan that moved after the decision is refused on the machine with exit 4", async () => {
    const rt = runtime();
    await planned();
    expect(await job("gate")).toBe(0);
    content.net = "moved";
    expect(await rt.apply()).toBe(CHANT_EXIT.moved);
    expect(applied).toEqual([]);
    expect(await job("record")).toBe(CHANT_EXIT.moved);
    expect(report()).toMatchObject({ status: "refused", refusal: "plan-changed" });
  });

  /** Hand the machine another decision than the gate job's, as a holder of the start credential can. */
  const forge = (change: (d: Record<string, unknown>) => void): void => {
    const path = join(prApplyPhaseDir("gate"), "decision.json");
    const d = JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>;
    change(d);
    writeFileSync(path, JSON.stringify(d));
  };

  test("a decision no gate job recorded is refused on the machine with exit 3, before the head is planned", async () => {
    const rt = runtime();
    await planned(false);
    const { set } = hand<{ set: { doc: { digest: string } } }>("plan", "planned.json");
    tokens = [];
    execFileSync("mkdir", ["-p", prApplyPhaseDir("gate")], { cwd: dir });
    writeFileSync(join(prApplyPhaseDir("gate"), "decision.json"), JSON.stringify({
      version: 1, pr: 12, op: "pr-12", gate: "pr-apply", env: "prod", target: TARGET, base: BASE, head: HEAD, digest: set.doc.digest,
      approval: { status: "approved", approvedBy: ["github:bob"] }, rounds: [], rows: [],
    }));
    expect(await rt.apply()).toBe(CHANT_EXIT.waiting);
    expect(rt.host.started).toHaveLength(1);
    expect(applied).toEqual([]);
    expect(tokens).toEqual([]);
    expect(hand<{ stopped: { message: string } }>("apply", "outcome.json").stopped.message).toContain("no gate job recorded a decision");
  });

  test("a decision edited after the gate job recorded it is refused with exit 4", async () => {
    const rt = runtime();
    await planned();
    expect(await job("gate")).toBe(0);
    forge((d) => void (d.rows = ["everything"]));
    expect(await rt.apply()).toBe(CHANT_EXIT.moved);
    expect(applied).toEqual([]);
  });

  test("a recorded decision whose approval does not stand on the ledger is refused with exit 3", async () => {
    const rt = runtime();
    await planned();
    expect(await job("gate")).toBe(0);
    gateLedger = memoryGateLedgerPort();
    expect(await rt.apply()).toBe(CHANT_EXIT.waiting);
    expect(applied).toEqual([]);
    expect(await job("record")).toBe(CHANT_EXIT.waiting);
    expect(report()).toMatchObject({ status: "refused", refusal: "not-approved" });
  });

  test("a head that moved after the decision is refused with exit 4", async () => {
    const rt = runtime();
    await planned();
    expect(await job("gate")).toBe(0);
    pulled = "d".repeat(40);
    expect(await rt.apply()).toBe(CHANT_EXIT.moved);
    expect(applied).toEqual([]);
  });

  test("a machine that ends with exit 4 and no record had no such head to fetch", async () => {
    await planned();
    expect(await job("gate")).toBe(0);
    const host = fakeRunMachineHost({ onStart: (m) => m.end({ kind: "exited", exitCode: 4 }) });
    const provider = createMachinePerRunRuntime({ name: "fly", config: {} as ChantConfig, env: {}, git: async (args) => (args.includes("get-url") ? "https://github.com/acme/infra.git" : ""), ledger: memoryRunLedger(), stderr: () => {}, outputDrainMs: 50, resolve: () => ({ host }) });
    expect(await job("apply", { on: "fly" }, { host: async () => ({ provider }) })).toBe(CHANT_EXIT.moved);
    expect(await job("record")).toBe(CHANT_EXIT.moved);
  });

  test("an unapproved plan starts no machine and exits 3", async () => {
    const rt = runtime();
    await planned(false);
    expect(await job("gate")).toBe(CHANT_EXIT.waiting);
    expect(await rt.apply()).toBe(CHANT_EXIT.waiting);
    expect(rt.host.started).toEqual([]);
  });

  test("a machine that leaves no record fails the apply, and the record job says part of the plan may be applied", async () => {
    await planned();
    expect(await job("gate")).toBe(0);
    const host = fakeRunMachineHost({ onStart: (m) => m.end({ kind: "lost", reason: "host failure" }) });
    const provider = createMachinePerRunRuntime({ name: "fly", config: {} as ChantConfig, env: {}, git: async (args) => (args.includes("get-url") ? "https://github.com/acme/infra.git" : ""), ledger: memoryRunLedger(), stderr: () => {}, outputDrainMs: 50, resolve: () => ({ host }) });
    expect(await job("apply", { on: "fly" }, { host: async () => ({ provider }) })).toBe(1);
    expect(await job("record")).toBe(1);
    expect(report().message).toContain("It may have applied part of the plan");
  });

  test("a project in a directory of its repository starts no machine", async () => {
    const rt = runtime();
    await planned();
    expect(await job("gate")).toBe(0);
    execFileSync("mkdir", ["-p", "svc"], { cwd: dir });
    execFileSync("cp", ["-R", ".chant", "svc/.chant"], { cwd: dir });
    process.chdir(join(dir, "svc"));
    expect(await rt.apply()).toBe(1);
    process.chdir(dir);
    expect(said.join("\n")).toContain("A machine runs the project at the root of its clone");
    expect(rt.host.started).toEqual([]);
  });
});
