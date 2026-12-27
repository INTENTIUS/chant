/**
 * Release mode through a stage's waves (#5677), run for real in a temp repo
 * with no remote, for a member that declares components: a merge applies
 * nothing, a release is promoted into each stage from its cut, and
 * `promote.through: "waves"` runs the stage's waves in order in place of the
 * component driver. The ledgers are the repo's own `chant/lifecycle`.
 *
 * A fake engine stands in for the step. It keeps each target's state in a
 * file, and its plan digest covers the target, the wanted value and that
 * state, so a change made outside chant moves the plan as drift does. For
 * each approval binding the promotion stops with exit 4 on a plan that moved
 * since its approval, and applies on one that did not.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createTestDir } from "@intentius/chant-test-utils";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CapabilityRegistry, type DeployContext } from "../../components/capability";
import type { ParsedArgs } from "../registry";
import { readReleaseLedger } from "../../lifecycle/release-ledger";
import { appendGateResolution, readGateLedger } from "../../lifecycle/gate-ledger";
import { gitPromotionLogPort } from "../../lifecycle/promotion-log";
import { gitGateLedgerPort } from "../../op/gate";
import { applyOutcomeOf } from "../../control/applied";
import { opWaveOutcomeDir, opWaveReleaseCommitPath } from "../../op/op-waves";
import { earlierWaveOutcomes } from "../../wave-blocked";
import { resetGateOrigin } from "../../lifecycle/gate-origin";

const releaseOf = (label: string) => `sha256:${createHash("sha256").update(label).digest("hex")}`;
const sha = (value: unknown) => `sha256:${createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
const cut = { commit: "" };
const applied: string[] = [];
/** The release each case promotes, so no case reads another's approvals. */
const labels = ["first", "through", "wave", "one", "drift", "rejected", "two"];

const stateFile = (target: string) => join(process.cwd(), "state", `${target.replaceAll("/", "-")}.txt`);
const stateOf = (target: string) => (existsSync(stateFile(target)) ? readFileSync(stateFile(target), "utf-8") : "");
const wanted = { value: "v1" };
const setState = (target: string, value: string) => {
  mkdirSync(join(process.cwd(), "state"), { recursive: true });
  writeFileSync(stateFile(target), value);
};

vi.mock("../../config", async () => {
  const actual = await vi.importActual<typeof import("../../config")>("../../config");
  return { ...actual, loadChantConfig: async () => ({ config: {} }) };
});
// The member declares components: today's rule for running waves is that it declares none.
vi.mock("../../components/cli-support", () => ({
  isComponentList: () => false,
  resolveComponentTargets: async () => ({ success: true, targets: [{ name: "net", steps: [], dependsOn: [] }, { name: "app", steps: [], dependsOn: [] }] }),
}));
vi.mock("../../components/fan-out-support", () => ({
  fanOutRegistry: async () => {
    const registry = new CapabilityRegistry();
    registry.register({
      kind: "fake-apply",
      rollbackPolicy: "needs-opt-out",
      async plan(_ctx: DeployContext, input: { root: string }) {
        const state = stateOf(input.root);
        const planDigest = sha([input.root, wanted.value, state]);
        // Nothing to change is a part with no entries, as an engine's own plan gives.
        const entries = state === wanted.value ? [] : [{ member: input.root, node: null, address: "file.value", type: "file", action: "update", attributes: [{ path: "value", before: state, after: wanted.value, sensitive: false, unknown: false }] }];
        return { member: input.root, planDigest, artifact: { kind: "fake-apply" }, changeSet: { member: { member: input.root, status: "planned", planDigest, holes: [] }, entries } };
      },
      async run(_ctx: DeployContext, input: { root: string }) {
        setState(input.root, wanted.value);
        applied.push(input.root);
        return { summary: "Applied: 1" };
      },
    } as never);
    return registry;
  },
}));
vi.mock("../../lifecycle/release-store", async () => {
  const actual = await vi.importActual<typeof import("../../lifecycle/release-store")>("../../lifecycle/release-store");
  const release = (digest: string) => ({ version: 1, releaseDigest: digest, member: null, commit: cut.commit, artifactDigests: [], targets: [] });
  return {
    ...actual,
    resolveRelease: async (ref: string) => (labels.includes(ref) ? { release: release(releaseOf(ref)), label: ref } : null),
    readRelease: async (digest: string) => release(digest),
    readCuts: async () => ({ cuts: labels.map((label) => ({ version: 1, releaseDigest: releaseOf(label), label, actor: "ci", timestamp: "2026-12-20T10:00:00.000Z", runId: null, runOrigin: null })), malformed: 0 }),
  };
});
vi.mock("../../lifecycle/release-revocation", async () => {
  const actual = await vi.importActual<typeof import("../../lifecycle/release-revocation")>("../../lifecycle/release-revocation");
  return { ...actual, readRevokedCommits: async () => new Map() };
});
vi.mock("../../op/discover", () => ({ discoverOps: async () => ({ errors: [], ops: new Map() }) }));
vi.mock("./run", () => ({ GATED_EXIT_CODE: 3 }));

const { runComponentsPromote } = await import("./promote");

