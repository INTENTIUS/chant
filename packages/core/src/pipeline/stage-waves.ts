/**
 * A stage's op waves, run by `chant components promote` (#5427).
 *
 * A member whose stages apply through a `step` and that declares no
 * components (a yodel project's `sql-migrate`) has nothing for the
 * component driver to deploy. Its promote runs the stage's op waves
 * instead, once the stage's pause, rejections, soaks, agent steps and gate
 * let the release in, as `chant run wave` runs them in a wave job:
 *
 * - The spec is the stage's, `stageWavesSpec` of the pipeline folded at the
 *   default branch, written over the stage's rendered spec file
 *   (`pipelineStageSpecFile`, the file a wave job of `chant pipeline
 *   generate` writes with `pipeline spec --stage`). A step input named
 *   `spec` names that file ({@link stageRunSpec}), so an engine that reads
 *   chant's decision by its spec file (`sql-migrate`) reads this stage's.
 * - Each wave's gate, approval mode, holds and hooks are read at the
 *   default branch's commit from the same fold ({@link pipelineStageShow}),
 *   so the gate is the one the merged pipeline declares. A wave plans,
 *   decides its own gate on its plan digest and applies the plan it
 *   decided; one that waits stops the promote with exit 3, and the same
 *   promote carries on once it is approved.
 * - The waves run in order in the one job, and the first that does not end
 *   with exit 0 ends the promote with its exit code.
 * - The release records the step writes name the release promoted, with the
 *   step's plan digest, so later stages find the release applied here.
 *
 * `promote.through: "waves"` in the pipeline runs them for a member that
 * declares components as well (#5677), and `promote.approval` binds the
 * approval a promotion needs to the plans it makes in the target
 * environment ({@link PromoteApproval}): the promote stops with exit 4 when
 * an approval was given for plans that have since moved.
 *
 * The stand-down for a newer commit is off: a promote takes a release, not
 * the branch's tip.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix } from "node:path";
import { NEXT_RELEASE } from "../release-floors";
import { isEmptyBase, rootCommitBase } from "../op/root-commit-base";
import { assertOpWavesSpec, type GateApprovalSource, type OpWavesSpec } from "../op/op-waves";
import type { GateQuorumNode } from "../op/gate-quorum";
import { gitGateLedgerPort, type GateLedgerPort } from "../op/gate";
import { CHANT_EXIT } from "../exit-codes";
import { createHash } from "node:crypto";
import { earlierPlans, gitPromotionLogPort, type PromotionLogPort } from "../lifecycle/promotion-log";
import type { OpWavePlanOnly, OpWaveShowAtBase, RunOpWaveOptions, RunOpWaveResult } from "../op/op-waves-run";
import type { ReleaseRecord } from "../lifecycle/release-ledger";
import { pipelineStageSpecFile } from "./generate";
import { gitShowPipeline, readPipelineAt, type PipelineShow } from "./read";
import { PIPELINE_FILE, promoteApprovalOf, type PipelineSpec, type PromoteApproval } from "./spec";
import { pipelineStage, stageWavesSpec } from "./stages";

/**
 * The first chant whose `components promote` runs a stage's op waves for a
 * member that declares no components (#5427): the stage's spec written to
 * its rendered spec file with a step's `spec` input naming it, each wave's
 * gate read from the pipeline at the default branch, release records under
 * the release promoted, `pipelineStageShow` for an engine that reads a
 * stage's gate at base, a stage's records under the pipeline's component
 * when its targets name environments, and `idTokens` on a promote job
 * (`PipelinePromoteStageInputs`). A product feature-detects the promote of
 * its stages on this name.
 */
export const PROMOTE_STAGE_WAVES_FLOOR = NEXT_RELEASE;

/**
 * The first chant whose pipeline takes `promote` (#5677): `through: "waves"`
 * runs a stage's op waves for a member that declares components, `first`
 * promotes a release into the first stage, and `approval` binds an approval
 * to the plans the promote makes. A product feature-detects the key on this
 * name before it writes it.
 */
