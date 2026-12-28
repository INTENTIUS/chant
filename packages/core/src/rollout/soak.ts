/**
 * The soak of a rollout: a wave that applied waits before the next one opens,
 * and its checks have to hold on its roots meanwhile. `decideSoak`
 * (../pipeline/soak.ts) decides, as it does for a stage.
 *
 * Each project whose pull request merged is a member that applied, its roots
 * are the targets and its merge time is the apply time, so the clock starts
 * at the last merge. An override's glob is matched against the names of the
 * package the rollout moves.
 *
 * A person with write access ends the soak by commenting
 * `/<product> skip-soak` on one of the wave's pull requests. The comment is
 * recorded as the approval of the wave's soak gate on the gate ledger, so the
 * ledger names who. A dry run records nothing and ends the soak in memory.
 */
import { createHash } from "node:crypto";
import type { CiProductWords } from "../ci-product-words";
import type { GateLedgerPort } from "../op/gate";
import { decideSoak, soakRuleFor, type Soak, type SoakCheckReader, type SoakDecision, type SoakRule, type SoakSubject } from "../pipeline/soak";
import { soakCheckReader, type SoakSources } from "../pipeline/soak-checks";
import { soakAtGate, waveSoakGate } from "../pipeline/soak-gate";
import { appliedState, skipSoakCommand, type RolloutForge } from "./forge";

/** The environment a rollout's soak is recorded under. */
const ENVIRONMENT = "rollout";

/** The op a product's rollout soaks are recorded under on the gate ledger. */
export const rolloutSoakOp = (words: Pick<CiProductWords, "product">): string => `${words.product}-rollout`;

/** The gate a wave of a rollout is soaked through. */
export function rolloutSoakGate(kind: string, name: string, wave: number): string {
  return waveSoakGate(`${kind}-${name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")}-wave-${wave}`);
}

export interface SoakedWave {
  wave: number;
  /** The merges of the wave's pull requests. `at` is absent when the forge gave no time. */
  merged: { project: string; roots: string[]; branch: string; at?: string }[];
}

/** The digest a skip binds: the wave and the pull requests that merged, so it covers no later wave's. */
export function rolloutSoakDigest(soaked: SoakedWave): string {
  return `sha256:${createHash("sha256").update(JSON.stringify([soaked.wave, soaked.merged.map((m) => [m.project, m.branch, m.at ?? null])])).digest("hex")}`;
}

/** Where a rollout stands against its soak. */
export interface RolloutSoakStatus {
  /** The wave that soaks, the one before the wave that is waiting to open. */
  wave: number;
  /** The duration, as written. */
  duration: string;
  /** The kinds of its checks. */
  checks: string[];
  /** When the soaked wave merged, and when the soak is up (ISO 8601). */
  since?: string;
  due?: string;
  /** `soaking`: the next wave is held. `passed`: the time and the checks held. `skipped`: a person skipped it. */
  state: "soaking" | "passed" | "skipped";
  /** What the next wave waits for, in words. */
  waitingFor: string[];
  skippedBy?: { by: string; url?: string };
  decision: SoakDecision;
}

export interface RolloutSoakContext {
  words: CiProductWords;
  kind: string;
  /** The package, and every other spelling an override's glob may match. */
  name: string;
  names: string[];
  now: number;
  /** Each project's forge and the commit its default branch is at. */
  projects: ReadonlyMap<string, { forge: RolloutForge; head: string }>;
  /** What the checks read. Default: {@link rolloutSoakSources}. */
  read?: SoakCheckReader;
  denials?: SoakSources["denials"];
  /** Where a skip is recorded. Absent (a dry run): it is not. */
  gates?: GateLedgerPort;
}

/** What the drift and apply checks read, from each project's forge; `denials` is the product's own ledger's. */
export function rolloutSoakSources(ctx: Pick<RolloutSoakContext, "projects" | "words" | "denials">): SoakSources {
  return {
    async driftIssue(_env, member) {
      const issue = member ? await ctx.projects.get(member)?.forge.openDriftIssue?.() : undefined;
      return issue ? { body: issue.body, url: issue.url } : null;
    },
    async applies(_env, member, targets) {
      const project = member ? ctx.projects.get(member) : undefined;
      if (!project) return {};
      const checks = await project.forge.commitChecks(project.head);
      return Object.fromEntries(targets.map((t) => [t, appliedState(checks, t, ctx.words)]));
    },
    ...(ctx.denials ? { denials: ctx.denials } : {}),
  };
}

/** The rule a rollout soaks under. */
export const rolloutSoakRule = (soak: Soak, ctx: Pick<RolloutSoakContext, "names">): SoakRule => soakRuleFor(soak, ctx.names);