function git(dir: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

const stage = (name: string, gate: "always" | "never", waveGate?: "always" | "never") => ({
  name,
  gate: { policy: gate },
  waves: ["net", "app"].map((c) => ({ name: `${name}-${c}`, runs: [{ target: `${name}/${c}`, release: { component: c } }], ...(waveGate ? { gate: waveGate } : {}) })),
});
const pipelineText = (promote: unknown, stages: unknown[]) =>
  `import { pipeline } from "@intentius/chant/pipeline";\n\nexport default pipeline(${JSON.stringify({ name: "estate", defaults: { op: "estate", step: { kind: "fake-apply", root: "{target}" } }, promote, stages }, null, 2)});\n`;

describe("release mode through a stage's waves", { timeout: 60_000 }, () => {
  const cwd = process.cwd();
  let dir: string;
  let said: string[];
  let run = 0;

  const promote = (to: string, release: string, more: Partial<ParsedArgs> = {}) =>
    runComponentsPromote({
      // As a rendered promote job runs it: the pipeline's own commits land after the cut.
      args: { command: "components", path: "promote", format: "", fix: false, watch: false, verbose: false, help: false, live: false, checkoutRelease: true, migrateTo: to, release,actor: "bob", runId: `run-${++run}`, ...more } as ParsedArgs,
      plugins: [],
    } as never);
  const declare = (promote: unknown, stages: unknown[]) => {
    writeFileSync(join(dir, ".chant", "pipeline.ts"), pipelineText(promote, stages));
    git(dir, "add", ".chant/pipeline.ts");
    git(dir, "commit", "-q", "-m", "pipeline");
  };
  const approve = async (op: string, gate: string, more: Record<string, string> = {}) => {
    const pending = (await readGateLedger(op, { cwd: dir })).pending.filter((p) => p.gate === gate).at(-1)!;
    await appendGateResolution(
      { op, gate, resolvedBy: "github:alice", timestamp: new Date().toISOString(), planDigest: pending.planDigest!, ...(pending.environment ? { environment: pending.environment } : {}), ...(pending.releaseDigest ? { releaseDigest: pending.releaseDigest } : {}), ...more },
      { cwd: dir },
    );
    return pending;
  };

  beforeAll(async () => {
    dir = await createTestDir("chant-promote-release-mode");
    git(dir, "init", "-q", "-b", "main");
    git(dir, "config", "user.email", "t@chant.dev");
    git(dir, "config", "user.name", "T");
    writeFileSync(join(dir, "chant.config.ts"), "export default {};\n");
    writeFileSync(join(dir, ".gitignore"), "state/\n.chant/op-waves/\n");
    mkdirSync(join(dir, ".chant"), { recursive: true });
    writeFileSync(join(dir, ".chant", "pipeline.ts"), pipelineText({ through: "waves", first: true }, [stage("dev", "never"), stage("prod", "never")]));
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "init");
    cut.commit = git(dir, "rev-parse", "HEAD");
    process.chdir(dir);
  }, 60_000);
  afterAll(() => {
    process.chdir(cwd);
    resetGateOrigin();
  });
  beforeEach(() => {
    said = [];
    applied.length = 0;
    for (const env of ["dev", "prod"]) for (const c of ["net", "app"]) setState(`${env}/${c}`, "old");
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void said.push(a.map(String).join(" ")));
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  test("a release that has not applied in the first stage does not enter the next", async () => {
    expect(await promote("prod", "first")).toBe(1);
    expect(said.join("\n")).toContain("has not applied in \"dev\"");
    expect(applied).toEqual([]);
    expect(existsSync(join(dir, opWaveReleaseCommitPath({ name: "estate-prod" })))).toBe(false);
  });

  test("a release is promoted into the first stage from its cut, through its waves in order", async () => {
    expect(await promote("dev", "first")).toBe(0);
    expect(applied).toEqual(["dev/net", "dev/app"]);
    // What the promote file's control-dispatch job sends: the waves' outcome, and the commit the release was cut from.
    expect(applyOutcomeOf(earlierWaveOutcomes([join(dir, opWaveOutcomeDir({ name: "estate-dev" }))], Number.MAX_SAFE_INTEGER).members).outcome).toBe("applied");
    expect(readFileSync(join(dir, opWaveReleaseCommitPath({ name: "estate-dev" })), "utf-8").trim()).toBe(cut.commit);
  });

  test("then into the next stage, whose records name the release and its components", async () => {
    expect(await promote("prod", "first")).toBe(0);
    expect(applied).toEqual(["prod/net", "prod/app"]);
    const records = (await readReleaseLedger("prod", { cwd: dir })).records;
    expect(records.map((r) => [r.component, r.releaseDigest])).toEqual([["net", releaseOf("first")], ["app", releaseOf("first")]]);
  });

  test("one component of a stage that applies through its waves is refused", async () => {
    expect(await promote("dev", "through", { component: "net" })).toBe(1);
    expect(said.join("\n")).toContain("takes no --component");
    expect(applied).toEqual([]);
  });

  test("with no approval key, a wave whose plan moved since its approval stops with exit 4, as per-wave does", async () => {
    declare({ through: "waves", first: true }, [stage("dev", "never", "always"), stage("prod", "never")]);
    expect(await promote("dev", "through")).toBe(3);
    await approve("estate-dev", "estate-dev-wave-1");
    setState("dev/net", "drifted");
    expect(await promote("dev", "through")).toBe(4);
    expect(applied).toEqual([]);
    const planned = (await gitPromotionLogPort({ cwd: dir }).read("estate")).filter((l) => l.releaseDigest === releaseOf("through") && l.wave === 1);
    expect(new Set(planned.map((l) => l.digest)).size).toBeGreaterThan(1);
  });

  test("per-wave: a wave stops with exit 4 on a moved plan and applies on the plan approved", async () => {
    declare({ through: "waves", first: true, approval: "per-wave" }, [stage("dev", "never", "always"), stage("prod", "never")]);
    expect(await promote("dev", "wave")).toBe(3);
    const pending = await approve("estate-dev", "estate-dev-wave-1");
    setState("dev/net", "drifted");
    expect(await promote("dev", "wave")).toBe(4);
    expect(said.join("\n")).toContain(`github:alice approved ${pending.planDigest}`);
    expect(applied).toEqual([]);
    expect((await gitPromotionLogPort({ cwd: dir }).read("estate")).filter((l) => l.releaseDigest === releaseOf("wave")).map((l) => [l.kind, l.stage, l.wave])).toEqual([["wave", "dev", 1], ["wave", "dev", 1]]);
  });

  test("per-wave: the first wave waits for its approval", async () => {
    expect(await promote("dev", "two")).toBe(3);
    expect(applied).toEqual([]);
  });

  test("per-wave: once it is approved the first wave applies, and the next waits for its own approval", async () => {
    await approve("estate-dev", "estate-dev-wave-1");
    expect(await promote("dev", "two")).toBe(3);
    expect(applied).toEqual(["dev/net"]);
  });

  test("per-wave: the same promote carries on from the wave that waited", async () => {
    setState("dev/net", "v1");
    await approve("estate-dev", "estate-dev-wave-2");
    expect(await promote("dev", "two")).toBe(0);
    expect(applied.at(-1)).toBe("dev/app");
  });

  test("per-wave: an approval of another release's plan leaves the next release waiting", async () => {
    // The gate still holds the last release's approval; this release planned nothing before.
    setState("dev/net", "elsewhere");
    expect(await promote("dev", "one")).toBe(3);
  });

  test("promotion: one approval binds the release, the environment and every wave's plan", async () => {
    declare({ through: "waves", first: true, approval: "promotion" }, [stage("dev", "always"), stage("prod", "always")]);
    expect(await promote("dev", "one")).toBe(3);
    const pending = await approve("estate", "dev");
    expect(pending).toMatchObject({ environment: "dev", releaseDigest: releaseOf("one") });
    expect(pending.planDigest).not.toBe(releaseOf("one"));
    expect(await promote("dev", "one")).toBe(0);
    expect(applied).toEqual(["dev/net", "dev/app"]);
    // The stage's waves recorded no gate of their own.
    expect((await readGateLedger("estate-dev", { cwd: dir })).pending.filter((p) => p.planDigest === pending.planDigest)).toEqual([]);
  });

  test("promotion: a plan that moved since the approval stops with exit 4, until the plan made now is approved", async () => {
    expect(await promote("dev", "drift")).toBe(3);
    const pending = await approve("estate", "dev");
    setState("dev/app", "drifted");
    expect(await promote("dev", "drift")).toBe(4);
    expect(said.join("\n")).toContain("pipeline-plan-moved");
    expect(said.join("\n")).toContain(`github:alice approved ${pending.planDigest}`);
    expect(applied).toEqual([]);
  });

  test("promotion: the approval of the plan made now applies it", async () => {
    setState("dev/app", "drifted");
    // The approval of another release's plans does not stand in.
    expect(await promote("dev", "two")).toBe(3);
    await approve("estate", "dev", { planDigest: (await gitPromotionLogPort({ cwd: dir }).read("estate")).filter((l) => l.releaseDigest === releaseOf("drift")).at(-1)!.digest, releaseDigest: releaseOf("drift") });
    expect(await promote("dev", "drift")).toBe(0);
    expect(applied).toEqual(["dev/net", "dev/app"]);
  });

  test("promotion: a rejection at the stage's gate turns the release down whatever it plans next", async () => {
    expect(await promote("dev", "rejected")).toBe(3);
    const pending = (await readGateLedger("estate", { cwd: dir })).pending.filter((p) => p.releaseDigest === releaseOf("rejected")).at(-1)!;
    await gitGateLedgerPort({ cwd: dir }).appendRejection!({ version: 1, kind: "rejection", op: "estate", gate: "dev", planDigest: pending.planDigest!, environment: "dev", releaseDigest: releaseOf("rejected"), rejectedBy: "github:carol", reason: "not now", timestamp: new Date().toISOString() });
    setState("dev/app", "drifted");
    expect(await promote("dev", "rejected")).toBe(8);
    expect(applied).toEqual([]);
  });
});
