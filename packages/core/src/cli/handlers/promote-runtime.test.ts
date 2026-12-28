/**
 * A promoted stage whose waves apply on an op runtime, run for real in a temp
 * repo: `components promote --decide` writes the promotion file, `run wave
 * --promotion` decides and applies each wave, and `components promote
 * --finish` ends it. The runtime is the in-memory machine host; its machine
 * is a clone of the repo, which gets the files the entrypoint writes and runs
 * the command line it was given.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createTestDir } from "@intentius/chant-test-utils";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CapabilityRegistry, type DeployContext } from "../../components/capability";
import type { ChantConfig } from "../../config";
import { CHANT_EXIT } from "../../exit-codes";
import { appendGateResolution, readGateLedger } from "../../lifecycle/gate-ledger";
import { resetGateOrigin } from "../../lifecycle/gate-origin";
import { appendReleaseRecord, readReleaseLedger } from "../../lifecycle/release-ledger";
import { gitStageLogPort } from "../../lifecycle/stage-log";
import { fakeRunMachineHost, memoryRunLedger } from "../../op/host/fake";
import { createMachinePerRunRuntime } from "../../op/host/machine-runtime";
import { HOSTED_RUN_ID_ENV } from "../../op/host/scripts";
import { parseArgs } from "../parse-args";
import type { ParsedArgs } from "../registry";

const V1 = `sha256:${"1".repeat(64)}`;
const cut = { commit: "" };
const applied: Array<{ environment: string; commit: string; dir: string; synth: boolean }> = [];
/** What each environment plans; a test moves one by changing it. */
const plans: Record<string, string> = {};
const planDigestOf = (env: string) => `sha256:${Buffer.from(plans[env] ?? env).toString("hex").padEnd(64, "0").slice(0, 64)}`;
/** Environments whose apply fails. */
const broken = new Set<string>();

vi.mock("../../config", async () => {
  const actual = await vi.importActual<typeof import("../../config")>("../../config");
  return { ...actual, loadChantConfig: async () => ({ config: {} }) };
});
vi.mock("../../components/cli-support", () => ({ isComponentList: () => false, resolveComponentTargets: async () => ({ success: true, targets: [] }) }));
vi.mock("../../components/fan-out-support", () => ({
  fanOutRegistry: async () => {
    const registry = new CapabilityRegistry();
    registry.register({
      kind: "sql-migrate",
      rollbackPolicy: "needs-opt-out",
      async plan(_ctx: DeployContext, input: { environment: string; spec?: string }) {
        const planDigest = planDigestOf(input.environment);
        return { member: input.environment, planDigest, artifact: { kind: "sql-migrate", environment: input.environment, planDigest } };
      },
      async run(_ctx: DeployContext, input: { environment: string }) {
        if (broken.has(input.environment)) throw new Error("the migration failed");
        applied.push({ environment: input.environment, commit: git(process.cwd(), "rev-parse", "HEAD"), dir: process.cwd(), synth: existsSync("synth.txt") });
        return { environment: input.environment, summary: "Applied: 1" };
      },
    } as never);
    return registry;
  },
}));
vi.mock("../../lifecycle/release-store", async () => {
  const actual = await vi.importActual<typeof import("../../lifecycle/release-store")>("../../lifecycle/release-store");
  const release = () => ({ version: 1, releaseDigest: V1, member: null, commit: cut.commit, artifactDigests: [], targets: [{ env: "dev", templates: [], params: [] }] });
  return {
    ...actual,
    resolveRelease: async (ref: string) => (ref === "v1" || ref === V1 ? { release: release(), label: "v1" } : null),
    readRelease: async (digest: string) => (digest === V1 ? release() : null),
    readCuts: async () => ({ cuts: [{ version: 1, releaseDigest: V1, label: "v1", actor: "ci", timestamp: "2026-11-20T10:00:00.000Z", runId: null, runOrigin: null }], malformed: 0 }),
  };
});
vi.mock("../../lifecycle/release-revocation", async () => {
  const actual = await vi.importActual<typeof import("../../lifecycle/release-revocation")>("../../lifecycle/release-revocation");
  return { ...actual, readRevokedCommits: async () => new Map() };
});
vi.mock("../../op/discover", () => ({ discoverOps: async () => ({ errors: [], ops: new Map() }) }));
vi.mock("./run", () => ({ GATED_EXIT_CODE: 3 }));