/** Decide the soak of the wave that applied. */
export async function decideRolloutSoak(soak: Soak, soaked: SoakedWave, ctx: RolloutSoakContext): Promise<RolloutSoakStatus> {
  const subjects: SoakSubject[] = soaked.merged.map((m) => ({ member: m.project, names: ctx.names, targets: m.roots, ...(m.at !== undefined ? { appliedAt: m.at } : {}) }));
  const read = ctx.read ?? soakCheckReader(rolloutSoakSources(ctx));
  let skip: { by: string; url?: string } | undefined;
  for (const m of soaked.merged) {
    skip = (await ctx.projects.get(m.project)?.forge.soakSkips?.(m.branch))?.[0];
    if (skip) break;
  }
  const inMemory = () => decideSoak({ soak, subjects, environment: ENVIRONMENT, now: new Date(ctx.now), ...(skip ? { ended: skip } : {}), read });
  const decision = skip && ctx.gates ? await endEarly(soak, soaked, subjects, read, skip, ctx.gates, ctx, inMemory) : await inMemory();
  return statusOf(rolloutSoakRule(soak, ctx), soaked, decision, ctx.words);
}

/** Record the skip as the approval of the wave's soak gate, once, and let the gate's early end read and spend it. */
async function endEarly(
  soak: Soak,
  soaked: SoakedWave,
  subjects: SoakSubject[],
  read: SoakCheckReader,
  skip: { by: string; url?: string },
  gates: GateLedgerPort,
  ctx: RolloutSoakContext,
  inMemory: () => Promise<SoakDecision>,
): Promise<SoakDecision> {
  const op = rolloutSoakOp(ctx.words);
  const gate = rolloutSoakGate(ctx.kind, ctx.name, soaked.wave);
  const digest = rolloutSoakDigest(soaked);
  const now = new Date(ctx.now);
  const same = (r: { gate: string; planDigest?: string | undefined; environment?: string | undefined }) => r.gate === gate && r.planDigest === digest && r.environment === ENVIRONMENT;
  if (!(await gates.read(op)).resolutions.some(same)) {
    if (!gates.appendResolution) throw new Error("this gate ledger cannot record an approval");
    await gates.appendResolution({ op, gate, resolvedBy: skip.by, timestamp: now.toISOString(), planDigest: digest, environment: ENVIRONMENT, note: skipSoakCommand(ctx.words), ...(skip.url ? { url: skip.url } : {}) });
  }
  // Spent on an earlier run: the soak stays ended.
  if ((await gates.readApplied?.(op))?.some(same)) return inMemory();
  const out = await soakAtGate({ op, gate, soak, stage: ENVIRONMENT, holds: `wave ${soaked.wave + 1}`, wave: soaked.wave, digest, subjects, port: gates, read, now });
  return out.decision.via === "ended" ? { ...out.decision, endedBy: skip } : out.decision;
}

function statusOf(rule: SoakRule, soaked: SoakedWave, d: SoakDecision, words: CiProductWords): RolloutSoakStatus {
  const base = { wave: soaked.wave, duration: rule.duration, checks: rule.checks.map((c) => c.kind), decision: d };
  if (d.via === "ended") return { ...base, state: "skipped", waitingFor: [], skippedBy: d.endedBy! };
  const times = d.clockStart ? { since: d.clockStart, due: d.due! } : {};
  if (d.outcome === "release") return { ...base, ...times, state: "passed", waitingFor: [] };
  const waitingFor = d.holds.map((h) => {
    if (h.reason === "time") return `${rule.duration} to pass since wave ${soaked.wave} merged, until ${h.due}`;
    if (h.reason === "clock-unknown") return `the forge gave no merge time for wave ${soaked.wave}'s pull request in ${h.members.join(", ")}, so its soak cannot be counted; a person can skip it with ${skipSoakCommand(words)}`;
    return `${h.member ? `${h.member}: ` : ""}${h.detail}`;
  });
  return { ...base, ...times, state: "soaking", waitingFor };
}

const CHECK_WORDS: Record<string, string> = {
  drift: "no open drift issue names its roots",
  apply: "no apply has failed on its roots",
  policy: "policy has denied none of its roots",
};

/** The soak as a pull request body says it, or nothing when the rule holds nothing. */
export function rolloutSoakNote(rule: SoakRule, nextWave: number, words: CiProductWords): string {
  if (rule.durationMs === 0 && rule.checks.length === 0) return "";
  const checks = rule.checks.length > 0 ? `, and ${rule.checks.map((c) => CHECK_WORDS[c.kind] ?? `its ${c.kind} check passes`).join(", ")}` : "";
  return `Wave ${nextWave} opens once this wave has soaked${rule.durationMs > 0 ? ` for ${rule.duration} after it merges` : ""}${checks}. A person with write access can skip the soak by commenting \`${skipSoakCommand(words)}\` on this pull request.`;
}
