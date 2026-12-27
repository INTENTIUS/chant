/**
 * The promotion file: what a promote's deciding job hands the jobs that apply
 * the stage's waves on an op runtime.
 *
 * A stage whose waves set `runtime` is promoted by more than one job:
 *
 * 1. `components promote --to <stage> --release <r> --decide` makes every
 *    decision a promote makes (pause, rejection, soaks, agent steps, the
 *    stage's gate) and writes this file. It applies nothing.
 * 2. For each wave, `run wave --promotion <file> --decide` plans the wave
 *    and settles its gate, and its applying jobs start a machine each with
 *    `--on <runtime>`. The machine is handed this file with the decision.
 * 3. `components promote --to <stage> --finish` reads how the waves ended,
 *    writes the stage log and publishes the stage's artifacts.
 *
 * Every wave decision records the file's digest, and an applying job refuses
 * a decision made for another file. The file names the commit the pipeline
 * is read at, the release and its commit, the stage's approval, and under
 * `promote.approval: promotion` the digest approved for each wave.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CHANT_EXIT } from "../exit-codes";
import type { StageLine } from "../lifecycle/stage-log";
import { samePlanDigest } from "../lifecycle/plan-digest";
import { opWaveOutcomeDir, opWaveRecordPath, opWaveToleratedFailures, type OpWavesSpec } from "../op/op-waves";
import type { OpWaveDecision } from "../op/op-waves-run";
import { earlierWaveOutcomes, type WaveMemberOutcome } from "../wave-blocked";

/** One promotion a deciding job let through. */
export interface PromotionFile {
  version: 1;
  /** The pipeline's name, and the stage promoted into. */
  pipeline: string;
  stage: string;
  /** The default branch's commit the pipeline and every gate are read at. */
  base: string;
  release: { digest: string; commit: string; label?: string };
  /** The approval of the stage's plans, under `promote.approval: promotion`. */
  approval?: { approvedBy: string; approvedAt: string };
  /** The stage's waves in order, each with the digest approved for it when the promotion's approval named one. */
  waves: Array<{ wave: number; name: string; digest?: string }>;
  /** How a job that plans puts its checkout on the release's commit. */
  checkout: { move: boolean; after?: string; shell?: "sh" | "bash" };
  /** The stage log's line of the release entering, which the finish job closes. */
  entered?: StageLine;
  actor?: string;
}

const text = (v: unknown): v is string => typeof v === "string" && v !== "";
const SHA = /^[0-9a-f]{40,64}$/;

/** Read a promotion file's text. `id` is its digest, which every wave decision made for it records. Throws on one that does not read. */
export function parsePromotionFile(source: string, where: string): { promotion: PromotionFile; id: string } {
  const bad = (why: string): never => {
    throw new Error(`${where} is not a promotion file: ${why}`);
  };
  let raw: PromotionFile;
  try {
    raw = JSON.parse(source) as PromotionFile;
  } catch {
    return bad("it is not JSON");
  }
  if (raw?.version !== 1) bad("it is not version 1");
  if (!text(raw.pipeline) || !text(raw.stage)) bad("it names no pipeline or no stage");
  if (!text(raw.base) || !SHA.test(raw.base)) bad("its base is not a commit");
  if (!text(raw.release?.digest) || !text(raw.release.commit) || !SHA.test(raw.release.commit)) bad("it names no release with its commit");
  if (!Array.isArray(raw.waves) || raw.waves.length === 0 || raw.waves.some((w, i) => w?.wave !== i + 1 || !text(w.name) || (w.digest !== undefined && !text(w.digest)))) bad("its waves do not read");
  if (raw.approval !== undefined && (!text(raw.approval.approvedBy) || !text(raw.approval.approvedAt))) bad("its approval does not read");
  if (raw.waves.some((w) => w.digest !== undefined) !== (raw.approval !== undefined)) bad("its approval and its waves' digests do not go together");
  if (typeof raw.checkout?.move !== "boolean") bad("it does not say how to check out the release");
  return { promotion: raw, id: `sha256:${createHash("sha256").update(source).digest("hex")}` };
}

/**
 * Why an applying job may not apply under `decision`, or undefined: it was
 * decided for another promotion, or for plans the promotion's approval did
 * not name. A wave whose plans change nothing carries its own digest.
 */
