/**
 * The check a machine makes before it applies part of an op wave.
 *
 * The forge job that starts a machine hands it the deciding job's decision.
 * The machine takes nothing of that on trust: before it has a cloud identity
 * or runs any of the change's code, the target branch's chant reads the
 * `chant/lifecycle` branch the machine fetched itself and holds the decision
 * against it.
 *
 * - A deciding job recorded this very decision, by its
 *   {@link opWaveDecisionDigest}, for this wave at this commit, and ended
 *   with exit 0. That covers every part of the decision: hooks, holds,
 *   overrides, and an answer to a decision point.
 * - The decision's digest is the one its members give.
 * - The gate policy and approval mode are the ones the spec has at the
 *   decision's base, and that base is on the target branch.
 * - An approved wave's approval stands on the ledger under that mode, judged
 *   as the gate judges it: its seal, its approvers and the rules at base.
 *
 * No decision or approval of that kind exits 3, and a decision or digest
 * that differs from the recorded one exits 4. The plans themselves are made
 * again after the check, with the machine's identity, and compared with the
 * decision's as in any share job.
 */

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { CHANT_EXIT } from "../exit-codes";
import { samePlanDigest } from "../lifecycle/plan-digest";
import { sortedJsonReplacer } from "../sorted-json";
import { HOSTED_CHECK_ANSWER_ENV, HOSTED_CHECK_ENV } from "./host/scripts";
import type { OpWaveDecision } from "./op-waves-run";
import type { OpRunRecord } from "./runtime";

export { HOSTED_CHECK_ENV };

/** A check a machine asks for, and the file it reads the answer from. */
export interface HostedCheck {
  runId: string;
  commit: string;
  answer?: string;
}

/**
 * The check the environment asks for, or undefined. Its variables leave the
 * environment, so a command of the check does not inherit them. Throws on a
 * value that is not one, so a broken entrypoint never reads as "no check".
 */
export function hostedOpWaveCheckFromEnv(env: NodeJS.ProcessEnv = process.env): HostedCheck | undefined {
  const value = env[HOSTED_CHECK_ENV];
  const answer = env[HOSTED_CHECK_ANSWER_ENV];
  if (value === undefined) return undefined;
  const parts = /^([^:]+):([0-9a-f]{40,64})$/.exec(value);
  if (!parts) throw new Error(`${HOSTED_CHECK_ENV} is <run id>:<commit>, not ${JSON.stringify(value)}`);
  delete env[HOSTED_CHECK_ENV];
  delete env[HOSTED_CHECK_ANSWER_ENV];
  return { runId: parts[1]!, commit: parts[2]!, ...(answer ? { answer } : {}) };
}

/** Tell the machine the check passed. Without it the machine applies nothing, whatever the command exits with. */
export function answerHostedCheck(check: HostedCheck): void {
  if (check.answer !== undefined) writeFileSync(check.answer, `${check.runId}:${check.commit}\n`);
}

/** The digest of a whole decision record, whatever the order of its keys. The deciding job's run record carries it as `wave.decision`. */
export function opWaveDecisionDigest(decision: unknown): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(JSON.parse(JSON.stringify(decision)), sortedJsonReplacer)).digest("hex")}`;
}

/** Why a decision may not apply on a machine, with the exit code the job ends in. */
export interface OpWaveCheckRefusal {
  exitCode: typeof CHANT_EXIT.waiting | typeof CHANT_EXIT.moved;
  reason: string;
}

const unapproved = (reason: string): OpWaveCheckRefusal => ({ exitCode: CHANT_EXIT.waiting, reason });
const moved = (reason: string): OpWaveCheckRefusal => ({ exitCode: CHANT_EXIT.moved, reason });

/** Hold a handed decision against the run records on the ledger: some deciding job of this wave at `commit` recorded it. */
export function opWaveDecisionRecorded(decision: OpWaveDecision, records: readonly OpRunRecord[], at: { spec: string; wave: number; commit: string }): OpWaveCheckRefusal | undefined {
  if (decision.op !== at.spec || decision.wave !== at.wave) return unapproved(`the decision is for wave ${decision.wave} of ${decision.op}, and this machine applies wave ${at.wave} of ${at.spec}`);
  const decided = records.filter((r) => r.gitSha === at.commit && r.wave?.job === "decide" && r.wave.spec === at.spec && r.wave.number === at.wave && r.wave.exitCode === CHANT_EXIT.done && r.wave.decision !== undefined);
  if (decided.length === 0) return unapproved(`no deciding job recorded a decision for wave ${at.wave} at ${at.commit.slice(0, 12)} on chant/lifecycle`);
  const digest = opWaveDecisionDigest(decision);
  if (decided.some((r) => r.wave!.decision === digest)) return undefined;
  return moved(`the decision handed to this machine (${digest}) is not one a deciding job recorded for wave ${at.wave} at ${at.commit.slice(0, 12)} (${decided.map((r) => r.wave!.decision).join(", ")})`);
}

/** What {@link checkOpWaveDecision} reads besides the decision. */
export interface OpWaveDecisionFacts {
  /** The digest the decision's members and extras give. */
  setDigest: string;
  /** The wave's gate policy and approval mode at the decision's base. */
  rules: Pick<OpWaveDecision, "policy" | "approval">;
  /** Whether the decision's base is on the target branch. */
  baseOnTarget: boolean;
  /** Whether that policy asks for an approval of the members. */
  needsApproval: boolean;
  /** Settle the approval again from the ledger: why none stands, or undefined when one does. */
  approval: () => Promise<string | undefined>;
}

/** The checks of the decision itself, once {@link opWaveDecisionRecorded} found it. */
export async function checkOpWaveDecision(decision: OpWaveDecision, facts: OpWaveDecisionFacts): Promise<OpWaveCheckRefusal | undefined> {
  if (decision.status !== "approved" && decision.status !== "not-required") return unapproved(`the decision is ${decision.status}`);
  if (!samePlanDigest(decision.digest, facts.setDigest)) return moved(`the decision says digest ${decision.digest}, and its runs give ${facts.setDigest}`);
  if (!facts.baseOnTarget) return unapproved(`its rules were read at ${decision.base.slice(0, 12)}, which is not on the target branch`);
  if (decision.policy !== facts.rules.policy || decision.approval !== facts.rules.approval) {
    return unapproved(`it was decided under gate ${decision.policy}, approval ${decision.approval}, and the spec at ${decision.base.slice(0, 12)} has gate ${facts.rules.policy}, approval ${facts.rules.approval}`);
  }
  if (decision.status === "not-required") {
    return facts.needsApproval || decision.heldBy?.length ? unapproved(`gate ${facts.rules.policy} asks for an approval of these plans, and the decision has none`) : undefined;
  }
  const none = await facts.approval();
  return none === undefined ? undefined : unapproved(`no approval of ${decision.digest} stands on chant/lifecycle: ${none}`);
}
