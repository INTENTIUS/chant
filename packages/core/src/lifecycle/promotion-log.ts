/**
 * The plans each promotion of a release made (#5677), in
 * `_gates/<pipeline>/promotions.jsonl` on `chant/lifecycle`, beside the
 * pipeline's stage log.
 *
 * A promote by a stage's waves with an approval binding (`promote.approval`
 * in `.chant/pipeline.ts`) plans in the target environment each time it
 * runs, and writes the plan's digest with the release and the stage: one
 * `wave` line per wave, or one `promotion` line for the stage's waves
 * together. An approval that names a digest on an earlier line of the same
 * release and stage, and not the digest planned now, was given for plans
 * that have since moved, so the promote stops with exit 4. An approval of
 * another release's plans is on no such line, and the promote waits.
 */

import { samePlanDigest } from "./plan-digest";
import { appendLedgerLine } from "./stage-log";
import { readBlobFromPath, requireLifecycleLedger } from "./git";

/** One plan a promotion made. */
export interface PromotionPlanLine {
  version: 1;
  /** `promotion`: the stage's waves together. `wave`: one of them. */
  kind: "promotion" | "wave";
  /** The pipeline's name. */
  op: string;
  /** The stage, which is its environment's name. */
  stage: string;
  releaseDigest: string;
  /** The digest an approval of the plan names. */
  digest: string;
  timestamp: string;
  label?: string;
  /** On `wave`: its number and name. */
  wave?: number;
  name?: string;
  /** On `promotion`: each wave's own digest, in order. */
  waves?: { wave: number; name: string; digest: string }[];
  actor?: string;
}

/** Reads and appends a pipeline's promotion plans. */
export interface PromotionLogPort {
  read(op: string): Promise<PromotionPlanLine[]>;
  append(line: PromotionPlanLine): Promise<{ pushed: boolean; pushWarning?: string }>;
}

/** Where a pipeline's promotion plans live. */
export function promotionLogPath(op: string): { dir: string; file: string } {
  return { dir: `_gates/${op}`, file: "promotions.jsonl" };
}

/** The lines of a `promotions.jsonl` file, oldest first. A line that is not one is skipped. */
export function parsePromotionLines(text: string): PromotionPlanLine[] {
  const out: PromotionPlanLine[] = [];
  for (const raw of text.split("\n").map((l) => l.trim()).filter(Boolean)) {
    let r: Partial<PromotionPlanLine> | null;
    try {
      r = JSON.parse(raw) as Partial<PromotionPlanLine> | null;
    } catch {
      continue;
    }
    if (r?.version !== 1 || (r.kind !== "promotion" && r.kind !== "wave")) continue;
    if ([r.op, r.stage, r.releaseDigest, r.digest, r.timestamp].some((v) => typeof v !== "string")) continue;
    out.push(r as PromotionPlanLine);
  }
  return out;
}

/** The digests earlier plans of the release had at the stage, and at one wave of it, without the digest planned now. */
export function earlierPlans(lines: readonly PromotionPlanLine[], at: { stage: string; releaseDigest: string; digest: string; wave?: number }): string[] {
  const own = lines.filter((l) => l.stage === at.stage && l.releaseDigest === at.releaseDigest && (at.wave === undefined ? l.kind === "promotion" : l.kind === "wave" && l.wave === at.wave));
  return [...new Set(own.map((l) => l.digest))].filter((d) => !samePlanDigest(d, at.digest));
}

/** The plans held in memory, for tests and for a caller that keeps its own. */
export function memoryPromotionLogPort(seed: PromotionPlanLine[] = []): PromotionLogPort & { lines: PromotionPlanLine[] } {
  const lines = [...seed];
  return {
    lines,
    async read(op) {
      return lines.filter((l) => l.op === op);
    },
    async append(line) {
      lines.push(line);
      return { pushed: true };
    },
  };
}

/** The plans on `chant/lifecycle`. */
export function gitPromotionLogPort(opts?: { cwd?: string }): PromotionLogPort {
  return {
    async read(op) {
      await requireLifecycleLedger(opts);
      const { dir, file } = promotionLogPath(op);
      const text = await readBlobFromPath(dir, file, opts);
      return text ? parsePromotionLines(text) : [];
    },
    async append(line) {
      return appendLedgerLine(promotionLogPath(line.op), line, `Promotion plan of ${line.op} ${line.stage}${line.name ? ` wave ${line.name}` : ""}: ${line.digest}`, opts);
    },
  };
}