export const PROMOTE_KEY_FLOOR = NEXT_RELEASE;

/** Whether stage `stage` of the pipeline applies through a `step`, so a member with no components promotes into it by its op waves. */
export function stageRunsWaves(spec: PipelineSpec, stage: string): boolean {
  return pipelineStage(spec, stage) !== undefined && spec.defaults?.step !== undefined;
}

/**
 * The op-waves spec a promote runs for `stage`: `stageWavesSpec`, with a
 * step input `spec` set to the stage's rendered spec file, the file the
 * promote writes it to. A step without that input is left as it is.
 */
export function stageRunSpec(spec: PipelineSpec, stage: string): OpWavesSpec {
  const own = stageWavesSpec(spec, stage);
  // #5677: under the pull request's approval, each wave of a promote asks whether that approval covers its plan.
  const out = promoteApprovalOf(spec) === "pull-request" ? { ...own, waves: own.waves.map((w) => ({ ...w, approval: "pull-request" as const })) } : own;
  assertOpWavesSpec(out);
  if (!out.step || typeof out.step.spec !== "string") return out;
  return { ...out, step: { ...out.step, spec: pipelineStageSpecFile(spec, stage) } };
}

const STAGE_SPEC_FILE = /^\.chant\/op-waves\/[^/]+\.spec\.json$/;

