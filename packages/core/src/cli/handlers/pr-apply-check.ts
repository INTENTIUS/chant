/**
 * The check a machine makes before it applies an open pull request
 * (`pr-apply --before-merge --phase apply --on <lexicon>`).
 *
 * The forge job that starts the machine hands it the gate job's decision, and
 * so can anyone else who may start one. The machine runs this from the target
 * branch's checkout, before it has a cloud identity and before any of the
 * pull request's code is checked out, against the `chant/lifecycle` branch it
 * fetched itself:
 *
 * - The pull request's head is the decision's, and so is the commit this
 *   machine is to run.
 * - A gate job recorded this very decision ({@link recordPrApplyDecision})
 *   for this pull request at that head.
 * - The change is measured from a commit of the target branch.
 * - The approval of the plan's digest, and of each later round's, stands
 *   under the rules the target branch has: its seal, its approver and the
 *   approver's class.
 *
 * No such decision or approval exits 3, and a head or a decision that moved
 * exits 4. The plan is made again after the check and compared with the
 * decision's digest (`./pr-apply-phases.ts`). The forge's own checks and
 * reviews stand by the gate job's record, since a machine has no forge token.
 */

import { prApplyMachineOp } from "../../components/pr-pipeline";
import { decidePrGate, readOnlyLedger } from "../../components/pr-run";
import { CHANT_EXIT } from "../../exit-codes";
import type { GateLedgerPort } from "../../op/gate";
import { opWaveDecisionDigest, type OpWaveCheckRefusal } from "../../op/op-waves-machine-check";
import type { OpRunRecord } from "../../op/runtime";
import type { PrApplyDecision } from "./pr-apply-phases";

/** The run record outcome a gate job leaves for the machine's check. */
interface RecordedDecision {
  pr: number;
  digest: string;
}

/** Record a gate job's decision on `chant/lifecycle`, by the digest of the whole of it. Throws when it does not reach the remote. */
export async function recordPrApplyDecision(d: PrApplyDecision, cwd?: string): Promise<{ pushWarning?: string }> {
  const { appendRunRecord } = await import("../../lifecycle/run-ledger");
  const { pushLifecycleRebasing } = await import("../../lifecycle/git");
  const recorded: RecordedDecision = { pr: d.pr, digest: opWaveDecisionDigest(d) };
  // One instant: nothing applied while the gate decided, and a reader takes a run's time as an apply's.
  const at = new Date().toISOString();
  await appendRunRecord({ op: prApplyMachineOp(d.env), env: d.env, started: at, ended: at, status: "ok", labels: { Env: d.env }, outcomes: { prApplyDecision: recorded }, phases: [], gitSha: d.head }, { cwd });
  const { pushWarning } = await pushLifecycleRebasing({ cwd });
  return pushWarning ? { pushWarning } : {};
}

const unapproved = (reason: string): OpWaveCheckRefusal => ({ exitCode: CHANT_EXIT.waiting, reason });
const moved = (reason: string): OpWaveCheckRefusal => ({ exitCode: CHANT_EXIT.moved, reason });
const short = (sha: string): string => String(sha).slice(0, 12);

function recordedProblem(d: PrApplyDecision, records: readonly OpRunRecord[]): OpWaveCheckRefusal | undefined {
  const decided = records.flatMap((r) => {
    const made = r.outcomes?.prApplyDecision as RecordedDecision | undefined;
    return r.gitSha === d.head && r.status === "ok" && made?.pr === d.pr && typeof made.digest === "string" ? [made.digest] : [];
  });
  if (decided.length === 0) return unapproved(`no gate job recorded a decision for pull request ${d.pr} at ${short(d.head)} on chant/lifecycle`);
  const digest = opWaveDecisionDigest(d);
  return decided.includes(digest) ? undefined : moved(`the decision handed to this machine (${digest}) is not one a gate job recorded for pull request ${d.pr} at ${short(d.head)} (${decided.join(", ")})`);
}

/**
 * Why the decision `d` may not apply on this machine, or undefined. `commit`
 * is the one the entrypoint is to check out, `op` the pull request's gate op,
 * and `cwd` the target branch's checkout.
 */
export async function prApplyDecisionProblem(d: PrApplyDecision, at: { commit: string; op: string; cwd: string; ledgerFor: (gate: string) => GateLedgerPort }): Promise<OpWaveCheckRefusal | undefined> {
  const { cwd } = at;
  const { resolveCommit, resolveMergeBase } = await import("../../components/changed-files");
  if (d.op !== at.op) return unapproved(`the decision is for ${d.op}, and this machine applies ${at.op}`);
  if (d.head !== at.commit) return moved(`the decision is for ${short(d.head)}, and this machine was started for ${short(at.commit)}`);
  // The entrypoint fetched the pull request's ref here. A machine that was given none knows no newer head.
  const pulled = await resolveCommit(cwd, "refs/remotes/chant/before-merge-head").catch(() => undefined);
  if (pulled !== undefined && pulled !== d.head) return moved(`pull request ${d.pr} is at ${short(pulled)}, and ${short(d.head)} was approved`);

  const { requireLifecycleLedger } = await import("../../lifecycle/git");
  const { readRunLedger } = await import("../../lifecycle/run-ledger");
  await requireLifecycleLedger({ cwd });
  const unrecorded = recordedProblem(d, (await readRunLedger(d.env, prApplyMachineOp(d.env), { cwd })).records);
  if (unrecorded) return unrecorded;

  const tip = await resolveCommit(cwd, "HEAD");
  const measured = async (a: string, b: string): Promise<string | undefined> => resolveMergeBase(cwd, a, b).catch(() => undefined);
  if ((await measured(d.target, tip)) !== d.target) return unapproved(`its rules were read at ${short(d.target)}, which is not on the target branch`);
  if ((await measured(d.target, d.head)) !== d.base) return unapproved(`it measures the change from ${short(d.base)}, where the head and the target branch do not meet`);

  for (const { gate, digest } of [{ gate: d.gate, digest: d.digest }, ...d.rounds]) {
    const port = at.ledgerFor(gate);
    // The rules are the checkout's own commit's, whatever branch the environment names.
    const rules: GateLedgerPort = { ...port, ...(port.approvalRule ? { approvalRule: (g: string) => port.approvalRule!(g, { base: tip }) } : {}) };
    const check = await decidePrGate(readOnlyLedger(rules), { op: d.op, gate, digest });
    if (check.satisfied) continue;
    const refused = check.refused?.map((r) => r.reason).join("; ");
    return unapproved(`no approval of ${digest} stands for ${gate} on chant/lifecycle${refused ? `: ${refused}` : ""}`);
  }
  return undefined;
}