export function promotionDecisionProblem(promotion: PromotionFile, id: string, wave: number, decision: Pick<OpWaveDecision, "digest" | "members" | "promotionId" | "status">): string | undefined {
  if (decision.promotionId !== id) return `wave ${wave} was decided for ${decision.promotionId ? "another promotion" : "no promotion"}, and this job applies release ${promotion.release.label ?? promotion.release.digest} into ${promotion.stage}`;
  const named = promotion.waves.find((w) => w.wave === wave)?.digest;
  if (named !== undefined && decision.status === "approved" && !samePlanDigest(named, decision.digest)) return `the promotion was approved with wave ${wave} at ${named}, and the wave was decided at ${decision.digest}`;
  return undefined;
}

/** How a promotion's waves ended, for the finish job. */
export interface PromotionEnd {
  /** 0 every wave applied, 3 one waits, 4 its plans moved, 7 refused by policy, 1 anything else. */
  exitCode: number;
  /** The first wave that did not end well. */
  wave?: number;
  /** One line per wave. */
  lines: string[];
  members: Map<string, WaveMemberOutcome & { wave: number }>;
  /** The runs that failed, sorted. */
  failed: string[];
}

/** A wave's decision record: at its own path, or in an artifact downloaded under the outcome directory. */
function decisionOf(spec: Pick<OpWavesSpec, "name">, wave: number, cwd: string): OpWaveDecision | undefined {
  const read = (file: string): OpWaveDecision | undefined => {
    try {
      return JSON.parse(readFileSync(file, "utf-8")) as OpWaveDecision;
    } catch {
      return undefined;
    }
  };
  const find = (dir: string, depth: number): string | undefined => {
    if (!existsSync(dir)) return undefined;
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (name === `wave-${wave}.json`) return path;
      const inner = depth < 4 && statSync(path).isDirectory() ? find(path, depth + 1) : undefined;
      if (inner) return inner;
    }
    return undefined;
  };
  const own = read(join(cwd, opWaveRecordPath(spec, wave)));
  if (own) return own;
  const found = find(join(cwd, opWaveOutcomeDir(spec)), 0);
  return found ? read(found) : undefined;
}

/**
 * How the waves of a decided promotion ended, from the outcome files and the
 * decision records their jobs left in `cwd`. A wave whose jobs left none did
 * not run, and a run its applying job never reported counts as failed: the
 * job may have been stopped with its machine at work.
 */
export function promotionEnd(spec: OpWavesSpec, promotion: PromotionFile, id: string, cwd: string): PromotionEnd {
  const members = earlierWaveOutcomes([join(cwd, opWaveOutcomeDir(spec))], Number.MAX_SAFE_INTEGER).members;
  const failed = [...members].filter(([, o]) => o.status === "failed" || o.status === "decided").map(([m]) => m).sort();
  const lines: string[] = [];
  for (const { wave, name } of promotion.waves) {
    const own = [...members].filter(([, o]) => o.wave === wave);
    const count = (...statuses: string[]) => own.filter(([, o]) => statuses.includes(o.status)).map(([m]) => m);
    const label = `wave ${wave} (${name})`;
    const end = (exitCode: number, line: string): PromotionEnd => ({ exitCode, wave, lines: [...lines, `${label}: ${line}`], members, failed });
    const decision = decisionOf(spec, wave, cwd);
    if (decision && decision.promotionId !== id) return end(CHANT_EXIT.failed, "its decision is not for this promotion");
    if (count("waiting").length > 0 && decision?.status !== "refused") return end(CHANT_EXIT.waiting, `waits for an approval of ${decision?.digest ?? "its plan"}`);
    if (decision?.status === "refused") return end(decision.refused?.reason === "moved" ? CHANT_EXIT.moved : CHANT_EXIT.denied, decision.refused?.message ?? "refused");
    if (own.length === 0 && !(decision && decision.members.length === 0)) return end(CHANT_EXIT.failed, "did not run");
    const lost = count("decided", "blocked");
    const broke = count("failed");
    if (lost.length > 0 || broke.length > opWaveToleratedFailures(decision?.failureTolerance, own.length)) {
      return end(CHANT_EXIT.failed, [broke.length > 0 ? `failed ${broke.join(", ")}` : "", lost.length > 0 ? `no apply reported for ${lost.join(", ")}` : ""].filter(Boolean).join("; "));
    }
    // A plan that moved on the machine, or a target another run holds: the run's own job says which.
    const moved = count("refused", "not-applied");
    if (moved.length > 0) return end(CHANT_EXIT.moved, `${moved.join(", ")} did not apply: the plan moved since the wave was decided, or another run holds the target; the wave's job says which`);
    lines.push(`${label}: applied ${count("applied").join(", ") || "nothing"}`);
  }
  return { exitCode: CHANT_EXIT.done, lines, members, failed };
}