const posixPath = (p: string): string => p.replace(/^\.\//, "").split("\\").join(posix.sep);

/**
 * `git show <base>:<path>` in `cwd`, with the commit resolved; text null when the commit has no such file. A base that is
 * the first parent of a commit with none is the empty tree (#5488), where every file is absent, as `gitShowAtBase` has it.
 */
const gitShowFile: OpWaveShowAtBase = (base, path, cwd) => {
  if (isEmptyBase(base)) return { sha: base, text: null };
  let sha: string;
  try {
    sha = execFileSync("git", ["rev-parse", "--verify", `${base}^{commit}`], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    const none = rootCommitBase(cwd, base);
    if (none) return { sha: none, text: null };
    throw new Error(`the gate policy is read at ${base}, which this checkout does not have. Check out the full history (fetch-depth: 0 on GitHub and Forgejo, GIT_DEPTH: "0" on GitLab).`);
  }
  try {
    return { sha, text: execFileSync("git", ["show", `${sha}:./${path}`], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }) };
  } catch {
    return { sha, text: null };
  }
};

/**
 * An `OpWaveShowAtBase` that reads a stage's rendered spec file
 * (`.chant/op-waves/<pipeline>-<stage>.spec.json`) at a commit from the
 * pipeline folded there: {@link stageRunSpec} of the stage whose file it
 * is. A commit whose pipeline is absent, does not fold, or has no such stage
 * reads as a spec absent at base, so every wave's gate is `always`. Every
 * other file is read through `fallback`, which also resolves the commit.
 *
 * `readOpWavePolicy(specFile, wave, base, cwd, pipelineStageShow())` is how
 * an engine that checks chant's decision again (`sql-migrate`) reads a
 * stage's gate at base.
 */
export function pipelineStageShow(fallback: OpWaveShowAtBase = gitShowFile, show: PipelineShow = gitShowPipeline): OpWaveShowAtBase {
  return (base, path, cwd) => {
    const file = posixPath(path);
    if (!STAGE_SPEC_FILE.test(file)) return fallback(base, path, cwd);
    const { sha } = fallback(base, PIPELINE_FILE, cwd);
    const read = readPipelineAt(sha, cwd, show);
    if (read.status !== "folded") return { sha, text: null };
    const stage = read.spec.stages.find((s) => pipelineStageSpecFile(read.spec, s.name) === file);
    return { sha, text: stage ? `${JSON.stringify(stageRunSpec(read.spec, stage.name), null, 2)}\n` : null };
  };
}

/**
 * What stage `stage` applied of a release (#5427), for a soak's clock: the
 * newest record of each component on its ledger that names the release, or
 * that was applied at the commit the release was cut from (the first
 * stage's apply, recorded before the cut).
 */
export function stageReleaseItems(records: readonly ReleaseRecord[], stage: string, release: { releaseDigest: string; commit: string }): Array<{ component: string; digest: string; source: ReleaseRecord }> {
  const newest = new Map<string, ReleaseRecord>();
  for (const r of records) {
    if (r.env !== stage || (r.releaseDigest !== release.releaseDigest && r.gitSha !== release.commit)) continue;
    const prior = newest.get(r.component);
    if (!prior || Date.parse(r.timestamp) >= Date.parse(prior.timestamp)) newest.set(r.component, r);
  }
  return [...newest.values()].sort((a, b) => a.component.localeCompare(b.component)).map((source) => ({ component: source.component, digest: source.digest, source }));
}

/** One wave a promote ran (#5427). */
export interface StageWaveRan {
  wave: number;
  name: string;
  result: RunOpWaveResult;
}

/** What {@link runStageWaves} did: the spec file it wrote, each wave it ran, and the exit code of the first that did not end with 0, else 0. */
export interface StageWavesRun {
  specFile: string;
  spec: OpWavesSpec;
  waves: StageWaveRan[];
  exitCode: number;
}

type StageRunOptions = Omit<Partial<RunOpWaveOptions>, "spec" | "specFile" | "wave" | "base" | "cwd">;

/** The stage's spec, written over its rendered spec file for the step and the hooks that read it. */
export function writeStageSpec(pipeline: PipelineSpec, stage: string, cwd: string): { spec: OpWavesSpec; specFile: string } {
  const spec = stageRunSpec(pipeline, stage);
  const specFile = pipelineStageSpecFile(pipeline, stage);
  const path = isAbsolute(specFile) ? specFile : join(cwd, specFile);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(spec, null, 2)}\n`);
  return { spec, specFile };
}

/** A stage's waves planned for one release before any of them applies (#5677). */
export interface StagePromotionPlan {
  /** What one approval of the promotion names: the pipeline, the stage, the release and each wave's digest. */
  digest: string;
  waves: OpWavePlanOnly[];
  /** Whether a wave's gate policy at base, or a hold over its plans, asks for an approval. */
  needsApproval: boolean;
  /** The approval rules the waves take at base, each once. */
  quorum: GateQuorumNode[];
  /** Whether a wave counts only sealed approvals. */
  approval: Extract<GateApprovalSource, "ledger" | "sealed">;
}

/** The digest of a promotion: the release, the environment and every wave's plans. */
export function promotionPlanDigest(input: { op: string; stage: string; releaseDigest: string; waves: readonly { name: string; digest: string }[] }): string {
  const canonical = JSON.stringify(["chant-promotion/v1", input.op, input.stage, input.releaseDigest, input.waves.map((w) => [w.name, w.digest])]);
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}

/**
 * Plan every wave of stage `stage` for a release (#5677) and record the
 * digest with the release and the environment. Nothing is asked and nothing
 * applies. A wave that cannot be planned ends it with that wave's exit code.
 */
export async function planStagePromotion(input: {
  spec: PipelineSpec;
  stage: string;
  base: string;
  cwd: string;
  release: { releaseDigest: string; label?: string };
  options?: StageRunOptions;
  promotions?: PromotionLogPort;
  plan?: typeof import("../op/op-waves-run").planOpWaveOnly;
  now?: Date;
  actor?: string;
}): Promise<{ plan: StagePromotionPlan; earlier: string[] } | { exitCode: number; wave: number }> {
  const { spec, specFile } = writeStageSpec(input.spec, input.stage, input.cwd);
  const planWave = input.plan ?? (await import("../op/op-waves-run")).planOpWaveOnly;
  const own = input.options ?? {};
  const waves: OpWavePlanOnly[] = [];
  for (const [i] of spec.waves.entries()) {
    const got = await planWave({ ...own, spec, specFile, wave: i + 1, base: input.base, cwd: input.cwd, show: own.show ?? pipelineStageShow() });
    if ("exitCode" in got) return { exitCode: got.exitCode, wave: i + 1 };
    waves.push(got.planned);
  }
  const at = { op: input.spec.name, stage: input.stage, releaseDigest: input.release.releaseDigest };
  const digest = promotionPlanDigest({ ...at, waves });
  const log = input.promotions ?? gitPromotionLogPort({ cwd: input.cwd });
  const lines = await log.read(input.spec.name);
  if (!lines.some((l) => l.kind === "promotion" && l.stage === at.stage && l.releaseDigest === at.releaseDigest && l.digest === digest)) {
    await log.append({
      version: 1,
      kind: "promotion",
      ...at,
      digest,
      timestamp: (input.now ?? new Date()).toISOString(),
      ...(input.release.label ? { label: input.release.label } : {}),
      waves: waves.map((w) => ({ wave: w.wave, name: w.name, digest: w.digest })),
      ...(input.actor ? { actor: input.actor } : {}),
    });
  }
  const quorum = [...new Map(waves.flatMap((w) => w.quorum).map((q) => [JSON.stringify(q), q])).values()];
  return {
    plan: { digest, waves, needsApproval: waves.some((w) => w.needsApproval), quorum, approval: waves.some((w) => w.approval === "sealed") ? "sealed" : "ledger" },
    earlier: earlierPlans(lines, { ...at, digest }),
  };
}

/** The approval of a promotion, as its waves apply under it. */
export interface StagePromotionApproval {
  approvedBy: string;
  approvedAt: string;
  waves: readonly { wave: number; digest: string }[];
}

/**
 * Why a wave that waits is stopped as moved (#5677), or undefined when it
 * only waits: under `per-wave`, its gate holds an approval of an earlier
 * plan of the same release; under `pull-request`, that or a pull request's
 * approval that planned its runs and does not cover them now.
 */
async function waveMoved(binding: PromoteApproval, earlier: readonly string[], result: RunOpWaveResult, gates: GateLedgerPort): Promise<string | undefined> {
  const d = result.decision;
  if (result.exitCode !== CHANT_EXIT.waiting || d?.status !== "waiting" || d.heldOn || d.point) return undefined;
  if (binding === "pull-request" && d.coveredBy?.approved) return `the pull request's approval of ${d.coveredBy.approved} does not cover them (${d.coveredBy.reason ?? "the plans differ"})`;
  if (earlier.length === 0) return undefined;
  const { resolutions } = await gates.read(d.op);
  const was = resolutions.filter((r) => r.gate === d.gate && r.planDigest !== undefined && earlier.includes(r.planDigest)).at(-1);
  return was ? `${was.resolvedBy} approved ${was.planDigest}` : undefined;
}