const { runComponentsPromote } = await import("./promote");
const { runOpWaveCommand } = await import("./run-wave");

function git(dir: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const pipeline = (extra = "") => `import { pipeline } from "@intentius/chant/pipeline";

export default pipeline({
  name: "shop",
  ${extra}
  defaults: { op: "shop", step: { kind: "sql-migrate", environment: "{target}" }, release: { component: "shop" } },
  stages: [
    { name: "dev", waves: [{ name: "dev", runs: [{ target: "dev" }] }], gate: { policy: "never" } },
    { name: "staging", queue: "replace", waves: [{ name: "eu", runs: [{ target: "eu" }], gate: "never", runtime: { name: "fly", profile: "staging" } }, { name: "us", runs: [{ target: "us" }], gate: "never", runtime: { name: "fly", profile: "staging" } }], gate: { policy: "never" } },
    { name: "prod", queue: "replace", waves: [{ name: "prod", runs: [{ target: "prod" }], gate: "always", runtime: { name: "fly", profile: "prod" } }], gate: { policy: "never" } },
  ],
});
`;

describe("a promoted stage on a runtime", () => {
  const cwd = process.cwd();
  let dir: string;
  let said: string[];
  let machines: string[];
  let profiles: Array<string | undefined>;
  let plugins: unknown[];

  beforeAll(async () => {
    dir = await createTestDir("chant-promote-runtime");
    git(dir, "init", "-q", "-b", "main");
    git(dir, "config", "user.email", "t@chant.dev");
    git(dir, "config", "user.name", "T");
    writeFileSync(join(dir, "chant.config.ts"), "export default {};\n");
    writeFileSync(join(dir, ".gitignore"), ".chant/op-waves/\nsynth.txt\n");
    mkdirSync(join(dir, ".chant"), { recursive: true });
    writeFileSync(join(dir, ".chant", "pipeline.ts"), pipeline());
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "init");
    cut.commit = git(dir, "rev-parse", "HEAD");
    process.chdir(dir);
    for (const env of ["dev", "staging"]) {
      await appendReleaseRecord({ component: "shop", env, digest: `sha256:${"d".repeat(64)}`, digestKind: "plan", gitSha: cut.commit, runId: "run-1", timestamp: "2026-11-20T09:00:00.000Z", actor: "ci" }, { cwd: dir });
    }
    // The default branch moves on, so every job has to put its checkout on the release's commit.
    writeFileSync(join(dir, "later.txt"), "merged after the cut\n");
    git(dir, "add", "later.txt");
    git(dir, "commit", "-q", "-m", "later");

    const host = fakeRunMachineHost({
      onStart: async (m) => {
        const machine = mkdtempSync(join(tmpdir(), "chant-promote-machine-"));
        machines.push(m.spec.command[2]!);
        git(machine, "clone", "-q", dir, "repo");
        const clone = join(machine, "repo");
        git(clone, "config", "user.email", "t@chant.dev");
        git(clone, "config", "user.name", "T");
        git(clone, "checkout", "-q", "--detach", /git checkout --quiet --force --detach ([0-9a-f]{40})/.exec(m.spec.command[2]!)![1]!);
        const writes = m.spec.command[2]!.split("\n").filter((l) => l.includes("gunzipSync"));
        execFileSync("bash", ["-c", writes.join("\n")], { cwd: clone });
        const line = /exec (chant run wave .*) \) & child=\$!/.exec(m.spec.command[2]!)![1]!;
        const stdout = process.stdout.write;
        process.stdout.write = ((text: string) => (m.print(text), true)) as typeof process.stdout.write;
        process.env[HOSTED_RUN_ID_ENV] = m.spec.env[HOSTED_RUN_ID_ENV]!;
        process.chdir(clone);
        let exitCode = 1;
        try {
          exitCode = await runOpWaveCommand({ args: parseArgs(line.split(" ").slice(1)), plugins: [] } as never);
        } finally {
          process.chdir(dir);
          process.stdout.write = stdout;
          delete process.env[HOSTED_RUN_ID_ENV];
        }
        m.end({ kind: "exited", exitCode });
      },
    });
    const provider = createMachinePerRunRuntime({
      name: "fly",
      config: {} as ChantConfig,
      env: {},
      git: async (args) => (args.join(" ") === "remote get-url origin" ? "https://github.com/acme/shop.git" : git(dir, ...args)),
      ledger: memoryRunLedger(),
      stderr: () => {},
      outputDrainMs: 50,
      resolve: (profile) => {
        profiles.push((profile as { profile?: string }).profile);
        return { host };
      },
    });
    plugins = [{ name: "fly", opRuntime: provider }];
  }, 60_000);

  beforeEach(() => {
    said = [];
    machines = [];
    profiles = [];
    applied.length = 0;
    broken.clear();
    for (const k of Object.keys(plans)) delete plans[k];
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void said.push(a.map(String).join(" ")));
  });

  afterAll(() => {
    process.chdir(cwd);
    resetGateOrigin();
  });

  const promote = (to: string, more: Partial<ParsedArgs>) =>
    runComponentsPromote({ args: { command: "components", path: "promote", format: "", fix: false, watch: false, verbose: false, help: false, live: false, migrateTo: to, actor: "bob", runId: "r", ...more } as ParsedArgs, plugins } as never);
  const decide = (to: string, more: Partial<ParsedArgs> = {}) => promote(to, { release: "v1", decide: true, checkoutRelease: true, ...more });
  const finish = (to: string) => promote(to, { finish: true });
  const file = (stage: string) => `.chant/op-waves/shop-${stage}/outcomes/promotion.json`;
  const wave = (stage: string, k: number, ...rest: string[]) =>
    runOpWaveCommand({ args: parseArgs(["run", "wave", "--spec", `.chant/op-waves/shop-${stage}.spec.json`, "--wave", String(k), "--promotion", file(stage), ...rest]), plugins } as never);
  const share = (stage: string, k: number) => wave(stage, k, "--on", "fly", "--profile", stage, "--share", "1");
  const finished = async (stage: string) => (await gitStageLogPort().read("shop")).filter((l) => l.stage === stage && l.kind === "finished").map((l) => l.result);

  test("one promote job cannot apply it, and says which commands do", async () => {
    expect(await promote("staging", { release: "v1", checkoutRelease: true })).toBe(1);
    expect(said.join("\n")).toMatch(/wave "eu" applies on the fly runtime.*\n.*--decide/);
    expect(await promote("dev", { release: "v1", decide: true, finish: true })).toBe(1);
    expect(machines).toEqual([]);
  });

  test("nothing decided leaves nothing to finish", async () => {
    expect(await decide("prod", { release: undefined, pendingPromotion: true })).toBe(0);
    expect(existsSync(file("prod"))).toBe(false);
    expect(await finish("prod")).toBe(0);
    expect(said.join("\n")).toContain("no release entered prod in this run");
  });

  test("decided, each wave applied on its machine at the release's commit, and finished", async () => {
    expect(await decide("staging", { afterCheckout: "[[ 1 == 1 ]] && echo made > synth.txt", afterCheckoutShell: "bash" })).toBe(0);
    expect(applied).toEqual([]);
    expect(JSON.parse(readFileSync(file("staging"), "utf-8"))).toMatchObject({ pipeline: "shop", stage: "staging", base: git(dir, "rev-parse", "HEAD"), release: { digest: V1, commit: cut.commit, label: "v1" }, waves: [{ wave: 1, name: "eu" }, { wave: 2, name: "us" }] });
    for (const k of [1, 2]) {
      expect(await wave("staging", k, "--decide")).toBe(0);
      expect(await share("staging", k)).toBe(0);
    }
    expect(applied.map((a) => [a.environment, a.commit, a.synth])).toEqual([["eu", cut.commit, true], ["us", cut.commit, true]]);
    expect(applied.every((a) => a.dir !== process.cwd())).toBe(true);
    expect(new Set(profiles)).toEqual(new Set(["staging"]));
    expect(git(dir, "symbolic-ref", "--short", "HEAD")).toBe("main");
    expect(await finish("staging")).toBe(0);
    expect(await finished("staging")).toEqual(["applied"]);
    // The machine's release records name the promoted release, and reach the repository with its ledger.
    expect((await readReleaseLedger("staging", { cwd: dir })).records.filter((r) => r.releaseDigest === V1)).not.toEqual([]);
  }, 60_000);

  test("a wave nobody approved waits with exit 3 and starts no machine", async () => {
    expect(await decide("prod", { migrateFrom: "staging" })).toBe(0);
    expect(await wave("prod", 1, "--decide")).toBe(3);
    expect(await share("prod", 1)).toBe(3);
    expect(machines).toEqual([]);
    expect(await finish("prod")).toBe(3);
    expect(await finished("prod")).toEqual([]);
  }, 60_000);

  test("once it is approved, the same promote carries on from that wave", async () => {
    const pending = (await readGateLedger("shop-prod", { cwd: dir })).pending[0]!;
    await appendGateResolution({ op: "shop-prod", gate: pending.gate, resolvedBy: "github:alice", timestamp: new Date().toISOString(), planDigest: pending.planDigest!, ...(pending.environment ? { environment: pending.environment } : {}) }, { cwd: dir });
    expect(await decide("prod")).toBe(0);
    expect(await wave("prod", 1, "--decide")).toBe(0);
    expect(await share("prod", 1)).toBe(0);
    expect(applied.map((a) => a.environment)).toEqual(["prod"]);
    expect(await finish("prod")).toBe(0);
    expect(await finished("prod")).toEqual(["applied"]);
  }, 60_000);

  test("a plan that moved after the decision is refused on the machine with exit 4", async () => {
    expect(await decide("staging")).toBe(0);
    expect(await wave("staging", 1, "--decide")).toBe(0);
    plans.eu = "moved";
    expect(await share("staging", 1)).toBe(CHANT_EXIT.moved);
    expect(applied).toEqual([]);
    expect(await finish("staging")).toBe(CHANT_EXIT.moved);
    expect((await finished("staging")).at(-1)).toBe("failed");
  }, 60_000);

  test("a failed apply ends the promotion with exit 1", async () => {
    broken.add("eu");
    expect(await decide("staging")).toBe(0);
    expect(await wave("staging", 1, "--decide")).toBe(0);
    expect(await share("staging", 1)).toBe(1);
    expect(await finish("staging")).toBe(1);
    expect(said.join("\n")).toContain("stopped at wave 1");
  }, 60_000);

  test("a decision made for another promotion file starts no machine", async () => {
    expect(await decide("staging")).toBe(0);
    expect(await wave("staging", 1, "--decide")).toBe(0);
    writeFileSync(file("staging"), readFileSync(file("staging"), "utf-8").replace('"label": "v1"', '"label": "v2"'));
    expect(await share("staging", 1)).toBe(CHANT_EXIT.moved);
    expect(said.join("\n")).toContain("was decided for another promotion");
    expect(machines).toEqual([]);
    expect(await finish("staging")).toBe(1);
  }, 60_000);

  test("under promote.approval promotion the file names each wave's approved digest, and a wave that plans another stops with exit 4", async () => {
    writeFileSync(join(dir, ".chant", "pipeline.ts"), pipeline('promote: { through: "waves", approval: "promotion" },').replace('], gate: { policy: "never" } },\n    { name: "prod"', '], gate: { policy: "always" } },\n    { name: "prod"'));
    git(dir, "commit", "-q", "-m", "approve the plans", "--", ".chant/pipeline.ts");
    expect(await decide("staging")).toBe(3);
    expect(existsSync(file("staging"))).toBe(false);
    const pending = (await readGateLedger("shop", { cwd: dir })).pending.filter((p) => p.gate === "staging").at(-1)!;
    await appendGateResolution({ op: "shop", gate: "staging", resolvedBy: "github:alice", timestamp: new Date().toISOString(), planDigest: pending.planDigest!, releaseDigest: V1, environment: "staging" }, { cwd: dir });
    expect(await decide("staging")).toBe(0);
    const promotion = JSON.parse(readFileSync(file("staging"), "utf-8"));
    expect(promotion.approval.approvedBy).toBe("github:alice");
    expect(promotion.waves.map((w: { digest?: string }) => typeof w.digest)).toEqual(["string", "string"]);
    expect(await wave("staging", 1, "--decide")).toBe(0);
    expect(await share("staging", 1)).toBe(0);
    plans.us = "moved";
    expect(await wave("staging", 2, "--decide")).toBe(CHANT_EXIT.moved);
    machines.length = 0;
    expect(await share("staging", 2)).not.toBe(0);
    expect(machines).toEqual([]);
    expect(applied.map((a) => a.environment)).toEqual(["eu"]);
    expect(await finish("staging")).toBe(CHANT_EXIT.moved);
  }, 60_000);
});