/**
 * Record the digest a promoted wave planned with the release and the stage,
 * under `per-wave` and `pull-request` (#5677), and return the wave's result:
 * the one it ended with, or a refusal as moved when its approval was given
 * for plans that have moved. Every other binding returns `result`.
 */
export async function bindStageWave(input: {
  spec: PipelineSpec;
  stage: string;
  cwd: string;
  release: { releaseDigest: string; label?: string };
  options?: StageRunOptions;
  wave: number;
  name: string;
  result: RunOpWaveResult;
  promotions?: PromotionLogPort;
}): Promise<RunOpWaveResult> {
  const { result, wave, name } = input;
  const binding = promoteApprovalOf(input.spec);
  const digest = result.decision?.digest;
  if ((binding !== "per-wave" && binding !== "pull-request") || !digest) return result;
  const promotions = input.promotions ?? gitPromotionLogPort({ cwd: input.cwd });
  const at = { stage: input.stage, releaseDigest: input.release.releaseDigest, digest };
  const lines = await promotions.read(input.spec.name);
  const why = await waveMoved(binding, earlierPlans(lines, { ...at, wave }), result, input.options?.gates ?? gitGateLedgerPort({ cwd: input.cwd }));
  if (!lines.some((l) => l.kind === "wave" && l.wave === wave && l.stage === at.stage && l.releaseDigest === at.releaseDigest && l.digest === digest)) {
    await promotions.append({ version: 1, kind: "wave", op: input.spec.name, ...at, wave, name, timestamp: new Date().toISOString(), ...(input.release.label ? { label: input.release.label } : {}) });
  }
  if (!why) return result;
  const decision = result.decision!;
  const message = `the plans of wave ${wave} (${name}) moved since they were approved: ${why}, and the wave now plans ${digest}`;
  return { ...result, exitCode: CHANT_EXIT.moved, decision: { ...decision, status: "refused", refused: { reason: "moved", runs: decision.members.map((m) => m.member).sort(), message } } };
}

/**
 * Run stage `stage`'s op waves for a release (#5427), in order, through
 * `run` (`runOpWave`), as a wave job of the stage would. `spec` is the
 * pipeline folded at `base`, the default branch's commit. Call it only once
 * the stage's gate passed. `options` are the runner's seams (the gate
 * ledger, the capabilities, the release port); `afterWave` is told how each
 * wave ended, as `chant run wave` tells the spec's notify.
 *
 * Under an approval binding (`promote.approval`, #5677) each wave's digest
 * is recorded with the release and the stage, and a wave whose approval was
 * given for plans that moved ends with exit 4. `approved` is the approval of
 * the whole promotion, under `promotion`: each wave applies the plans it
 * named, with no gate of its own.
 */
export async function runStageWaves(input: {
  spec: PipelineSpec;
  stage: string;
  base: string;
  cwd: string;
  release: { releaseDigest: string; label?: string };
  options?: StageRunOptions;
  run?: (options: RunOpWaveOptions) => Promise<RunOpWaveResult>;
  afterWave?: (ran: StageWaveRan, spec: OpWavesSpec) => Promise<void>;
  approved?: StagePromotionApproval;
  promotions?: PromotionLogPort;
}): Promise<StageWavesRun> {
  const { spec, specFile } = writeStageSpec(input.spec, input.stage, input.cwd);
  const run = input.run ?? (await import("../op/op-waves-run")).runOpWave;
  const own = input.options ?? {};
  const releases = own.releases ?? (await import("../op/op-waves-release-port")).gitOpWaveReleasePort({ cwd: input.cwd, release: input.release });
  const binding = promoteApprovalOf(input.spec);
  const perWave = binding === "per-wave" || binding === "pull-request";
  const promotions = perWave ? (input.promotions ?? gitPromotionLogPort({ cwd: input.cwd })) : undefined;
  const waves: StageWaveRan[] = [];
  for (const [i, wave] of spec.waves.entries()) {
    const approved = input.approved?.waves.find((w) => w.wave === i + 1);
    let result = await run({
      ...own,
      spec,
      specFile,
      wave: i + 1,
      base: input.base,
      cwd: input.cwd,
      show: own.show ?? pipelineStageShow(),
      standDown: false,
      releases,
      ...(approved && input.approved ? { promotion: { digest: approved.digest, approvedBy: input.approved.approvedBy, approvedAt: input.approved.approvedAt } } : {}),
      ...(binding === "pull-request" ? { pullRequestOps: [input.spec.name, spec.op] } : {}),
    });
    if (promotions) result = await bindStageWave({ ...input, wave: i + 1, name: wave.name, result, promotions });
    const ran = { wave: i + 1, name: wave.name, result };
    waves.push(ran);
    await input.afterWave?.(ran, spec);
    if (result.exitCode !== 0) return { specFile, spec, waves, exitCode: result.exitCode };
  }
  return { specFile, spec, waves, exitCode: 0 };
}
