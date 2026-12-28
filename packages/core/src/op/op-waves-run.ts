/**
 * What an Op waves job runs (#3679): `chant run wave --spec <file> --wave <k>`.
 * `./op-waves.ts` holds the spec and the jobs; this plans a wave's runs,
 * decides its gate and applies it.
 *
 * - Plan: each run's `plan` command writes a plan file; its `planDigest` is
 *   the run's member digest, named by its target. With `planWave` (#3762)
 *   one call plans every run and lists each run's plan; the digest and the
 *   decision are the same as from per-run plans.
 * - Hooks (#3762): read at base with the policy, run before and after the
 *   plan and the apply. One with `onFailure: approve` that fails holds the
 *   wave: it waits for an approval of its set digest whatever its policy.
 * - Decide: the wave's policy comes from the spec file at the base commit
 *   (`git show <base>:<file>`), so a change cannot loosen its own gate. A
 *   wave missing there, or a file missing there, is `always`. A wave that
 *   needs an approval waits on `<gate>-wave-<k>` bound to
 *   {@link waveSetDigest} over its members, and exits 3 when nobody approved
 *   that digest.
 * - Which approvals count is the wave's `approval`, read at base like its
 *   policy (#3684): `ledger`, `sealed` or `pr-review` (`./gate-review.ts`).
 *   Under `pr-review` the pull request's pipeline runs `--record-plans`
 *   ({@link recordOpWaveHeadPlans}), which plans every wave at the head and
 *   records the digests a review of that head approves.
 * - Spend (#3784): with `approvals.spend` at base, an approval a wave applied
 *   under counts for nothing, and the wave records each approval it applies
 *   under in `_gates/<name>/applied.jsonl` (`../lifecycle/gate-applied.ts`)
 *   just before it applies (a wide wave's deciding job, before its shares).
 * - Apply: each run's `apply` command, or one `applyWave` call for the
 *   approved set (#3762). A share job (`--share i`) re-plans its
 *   slice first and refuses, without applying it, a run whose plan digest is
 *   not the one the deciding job recorded (exit 4). A job group's job
 *   (`--group <name>`, #3914) is a share job over the group's runs.
 * - Hooks file (#3804): every apply call gets `CHANT_HOOKS`, a JSON file
 *   ({@link OpWaveHooksFile}) with the outcomes of the hooks that already ran
 *   and whether an approval stands. Under `hooks.apply.runBy: "apply"` (read
 *   at base) chant does not run the apply-stage hooks itself: the file hands
 *   them to the apply, which runs them under its own lock with
 *   {@link runOpWaveApplyHooks}, and their outcomes come back through
 *   `CHANT_HOOKS_RESULT`. A non-wave apply reads the same hooks at base with
 *   {@link opWaveHooksAtBase}.
 * - Point (#3836): with `point` at base (the wave's, else the spec's), a wave
 *   that needs an approval asks that decision point through
 *   `evaluatePointGate` (`../point-decision.ts`) with `gate.planDigest` set to
 *   its set digest: an open question waits (exit 3, the pending fact cites
 *   it, `approve` is the `points answer` line), an answer the gate passes on
 *   records the resolution that cites it and the wave goes on, and any other
 *   answer refuses the wave (`refused.reason: "point"`, exit 8). Once the
 *   question is answered, `chant run resume --op <name>` starts the job again
 *   (`pointGateResumable`, #3835).
 */

import { opWaveSoakStop, type OpWaveSoakOptions } from "./op-waves-soak";
import { NEXT_RELEASE } from "../release-floors";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix } from "node:path";
import { OP_WAVE_PHASES, OP_WAVE_RUN_RECORD_FILE, opWaveRunRecordFileName, opWaveSavedPlanPath, type OpWavePhase } from "./op-waves-split";
import { CHANT_EXIT } from "../exit-codes";
import type { ResolvedGatePolicySource } from "../policy-source";
import { sortedJsonReplacer } from "../sorted-json";
import {
  decideWaveGate,
  runWaveLoop,
  waveDigestMembers,
  waveSetDigest,
  writeWaveRecordFile,
  type WaveAttempt,
  type WaveMember,
  type WaveStep,
} from "../wave-engine";
import type { ReviewApproval } from "../gate-decision";
import { isEmptyBase, rootCommitBase } from "./root-commit-base";
import {
  blockedMembers,
  blockedWords,
  earlierWaveOutcomes,
  passesThrough,
  readWaveOutcomeFile,
  waveOutcomeFileName,
  writeWaveOutcomeFile,
  type WaveMemberOutcome,
} from "../wave-blocked";
import { approveCommand, evaluateGate, gitGateLedgerPort, tallyGateApprovals, type GateCheck, type GateCheckInput, type GateDigestMismatch, type GateLedgerPort } from "./gate";
import type { GateAnswerRef, GateResolutionRecord, PendingGateInput, PendingGateRecord, PendingGateWave } from "../lifecycle/gate-ledger";
import type { GatePointAsker } from "../point-decision";
import type { WaitingPoint } from "./steward-points";
import { finishedApply, isApprovalSpent, type AppliedGateChange, type AppliedGateRecord, type FinishedGateRecord } from "../lifecycle/gate-applied";
import { opWaveApprovedChanges, opWaveCoverRemainder, opWaveRunCovered, opWaveStoppedApply, opWaveUnfinishedApply } from "./op-waves-remainder";
import { samePlanDigest } from "../lifecycle/plan-digest";
import { movedSincePreview } from "./op-waves-preview";
import { isLifecycleLocalNote } from "../lifecycle/local-note";
import type { HeadPlans, MergedReview, ReviewSource } from "./gate-review";
import type { TrustPolicy } from "../workspace/trust/policy";
import type { GateSigners } from "../lifecycle/gate-seal";
import { ciRunIdFromEnv, resolveGateRunLocator } from "./gate-run-locator";
import { opWaveSplitResumeLocator } from "./op-waves-split-resume";
import { appendRunRecord, DEFAULT_RUN_ENV } from "../lifecycle/run-ledger";
import { LifecyclePushLostError, pushLifecycleRebasing } from "../lifecycle/git";
import { HOSTED_RUN_ID_ENV } from "./host/scripts";
import { runHostedOpWave, type HostedOpWaveEnd, type OpWaveHost } from "./op-waves-host";
import { checkOpWaveDecision, HOSTED_CHECK_ENV, hostedOpWaveCheckFromEnv, opWaveDecisionDigest, opWaveDecisionRecorded, type OpWaveCheckRefusal } from "./op-waves-machine-check";
import { beforeMergeHeadRef, beforeMergeRunFromEnv } from "./before-merge";
import { opWaveEvidenceRefusal, signOpWaveChecks } from "./op-waves-evidence";
import { writeCheckClaimFile } from "../ci-evidence-claims";
import { opWavesEvidenceProblems, type OpWavesEvidence } from "./op-waves-evidence-spec";
import { resolveCiJob } from "../lifecycle/release-ledger";
import type { OpRunPolicyRow, OpRunRecordInput, OpRunStepRecord, OpRunWave, OpRunWavePlan, OpRunWaveTarget } from "./runtime";
import { opWaveRunHookList, opWaveRunHooksProblems, runOpWaveAfterApply, runOpWaveBeforeApply, runOpWaveBeforePlan, type OpWaveRunHooks } from "./op-waves-run-hooks";
import { foldPolicyRows, opWaveAfterPlanProblems, runOpWaveAfterPlanHooks, type OpWaveAfterPlanHook, type OpWaveAfterPlanRun, type OpWaveAfterPlanWaveOutcome, type OpWaveAnswerApproval } from "./op-waves-after-plan";
import { activeOtlp, RunEventTrace, type CapabilityTraceFacts, type OtlpExporter } from "../otlp";
import { joinRunEventSinks, resolveRunEventRun, type RunEventSink } from "../run-event-stream";
import { OpWaveRunEvents } from "./op-waves-events";
import type { ChangeSetDocument, ChangeSetPart } from "../change-set";
import { changeRiskQuorum, joinRiskQuestions, scoreChangeRisk, type ChangeRisk, type ChangeRiskQuestion } from "../change-risk";
import type { PolicyReview } from "../components/pr-policy";
import type { CapabilityRegistry } from "../components/capability";
import type { RunEventResource } from "../run-event";
import { opWaveReleaseNames, type OpWaveReleaseOutcome, type OpWaveReleasePort, type OpWaveReleaseRequest } from "./op-waves-release";
import { gitOpWaveReleasePort } from "./op-waves-release-port";
import type { LockGrain } from "../lifecycle/lock-rows";
import type { LockLiveness, LockRowsLease } from "../lifecycle/resource-lock";
import type { GatePolicyExec } from "../gate-policy";
import { gitOpWaveNewerCommit, opWaveDefaultBranch, opWaveRunBranch, opWaveStandDownReason, tipAppliesTargets, type OpWaveNewerCommitPort } from "./op-waves-stand-down";
import { keyedSerial, mapLimited, type SerialSection } from "../parallelism";
import {
  applyOpWaveStep,
  opWaveCostEstimate,
  opWaveCosts,
  opWaveCostVerdict,
  opWaveHoldsAt,
  opWaveHoldsProblems,
  opWavePolicyVerdicts,
  opWaveRegistry,
  opWaveStepChangeSet,
  planJsonOf,
  planOpWaveStep,
  planOpWaveStepGroup,
  discoverOpWaveStepRuns,
  applyOpWaveStepGroup,
  OP_WAVE_TOGETHER_MEMBER,
  type OpWaveHolds,
  type OpWaveRunCost,
  type OpWaveStepApply,
  type OpWaveStepPlan,
} from "./op-waves-capability";
import {
  changeInvolvement, quorumGroupLines, quorumProblems, quorumRuleLine, quorumRules, quorumRulesFor, quorumWaiting, recordedReviewApprovals, recordedReviewOf, ruleNeedsProof, samePrincipal, trustQuorumJudge,
  type GateQuorumJudge, type GateQuorumNode, type GateQuorumRule, type GateQuorumRuleProgress, type QuorumJudgement,
} from "./gate-quorum";
import {
  OP_WAVE_DEFAULT_APPLY,
  OP_WAVE_GATE_POLICIES,
  OP_WAVE_HOOK_MOMENTS,
  GATE_APPROVAL_SOURCES,
  assertOpWaveHooks,
  assertOpWavesSpec,
  opWaveFailureToleranceReads,
  opWaveToleratedFailures,
  opWaveApplyHooksRunBy,
  opWaveAt,
  opWaveGateName,
  opWaveHooksAt,
  opWaveHookRuns,
  opWaveChecksDir,
  HEAD_PLANS_FILE,
  opWaveOutcomeDir,
  opWavePointAt,
  opWavePointProblems,
  opWaveRecordPath,
  opWaveGroupRuns,
  opWaveGroupsProblem,
  opWaveShare,
  opWaveRunMatches,
  type GateApprovalSource,
  type OpWave,
  type OpWaveApplyHooksRunner,
  type OpWaveGatePolicy,
  type OpWaveHook,
  type OpWaveHookMoment,
  type OpWavePoint,
  type OpWaveRun,
  type OpWavesInvolved,
  type OpWavesSpec,
  OP_LEDGER_NAME,
  opWavesInvolvedProblems,
  waveApproveTarget,
} from "./op-waves";
import {
  OP_WAVE_PENDING_RESERVED,
  opWaveArgv,
  pendingFields,
  holdFinishedPath,
  readHoldFinished,
  readHoldRequest,
  inProcessHookOf,
  runHookList,
  runHookListAsync,
  runStageHooks,
  runStageHooksAsync,
  spawnExec,
  spawnExecAsync,
  type HookPlace,
  type OpWaveAsyncExec,
  type OpWaveExec,
  type OpWaveHoldFinished,
  type OpWaveHoldRequest,
  type OpWaveHookOutcome,
  type OpWaveHookRun,
  type OpWaveInProcessHook,
  type OpWaveInProcessHookCall,
  type OtherGateHold,
  type RunStageHooksAsyncOptions,
  type RunStageHooksOptions,
  type StageHooksRun,
} from "./stage-hooks";

export { OP_WAVE_PENDING_RESERVED, opWaveArgv, runStageHooks, runStageHooksAsync, spawnExecAsync };
export type { OpWaveAsyncExec, OpWaveExec, OpWaveHoldFinished, OpWaveHoldRequest, OpWaveHookOutcome, OpWaveHookRun, OpWaveInProcessHook, OpWaveInProcessHookCall, RunStageHooksAsyncOptions, RunStageHooksOptions, StageHooksRun };

/** What a run's plan command writes to `{plan}`. */
export interface OpWavePlanFile {
  planDigest: string;
  /**
   * The digest of each resource this plan changes, by the resource's address
   * (plywood#55). A merged wave under `approvals.preview` compares the ones
   * its pull request recorded with the ones it plans now, resource by
   * resource, and leaves a resource the pull request's plan did not change
   * out. Absent: the run is compared as a whole, by `planDigest`.
   */
  resources?: Record<string, string>;
  /** The plan destroys, rewrites or otherwise needs a person under `on-destructive`. */
  destructive?: boolean;
  /** The plan changes nothing. */
  empty?: boolean;
  /**
   * The product's policy denied this plan (#3821): the ids of the rules that
   * denied it. The wave applies nothing unless an override of this run, its
   * plan digest and these rules counts (`@intentius/chant/override-gate`).
   */
  denied?: { rules: string[]; reason?: string };
  /**
   * The product's policy holds this plan for a person (#4294): the ids of
   * the hold rules that matched. The wave waits for an approval of its set
   * digest whatever its gate policy says, as a hook with `onFailure:
   * approve` holds it. `@intentius/chant/gate-policy` gives the rules.
   */
  held?: { rules: string[]; reason?: string };
  /** The run's change-set part (#4545), which a `holds.policy` hold runs the policy over. A `step` writes it itself. */
  changeSet?: ChangeSetPart;
}

/** What a wave-level plan command writes to `{plans}` (#3762): one plan per run, by target. The array alone is read too. */
export interface OpWavePlansFile {
  runs: Array<OpWavePlanFile & { target: string }>;
  /**
   * Fields the product adds to the wave's pending fact (#3821), such as the
   * commit it planned or the members its own readers expect. chant's own
   * fields win: a key chant writes (`op`, `gate`, `planDigest`, `timestamp`,
   * ...) is refused, except `description`.
   */
  pending?: Record<string, unknown>;
  /**
   * Who may override a denial (#3821), for a product that keeps the list in
   * its own config at base and read it there. Absent: the spec's
   * `override.overriders` file at base, else `.chant/overriders` at base.
   */
  overriders?: string[];
  /**
   * Digest members that are not runs (#3821), such as the wave's monthly cost
   * when a cost threshold applies, so an approval at one cost does not apply
   * at another. Each needs a name no run has.
   */
  members?: WaveMember[];
  /** On a discovering wave (#3821): how many waves the product found, which a `rest` wave walks to. */
  waves?: number;
  /**
   * The change-set document the product composed for the wave's plans
   * (#4551, `composeChangeSet`). chant stores it under its digest in
   * `_change-sets/` before the wave's pending fact, which cites it as
   * `changeSet`, so the plans an approval was asked for stay readable. A
   * document whose content does not hash to its digest is logged and left
   * out; it never blocks the gate.
   */
  changeSet?: ChangeSetDocument;
}

/** What chant writes to `{runs}` for a wave-level command or a hook (#3762). */
export interface OpWaveRunsFile {
  /** The wave's name. */
  wave: string;
  /** 1-based. */
  number: number;
  /** The wave's set digest, once it is decided. On `applyWave`, the digest the set was approved or let through at. */
  digest?: string;
  /** Set when the wave discovers its runs (#3821): `runs` is empty, and the plan command plans the runs it finds for this wave. */
  discover?: true;
  /** Each run, with its plan once planned. On `applyWave`, the runs to apply. */
  runs: Array<{ target: string; op: string; planDigest?: string; destructive?: boolean; empty?: boolean }>;
}

/** One run's plan, as the decision records it. */
export interface OpWaveMember extends WaveMember {
  op: string;
  /** The digest of each resource the plan changes (plywood#55), when the plan gave them. */
  resources?: Record<string, string>;
  destructive?: boolean;
  empty?: boolean;
  /** The product's policy denied the plan (#3821). */
  denied?: { rules: string[]; reason?: string };
  /** The override that lets the denied plan through (#3821). */
  override?: { by: string; at: string; digest: string; reason: string };
  /** The product's policy holds the plan for a person (#4294). */
  held?: { rules: string[]; reason?: string };
  /** Who may override this run's denial (#4842), from an after-plan hook, in place of the wave's overriders. */
  overriders?: string[];
}

/** Where a wave's policy came from. */
export type OpWavePolicySource = "base" | "absent-at-base";

/** A wave's decision: what was planned, the policy, and whether it may apply. */
export interface OpWaveDecision {
  wave: number;
  name: string;
  /** The op the gate is recorded under: the spec's name. */
  op: string;
  gate: string;
  policy: OpWaveGatePolicy;
  /** Which approvals count, read at base with the policy (#3684). */
  approval: GateApprovalSource;
  policySource: OpWavePolicySource;
  /** The base commit the policy was read at. */
  base: string;
  digest: string;
  members: OpWaveMember[];
  /** The digest of the promotion file the wave was decided under, when a promoted stage's waves apply on a runtime. */
  promotionId?: string;
  /**
   * `approved`: an approval of this digest stands. `not-required`: the policy
   * lets it through. `waiting`: neither. `refused`: the product's policy
   * denied a run and no override counts (#3821, exit 7).
   */
  status: "approved" | "not-required" | "waiting" | "refused";
  approvedBy?: string;
  /**
   * How the approval arrived: a resolution on the ledger, the merged pull
   * request's review (#3684), a decision point's answer (#3836), or the pull
   * request's approval covering the wave's plans (#4550), or the one approval
   * of a promotion that named this wave's digest (#5677).
   */
  via?: "ledger" | "pr-review" | "point" | "pull-request" | "promotion";
  /** Under `pull-request` (#4550): the gate the pull request's approval is recorded at, read at base. */
  pullRequestGate?: string;
  /**
   * Under `pull-request`: the approved change set that covered the wave, or
   * why none did. `approved` is then the newest approved change set that
   * planned a run of this wave and no longer covers it (#5677).
   */
  coveredBy?: {
    digest?: string;
    /** Under approval rules: every approved change set that covered the wave, when there are several. */
    digests?: string[];
    reason?: string;
    approved?: string;
  };
  /**
   * The decision point the gate asks, as read at base (#3836), and what it
   * said: the open `question` while the wave waits, the `answer` once it is
   * answered (the one that passed, or the one that refused the wave).
   */
  point?: OpWavePoint & { question?: WaitingPoint; answer?: GateAnswerRef };
  /** The wave's failure tolerance at base (#5324), which the applying job reads from the decision. */
  failureTolerance?: number | `${number}%`;
  /** `replanDependents` at base (#5345): the members whose dependents the job plans again once the wave applied. */
  replanDependents?: string[];
  /** The review that approved the wave, or why the review did not, under `pr-review`. */
  review?: { pr?: number; head?: string; approvers?: string[]; url?: string; reason?: string };
  /**
   * The merged pull request as the forge gave it to the deciding job, when
   * the gate asked. A machine judges the approval again from it, since it
   * holds no forge token.
   */
  mergedReview?: MergedReview;
  /** The approval rules at base the wave's targets take (#4290). Absent when it takes none. */
  quorum?: GateQuorumNode[];
  /** The op whose ledger holds the product's own reviews, read at base (#4333). */
  reviewLedger?: string;
  /** Who else counts as involved in the change, read at base (#4333). */
  involved?: OpWavesInvolved;
  /** Where each of those rules stands (#4290), while the wave waits. */
  quorumProgress?: GateQuorumRuleProgress[];
  /** The command that approves this digest, when waiting. */
  approve?: string;
  /** The hooks read at base (#3762), which a wide wave's share jobs run too. Absent when there are none. */
  hooks?: Partial<Record<OpWaveHookMoment, OpWaveHook[]>>;
  /** The `onFailure: approve` hooks that failed: the wave needs an approval whatever its policy (#3762). */
  heldBy?: string[];
  /** The wave's change risk under `holds.risk` (#5325): the score, its level and each reason with its weight. */
  risk?: ChangeRisk;
  /**
   * Spent approvals (#3784). `base`: the spec at base sets `approvals.spend`,
   * so a spent approval counts for nothing and the approval this wave applies
   * under is recorded. `change`: only the change sets it, so the approval is
   * recorded and spent from the next decision on. Absent: neither.
   */
  spend?: "base" | "change";
  /** The approval's own timestamp: what the applied record names. */
  approvedAt?: string;
  /** When the wave recorded that it applies under the approval, which spent it. */
  spentAt?: string;
  /** `approvals.remainder` at base, beside `approvals.spend` (#5047): the applied line names the changes, and the apply's end is recorded. */
  remainder?: true;
  /** `approvals.spendStanding` at base (#5047): a wave its gate lets through spends an approval of its digest that stands. */
  spendStanding?: true;
  /**
   * Under `remainder` (#5047): each change the plans make, a run's resource
   * and its digest, which the applied line names. Absent when a run that
   * changes something plans on no resource grain: the apply cannot resume
   * as a remainder.
   */
  changes?: AppliedGateChange[];
  /**
   * Under `remainder` (#5047): the stopped apply this wave applies the rest
   * of, under its approval. The wave writes no applied line of its own; the
   * finished line names this one.
   */
  resumes?: { planDigest: string; appliedAt: string; approvedAt: string; approvedBy: string };
  /** `apply`: the apply command runs the apply-stage hooks under its own lock (#3804), as read at base. Absent: chant runs them. */
  applyHooksRunBy?: "apply";
  /** Every hook's outcome so far in the job that wrote the record (#3804). */
  outcomes?: OpWaveHookOutcome[];
  /** `changing`: the digest covers only the runs whose plan is not empty, as the spec's `digest.over` says (#3821). Absent: every run. */
  digestOver?: "changing";
  /** The fields the plans file added to the pending fact (#3821). */
  pending?: Record<string, unknown>;
  /** The digest of the change set the plans file gave, stored in `_change-sets/` and cited by the pending fact (#4551). */
  changeSet?: string;
  /** The pending fact carries `neverOverMcp`, set by the spec here or at base (#3821). */
  neverOverMcp?: true;
  /** While waiting (#3821): the pending fact that stands for the digest, this run's own when `recorded`. */
  pendingFact?: PendingGateRecord;
  /** While waiting: whether this run recorded the pending fact, rather than finding one standing. */
  recorded?: boolean;
  /** While waiting: when the wait began, the standing pending fact's time. */
  waitingSince?: string;
  /** While waiting: the newest approval of this gate for another digest, which the plans moved away from. */
  mismatch?: GateDigestMismatch;
  /** Under `approvals.preview` at base: what the merged pull request's head recorded for this wave, and how the plans now compare with it. */
  preview?: OpWavePreview;
  /**
   * Why a `refused` wave applies nothing: the runs the policy denied, and
   * whether an override stands for an earlier plan or other rules (#3821,
   * exit 7); or `point`, the gate's decision point answered with an answer
   * it does not pass on (#3836, exit 8), with every run and the `message`.
   */
  refused?: {
    reason: "policy" | "override-moved" | "point" | "moved";
    runs: string[];
    message?: string;
    /** Where the plans file said its overriders come from (#3848), when it did. */
    overridersSource?: string;
  };
  /**
   * A hook held the wave on another gate (#3821), such as a state migration
   * behind its own: that gate, its digest, and how it came out. While it
   * waits, the wave waits (exit 3) and `approve` approves it.
   */
  heldOn?: OpWaveHeldOn;
  /** When the wave recorded the overrides it applies under (#3821), which spent them. */
  overridesSpentAt?: string;
  /** Digest members that are no run, from the plans file (#3821), such as the wave's cost. */
  extras?: WaveMember[];
  /**
   * After an approval of other plans (#4842): the after-plan hook's report of
   * the plans now and the one stored for the plans approved, written for the
   * job that explains the refusal. Paths relative to the job's directory.
   */
  reports?: { current: string; approved?: string };
  /** On a discovering wave (#3821): how many waves the plan command found. */
  discovered?: { waves?: number };
  /**
   * `ci.policy.source` as `holds.policy` fetched it (#4613): the shared
   * repository, its ref and the commit the ref named, so the decision names
   * the rules its runs were judged by. Absent when the rules came from the
   * workspace at base, or no policy ran.
   */
  ciPolicySource?: ResolvedGatePolicySource;
  /**
   * A split wave with a `step` (#4992): the rows its gate job leased for
   * the applying jobs, held with no heartbeat until its record job lets go
   * of them, or the forge says the run is gone.
   */
  lease?: OpWaveSplitLease;
}

/**
 * The plans the merged pull request previewed for a wave, against the plans
 * the wave made now. `matched`: the same set digest, so the wave applies
 * what the pull request showed. `moved`: the head recorded another digest,
 * so a record moved since. `unrecorded`: nothing was recorded to compare
 * with (no merged pull request, no record for its head, or none for this
 * wave).
 */
export interface OpWavePreview {
  status: "matched" | "moved" | "unrecorded";
  /** The pull request that merged the applied commit. */
  pr?: number;
  /** Its head commit, which `--record-plans` recorded the plans at. */
  head?: string;
  /** The digest the head recorded for this wave. */
  recorded?: string;
  /** Why the plans do not match, for `moved` and `unrecorded`. */
  reason?: string;
  /**
   * What was compared: `resources`, the resources the pull request's plan
   * changed (plywood#55), or `wave`, the wave's whole set digest, which is
   * all a record from chant 0.124.59 holds.
   */
  compared?: "resources" | "wave";
  /** For `moved` under `resources`: each run or resource of the pull request's plan that is not as it was previewed. */
  moved?: string[];
  /** Set when an approval of the digest planned now let a wave that did not match apply. */
  approvedAnyway?: true;
}

/**
 * What an apply call writes to `CHANT_APPLY_OUTCOME` when it applied nothing
 * for a reason that is not a failure (#3821). `stood-down`: a newer run (a
 * newer push on the branch) applies instead, exit 6. `held`: another run
 * holds what the apply changes and the apply does not wait for it, exit 5.
 * `replan`: the run it waited for let go, so the plans may have moved and
 * the wave plans again in the same job. An apply that applied writes nothing.
 */
export interface OpWaveApplyOutcome {
  outcome: "stood-down" | "held" | "replan";
  reason?: string;
  /** The run holding what the apply changes, for `held`. */
  holder?: { run: string; url?: string };
}

export const OP_WAVE_APPLY_OUTCOMES = ["stood-down", "held", "replan"] as const;

/** A hold on another gate, as the decision records it (#3821). */
export interface OpWaveHeldOn {
  op: string;
  gate: string;
  digest: string;
  /** The hook that asked. */
  hook: string;
  status: "approved" | "waiting";
  approvedBy?: string;
  approvedAt?: string;
  approve?: string;
  waitingSince?: string;
  recorded?: boolean;
  mismatch?: GateDigestMismatch;
  /**
   * The gates the same hook call held the wave on before this one, each
   * approved, oldest first (#3847): its approved re-runs asked for this one.
   */
  after?: OpWaveHeldOnApproval[];
  /**
   * Set by a split wave's plan or apply job (#4992), which holds no write
   * token: the pending fact it read the gate for and did not record, and
   * the file the request carries. The gate job (for a plan job's hold) or
   * the record job (for an apply job's) records them and drops this.
   *
   * `spend` (#4994): the gate is approved and the hold asks chant to
   * `record` it, so its approval is spent before the hook runs again. The
   * plan job cannot spend it; the gate job checks the approval again under
   * its own rules and spends it for a re-run of the hook at `head`, and the
   * wave waits until it runs again from its plan job.
   */
  deferred?: { input: GateCheckInput; mode: GateApprovalSource; base: string; attachment?: string; spend?: { approvedBy: string; approvedAt: string; head?: string } };
  /**
   * Set by a split wave's plan job (#4994): the applied line the gate job of
   * an earlier run of the same head wrote for this hold, with no finished
   * line yet. The hook runs again under it, and the next gate job writes the
   * finished line. On a decision it says the approval was spent for that
   * re-run and the wave waits for it.
   */
  spentForRerun?: AppliedGateRecord;
}

/** An approved hold on another gate (#3847), as `CHANT_HOLD_APPROVED` and `CHANT_HOLDS_APPROVED` carry it. */
export interface OpWaveHeldOnApproval {
  op: string;
  gate: string;
  digest: string;
  approvedBy: string;
  approvedAt: string;
}

/**
 * What chant hands an apply command in `CHANT_HOOKS` (#3804), and what
 * {@link opWaveHooksAtBase} builds for an apply outside the waves. Paths are
 * relative to the job's working directory.
 */
export interface OpWaveHooksFile {
  version: 1;
  /** The Op waves spec's name. */
  opWaves: string;
  /** The spec's `op`: a hook's `{op}` when it runs once for the wave. */
  op: string;
  wave: string;
  /** 1-based; 0 when the working tree's spec has no such wave. */
  number: number;
  /** The commit the hooks were read at. */
  base?: string;
  /** The wave's set digest, once decided. */
  digest?: string;
  /** An approval of the digest stands, so a held hook does not stop the apply. */
  approved: boolean;
  /** The labels of the hooks that held the wave, approved or not. */
  heldBy?: string[];
  /** Who runs the apply-stage hooks. With `chant`, `hooks` is empty: chant runs them around the apply. */
  runBy: OpWaveApplyHooksRunner;
  /** The runs this apply call applies. */
  runs: OpWaveHookRun[];
  /** The runs file, a hook's `{runs}` and `CHANT_RUNS`. */
  runsFile: string;
  /** The hooks the apply runs, by moment, as read at base. */
  hooks: Partial<Record<OpWaveHookMoment, OpWaveHook[]>>;
  /** The hooks that already ran for this wave in this job, and how each came out. */
  outcomes: OpWaveHookOutcome[];
  /** Where {@link runOpWaveApplyHooks} writes its outcomes (`CHANT_HOOKS_RESULT`), which chant reads back. */
  result?: string;
  /** Set when the hooks at base could not be read: none run, and the runner refuses to proceed. */
  refused?: string;
}

/** What {@link runOpWaveApplyHooks} writes to `CHANT_HOOKS_RESULT` (#3804). */
export interface OpWaveHooksResult {
  version: 1;
  /** The moments the apply ran, empty ones included. */
  moments: OpWaveHookMoment[];
  outcomes: OpWaveHookOutcome[];
}

/** The options of {@link runOpWaveApplyHooks} (#3825). */
export interface RunOpWaveApplyHooksOptions {
  /** Where the hooks run. Default `process.cwd()`. */
  cwd?: string;
  /** Runs one hook. Default: spawn it with the job's environment. */
  exec?: OpWaveExec;
  /** Default: stderr. */
  log?: (line: string) => void;
  /** Run nothing and record the moment as skipped, with this reason (#3811). */
  skip?: string;
}

/** One call of {@link runOpWaveApplyHooks}. */
export interface OpWaveApplyHooksRun {
  moment: OpWaveHookMoment;
  outcomes: OpWaveHookOutcome[];
  /** Set when a hook with `onFailure: fail` failed; the hooks after it did not run. */
  failed?: string;
  /** The `onFailure: approve` hooks that failed, or why the hooks could not be read at base. */
  held: string[];
  /**
   * Whether the apply may go on: no hook failed, and nothing held it or an
   * approval of the digest stands. When false after a hold, the apply applies
   * nothing and exits non-zero; chant then waits for, or finds, an approval
   * and calls it again.
   */
  proceed: boolean;
}

/** Reads one file at one commit, or null when the commit has no such file. Injected for tests. */
export type OpWaveShowAtBase = (base: string, path: string, cwd: string) => { sha: string; text: string | null };

/**
 * {@link OpWaveShowAtBase} through git: `git show <base>:<path>`. A run-time spec (#4982, `./op-waves-render-spec.ts`) reads every other file through it.
 * A base that is the first parent of a commit with none (`HEAD^1` on a repository's first commit, #5488) is the empty tree,
 * where every file is absent, as `baseCommit` in `../gate-decision.ts` has it: never the commit being applied. A shallow
 * checkout whose commit names a parent it lacks keeps the error.
 */
export const gitShowAtBase: OpWaveShowAtBase = (base, path, cwd) => {
  if (isEmptyBase(base)) return { sha: base, text: null };
  let sha: string;
  try {
    sha = execFileSync("git", ["rev-parse", "--verify", `${base}^{commit}`], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    const none = rootCommitBase(cwd, base);
    if (none) return { sha: none, text: null };
    throw new Error(
      `the gate policy is read at ${base}, which this checkout does not have. ` +
        `Check out the full history (fetch-depth: 0 on GitHub and Forgejo, GIT_DEPTH: "0" on GitLab), or set the spec's base.`,
    );
  }
  try {
    const text = execFileSync("git", ["show", `${sha}:./${path}`], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
    return { sha, text };
  } catch {
    return { sha, text: null };
  }
};

/** Read a spec file, refusing anything that is not one. */
export function parseOpWavesSpec(text: string, where: string): OpWavesSpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`${where}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const waves = (parsed as { waves?: unknown } | null)?.waves;
  const spec = (Array.isArray(waves) ? parsed : waves) as OpWavesSpec | undefined;
  if (!spec || typeof spec !== "object" || !Array.isArray(spec.waves)) {
    throw new Error(`${where} must hold an Op waves spec: { "name", "op", "plan", "waves": [...] }, or { "waves": <that>, "options": {...} }`);
  }
  return spec;
}

/** What {@link readOpWavePolicy} read at base. */
export interface OpWaveBaseRules {
  policy: OpWaveGatePolicy;
  approval: GateApprovalSource;
  source: OpWavePolicySource;
  base: string;
  /** The wave's hooks at base, by moment (#3762): the spec's, then the wave's. None when the file or the wave is absent there. */
  hooks: Record<OpWaveHookMoment, OpWaveHook[]>;
  /** Set when the hooks at base could not be read: none run, and the wave waits for a person. */
  hooksRefused?: string;
  /** The spec at base sets `approvals.spend` (#3784). */
  spend: boolean;
  /** The spec at base sets `approvals.remainder` beside `approvals.spend` (#5047). */
  remainder?: boolean;
  /** The spec at base sets `approvals.spendStanding` beside `approvals.spend` (#5047). */
  spendStanding?: boolean;
  /** Who runs the apply-stage hooks, as read at base (#3804). `chant` when the file, the wave or the hooks are missing there. */
  applyHooksRunBy: OpWaveApplyHooksRunner;
  /** The spec at base sets `neverOverMcp` (#3821). */
  neverOverMcp: boolean;
  /** The decision point the wave's gate asks, as read at base (#3836): the wave's, else the spec's. */
  point?: OpWavePoint;
  /** Set when the point at base cannot be asked: the wave fails rather than fall back to the ledger (#3836). */
  pointRefused?: string;
  /** The approval rules at base (#4290), `approvals.quorum`. */
  quorum?: GateQuorumNode[];
  /** Set when the rules at base cannot be read: the wave fails rather than wait on fewer approvers than they ask. */
  quorumRefused?: string;
  /** `approvals.reviewLedger` at base (#4333): the op whose ledger holds a product's own reviews. */
  reviewLedger?: string;
  /** `approvals.involved` at base (#4333). */
  involved?: OpWavesInvolved;
  /** `holds` at base (#4545): the policy and cost holds the wave runs over its plans. */
  holds?: OpWaveHolds;
  /** Set when `holds` at base cannot be read: none runs, and the wave waits for a person. */
  holdsRefused?: string;
  /** `approvals.pullRequest.gate` at base (#4550): the pull request's gate a `pull-request` wave takes its approval from. */
  pullRequestGate?: string;
  /** `approvals.preview` at base: the wave applies what the merged pull request's head recorded, or refuses (exit 4). */
  preview?: boolean;
  /** `evidence.requires` at base (#4870): the checks whose current evidence the wave's commit needs. */
  evidenceRequires?: string[];
  /** Set when `evidence` at base cannot be read: the wave fails rather than apply without the checks it asks for. */
  evidenceRefused?: string;
  /** The wave's `failureTolerance` at base (#5324): the failed runs it lets through. Absent at base, none. */
  failureTolerance?: number | `${number}%`;
  /** `replanDependents` at base (#5345): the members whose dependents the job plans again once the wave applied. */
  replanDependents?: string[];
}

/** `evidence` at base (#4870), or why it cannot be read. */
function evidenceAtBase(spec: OpWavesSpec, where: string): Pick<OpWaveBaseRules, "evidenceRequires" | "evidenceRefused"> {
  const raw = (spec as { evidence?: unknown }).evidence;
  if (raw === undefined) return {};
  const problems = opWavesEvidenceProblems(raw);
  if (problems.length > 0) return { evidenceRefused: `the evidence rules in ${where} cannot be read (${problems.join("; ")})` };
  const requires = (raw as OpWavesEvidence).requires ?? [];
  return requires.length > 0 ? { evidenceRequires: [...requires] } : {};
}

const noHooks = (): Record<OpWaveHookMoment, OpWaveHook[]> =>
  Object.fromEntries(OP_WAVE_HOOK_MOMENTS.map((m) => [m, []])) as unknown as Record<OpWaveHookMoment, OpWaveHook[]>;

/**
 * The policy of wave `name`, as the spec file at `base` declares it. The
 * file or the wave missing there reads as `always`: a change that adds a
 * wave, or the file, waits for a person the first time. Its stage hooks are
 * read there too (#3762), so a change cannot add, edit or remove a hook its
 * own apply runs; the file or the wave missing there has none.
 */
export function readOpWavePolicy(
  specFile: string,
  name: string,
  base: string,
  cwd: string,
  show: OpWaveShowAtBase = gitShowAtBase,
): OpWaveBaseRules {
  const { sha, text } = show(base, specFile.replace(/^\.\//, "").split("\\").join(posix.sep), cwd);
  const absent = { policy: "always" as const, approval: "ledger" as const, source: "absent-at-base" as const, base: sha, hooks: noHooks(), spend: false, applyHooksRunBy: "chant" as const, neverOverMcp: false };
  if (text === null) return absent;
  let spec: OpWavesSpec;
  try {
    spec = parseOpWavesSpec(text, `${specFile} at ${base}`);
  } catch {
    return absent;
  }
  // The spend rule is the spec's, so it holds for a wave the base does not have yet.
  const spend = (spec as { approvals?: { spend?: unknown } }).approvals?.spend === true;
  // #5047: the rest of a stopped apply, and an approval left standing, both work on the spend rule's lines.
  const settings = (spec as { approvals?: { remainder?: unknown; spendStanding?: unknown } }).approvals;
  const spendRules = { ...(spend && settings?.remainder === true ? { remainder: true } : {}), ...(spend && settings?.spendStanding === true ? { spendStanding: true } : {}) };
  const neverOverMcp = (spec as { neverOverMcp?: unknown }).neverOverMcp === true;
  // #3836: the gate's decision point, the spec's for a wave the base does not have yet.
  const asks = { ...pointAtBase(spec, name, `${specFile} at ${sha.slice(0, 12)}`), ...quorumAtBase(spec, `${specFile} at ${sha.slice(0, 12)}`), ...holdsAtBase(spec, `${specFile} at ${sha.slice(0, 12)}`), ...evidenceAtBase(spec, `${specFile} at ${sha.slice(0, 12)}`), ...pullRequestGateAtBase(spec), ...(spec.approvals?.preview === true ? { preview: true } : {}) };
  const wave = spec.waves.find((w) => w.name === name);
  if (!wave) return { ...absent, spend, ...spendRules, neverOverMcp, ...asks };
  const policy = wave.gate ?? "always";
  // An approval mode this chant does not know reads as sealed: the strictest, so an unknown rule never loosens a gate.
  const approval = wave.approval === undefined ? "ledger" : GATE_APPROVAL_SOURCES.includes(wave.approval) ? wave.approval : "sealed";
  const rules: OpWaveBaseRules = { policy: OP_WAVE_GATE_POLICIES.includes(policy) ? policy : "always", approval, source: "base", base: sha, hooks: noHooks(), spend, ...spendRules, applyHooksRunBy: "chant", neverOverMcp, ...asks };
  // #5324: a tolerance lets failed runs through, so only the one at base counts.
  if (wave.failureTolerance !== undefined && opWaveFailureToleranceReads(wave.failureTolerance)) rules.failureTolerance = wave.failureTolerance;
  // #5345: the opt-in that plans dependents again after the apply, as the base has it.
  if (Array.isArray(spec.replanDependents) && spec.replanDependents.length > 0 && spec.replanDependents.every((m) => typeof m === "string" && m !== "")) rules.replanDependents = [...spec.replanDependents];
  try {
    assertOpWaveHooks(`${specFile} at ${sha.slice(0, 12)}`, spec.hooks);
    assertOpWaveHooks(`${specFile} at ${sha.slice(0, 12)}, wave "${name}"`, wave.hooks);
    rules.hooks = opWaveHooksAt(spec, name);
    rules.applyHooksRunBy = opWaveApplyHooksRunBy(spec, name);
  } catch (err) {
    // A hook at base no runner can run: none run, and the wave waits for a person rather than going out without them.
    rules.hooksRefused = `the hooks at base cannot be run (${err instanceof Error ? err.message : String(err)})`;
  }
  return rules;
}

/** `approvals.pullRequest.gate` at base (#4550), when it names a gate. */
function pullRequestGateAtBase(spec: OpWavesSpec): Pick<OpWaveBaseRules, "pullRequestGate"> {
  const gate = (spec as { approvals?: { pullRequest?: { gate?: unknown } } }).approvals?.pullRequest?.gate;
  return typeof gate === "string" && OP_LEDGER_NAME.test(gate) ? { pullRequestGate: gate } : {};
}

/** The approval rules at base (#4290), or why they cannot be read. A spec at base with none has none. */
function quorumAtBase(spec: OpWavesSpec, where: string): Pick<OpWaveBaseRules, "quorum" | "quorumRefused" | "reviewLedger" | "involved"> {
  const a = (spec as { approvals?: { quorum?: unknown; reviewLedger?: unknown; involved?: unknown } }).approvals;
  const raw = a?.quorum;
  // #4333: where a product's reviews are, and who counts as involved, read at base with the rules.
  const extra: Pick<OpWaveBaseRules, "reviewLedger" | "involved"> = {};
  if (a?.reviewLedger !== undefined) {
    if (typeof a.reviewLedger !== "string" || !OP_LEDGER_NAME.test(a.reviewLedger)) return { quorumRefused: `the approval rules in ${where} cannot be read (approvals.reviewLedger must name an op)` };
    extra.reviewLedger = a.reviewLedger;
  }
  if (a?.involved !== undefined) {
    const bad = opWavesInvolvedProblems(a.involved);
    if (bad.length > 0) return { quorumRefused: `the approval rules in ${where} cannot be read (${bad.join("; ")})` };
    extra.involved = structuredClone(a.involved as OpWavesInvolved);
  }
  // terragucci issue 1303: the review ledger and the involved count without rules too.
  if (raw === undefined) return extra;
  const problems = Array.isArray(raw) ? quorumProblems(raw, "approvals.quorum", { notAuthor: true, proven: true, combine: true }) : ["`approvals.quorum` must be a list of rules"];
  if (problems.length > 0) return { quorumRefused: `the approval rules in ${where} cannot be read (${problems.join("; ")})` };
  return (raw as GateQuorumNode[]).length > 0 ? { quorum: raw as GateQuorumNode[], ...extra } : extra;
}

/** The holds at base (#4545), or why they cannot be read. */
function holdsAtBase(spec: OpWavesSpec, where: string): Pick<OpWaveBaseRules, "holds" | "holdsRefused"> {
  const raw = (spec as { holds?: unknown }).holds;
  if (raw === undefined) return {};
  const problems = opWaveHoldsProblems(raw);
  if (problems.length > 0) return { holdsRefused: `the holds in ${where} cannot be read (${problems.join("; ")})` };
  return { holds: structuredClone(raw as OpWaveHolds) };
}

/** The point wave `name` asks at base (#3836), or why it cannot be asked. */
function pointAtBase(spec: OpWavesSpec, name: string, where: string): Pick<OpWaveBaseRules, "point" | "pointRefused"> {
  const raw = spec.waves.find((w) => w.name === name)?.point ?? spec.point;
  if (raw === undefined) return {};
  const problems = opWavePointProblems(raw);
  if (problems.length > 0) return { pointRefused: `the decision point at base cannot be asked (${where}: ${problems.join("; ")})` };
  return { point: opWavePointAt(spec, name)! };
}

/**
 * The first chant whose approval rules take `proven` (#5349), a rule's
 * `count` met by proven approvers only, and whose generator warns about a
 * count above 1 that plain `chant approve` lines can meet and about a rule
 * that needs proof where the signers file names nobody and no review mode
 * applies (`opWavesQuorumFindings`, `UNPROVABLE_QUORUM_REFUSED`).
 */
export const PROVEN_APPROVERS_FLOOR = NEXT_RELEASE;

/** The first chant whose Op waves spec takes `approvals.preview`: a merged wave applies the plans its pull request previewed, or exits 4. */
export const OP_WAVES_PREVIEW_FLOOR = "0.124.59";

/** The first chant whose op entry exports {@link opWavePlanPath} (terragucci#1304). */
export const OP_WAVE_PLAN_PATH_FLOOR = "0.124.56";

/** Where a run's plan file goes: one target's plan, as opposed to {@link opWavePlansPath}, the wave's `plans.json`. */
export function opWavePlanPath(spec: Pick<OpWavesSpec, "name">, wave: number, target: string): string {
  return `.chant/op-waves/${spec.name}/wave-${wave}/${target.replace(/[^A-Za-z0-9._-]/g, "_")}.plan.json`;
}

/** Where a wave's runs file goes: the `{runs}` of a wave-level command or a hook (#3762). */
export function opWaveRunsPath(spec: Pick<OpWavesSpec, "name">, wave: number): string {
  return `.chant/op-waves/${spec.name}/wave-${wave}/runs.json`;
}

/** Where a wave-level plan command writes its plans: its `{plans}` (#3762). */
export function opWavePlansPath(spec: Pick<OpWavesSpec, "name">, wave: number): string {
  return `.chant/op-waves/${spec.name}/wave-${wave}/plans.json`;
}

export interface RunOpWaveOptions {
  spec: OpWavesSpec;
  specFile: string;
  /** 1-based. */
  wave: number;
  /** Plan and decide only (a wide wave's deciding job). */
  decide?: boolean;
  /**
   * Plan the wave and run its policy hold, and nothing after it (#4926): the
   * wave job's policy step, whose result the forge reports and the wave's
   * evidence job signs `policy:<wave>` from. Exits 0 only when `ci.policy`
   * ran over the wave's plans and denied nothing, 7 when it denied a run, 1
   * when it did not run. Writes the check's claim file under
   * {@link opWaveChecksDir} and no outcome file or run record.
   */
  policyOnly?: boolean;
  /**
   * One of the four jobs of a split wave before merge (#4987,
   * `./op-waves-split.ts`). `plan`: plan the wave and save the plan
   * ({@link OpWaveSavedPlan}), writing nothing to `chant/lifecycle`. `gate`:
   * read the rules at base, check the saved plan against its plan files,
   * and decide the gate on it as a deciding job does. `apply`: apply the
   * saved plan files whose digest the decision holds, as a share job does,
   * and leave the run record in a file. `record`: write those run records
   * to the run ledger. A `step` spec cannot run in phases.
   */
  phase?: OpWavePhase;
  /** Apply this 1-based share of a decided wave, or with `group`, of that job group. */
  share?: number;
  /**
   * Apply this job group's runs of a decided wave (#3914), as a share job
   * does: plan them again and apply those whose plan has not moved.
   */
  group?: string;
  /** Overrides the spec's base. */
  base?: string;
  cwd?: string;
  gates?: GateLedgerPort;
  exec?: OpWaveExec;
  show?: OpWaveShowAtBase;
  now?: string;
  log?: (line: string) => void;
  /** The applied commit, which a `pr-review` gate finds the merged pull request by. Default `git rev-parse HEAD`. */
  head?: string;
  /** The forge's reviews, for a `pr-review` gate. Default: the CI job's forge (`reviewSourceFromEnv`). */
  reviews?: ReviewSource;
  /** The review of the pull request that `head`, the applied commit, came from, which answers `ci.risk.questions` under `holds.risk`. Default: read from the CI job's forge. */
  review?: (head: string) => Promise<PolicyReview>;
  /**
   * Questions the product's own config asks of a wave under `holds.risk`,
   * after `ci.risk.questions`. Called with the base commit the wave's rules
   * are read at: read the config there, so a change can't drop a question it
   * would have to answer. The answers come from `review`, whose agent has to
   * be given the same questions (`reviewAgent`'s `questions`), and are on the
   * risk record: `changeRiskAnswers(result.decision.risk)`, or a hook's
   * `risk`. A malformed question, or an id `ci.risk.questions` has, fails the wave.
   */
  riskQuestions?: (base: string) => readonly ChangeRiskQuestion[] | Promise<readonly ChangeRiskQuestion[]>;
  /** The plans recorded for a pull request's head. Default: read from `chant/lifecycle`. */
  headPlans?: (name: string, head: string) => Promise<HeadPlans | null>;
  /**
   * The change set stored under a digest, for a `pull-request` gate (#4550):
   * the one the pull request's approval names. Default: `_change-sets/` on
   * the local `chant/lifecycle`.
   */
  changeSets?: (digest: string) => Promise<ChangeSetDocument | undefined>;
  /** The signers policy at base, for a `sealed` gate. Default: read from the base commit. */
  trust?: (base: string) => TrustPolicy;
  /** The signers at base, for a sealed override of a policy denial (#3821). Default: `gateSignersAt` from `@intentius/chant/gate-decision`. */
  signers?: (base: string) => GateSigners;
  /** How a gate with a `point` asks it (#3836). Default: `workspaceGatePointAsker` over `cwd`. A tool that bundles chant passes `chantGatePointAsker`. */
  points?: GatePointAsker;
  /**
   * Where the jobs' outcome files are (#4322), from `cwd`: the job reads the
   * earlier waves' (a share job, its deciding job's) at any depth under it,
   * and writes its own there. Default {@link opWaveOutcomeDir}.
   */
  outcomeDir?: string;
  /** The commits after base up to the applied head, for `Requested-by:` trailers (#4333). Default: `git log`. */
  commits?: (base: string, head: string) => { sha: string; message: string }[];
  /**
   * Where the job's run record goes (#4551): one record per job, on every
   * way it ends. Default {@link gitOpWaveRunPort} over `cwd` when `gates` is
   * not given; a caller that passes its own `gates` port passes this too, or
   * the job records no run.
   */
  runs?: OpWaveRunPort;
  /**
   * Where the release records of the runs a `step` applied go (#4615), so
   * `chant components rollback` reads them. Default
   * {@link gitOpWaveReleasePort} over `cwd` when `gates` is not given, as
   * `runs` defaults; `false` writes none. See `./op-waves-release.ts`.
   */
  releases?: OpWaveReleasePort | false;
  /**
   * The replan step (#5345), run once a wave applied when `replanDependents`
   * at base names a run it applied. Answers the line the job logs. Default
   * `replanStep` (`../cli/handlers/replan.ts`), which runs `chant components
   * replan` in the job's process.
   */
  replan?: (input: { cwd: string; env: string; components: string[]; replanDependents: string[] }) => Promise<string>;
  /**
   * The capabilities a spec's `step` plans and applies through (#4545).
   * Default: the project's at `cwd`, as `chant run --components` builds it.
   * A product that runs chant in process passes its own.
   */
  capabilities?: CapabilityRegistry;
  /** How a hold's policy engine and cost estimator run (#4545). Default: spawned in `cwd`. */
  holdExec?: GatePolicyExec;
  /**
   * How the `planWave` and `applyWave` commands run (#4588), when the caller
   * runs them itself, such as `pr-apply --wave-gate` running the component
   * plan-wave and apply-wave steps in its own process. Default: `exec`.
   */
  waveExec?: OpWaveAsyncExec;
  /**
   * The lock grain a `step`'s runs take (#4552). Default: `ci.lockGrain` of
   * the member holding `cwd`, read from the declaration at the wave's base,
   * else each run's lexicon default.
   */
  lockGrain?: LockGrain;
  /**
   * The gate whose rows file (`_locks/rows/<gate>.json`, #4552) a `step`'s
   * runs lease on the resource grain. Default `pr-apply`, the pull-request
   * loop's, so an apply on merge and an apply before merge read one file; a
   * pipeline whose loop names another gate passes it.
   */
  lockGate?: string;
  /** Whether a run holding rows still runs (#4552). Default: the forge's answer, with the lease's age. */
  lockLiveness?: LockLiveness;
  /**
   * How long a wave on the `target` or `repo` grain waits for its rows, in
   * seconds (ruling for ci-products 2026-10-28). Default `CHANT_LOCK_WAIT`,
   * which the waves pipelines set from the job's timeout.
   */
  lockWaitSeconds?: number;
  /** How often a waiting wave reads the rows file again, in ms. Default `CHANT_LOCK_POLL` seconds, else 10 s. */
  lockPollMs?: number;
  /** Overrides the spec's `standDown` (#4581). */
  standDown?: boolean;
  /**
   * The approval of a promotion this wave applies under (#5677): it named the
   * wave's set digest beside those of the stage's other waves. A plan with
   * that digest is approved with no approval at the wave's own gate; one with
   * another digest is refused as moved (exit 4), unless it changes nothing.
   */
  promotion?: { digest: string; approvedBy: string; approvedAt: string };
  /** The digest of the promotion file the job runs under, which the decision records. */
  promotionId?: string;
  /**
   * The ops whose ledgers hold a pull request's approval beside the spec's
   * own (#5677). A stage's waves run under a spec named for the stage, and
   * the pull request was approved under the pipeline's op.
   */
  pullRequestOps?: readonly string[];
  /** How the job finds a newer commit on its branch (#4581). Default: fetch the branch from `origin` ({@link gitOpWaveNewerCommit}). */
  newerCommit?: OpWaveNewerCommitPort;
  /** The repository's default branch, for a spec with `defaultBranch` (#5032). Default {@link opWaveDefaultBranch} of the job's environment. */
  defaultBranch?: string;
  /**
   * Where the job's run events go (#4555), on the run-event contract: a
   * phase `wave-<k>` per wave and a step per run target, settled as the
   * run record says. `chant run wave --events-json` passes its stream.
   */
  events?: RunEventSink;
  /**
   * The OTLP exporter the job's trace goes through (#4555). Default: the
   * process's ({@link activeOtlp}), which is off unless the environment
   * names an endpoint. `false` sends none.
   */
  otlp?: OtlpExporter | false;
  /**
   * After-plan hooks in the job's own process (#4614): each is called once
   * per planned run, in order, after the wave's holds and before the set
   * digest and the gate, with the run's plan digest, `{plan}` and
   * `{planJson}`. Its policy rows deny or hold the run, and its rows and
   * files go on the run record. See `./op-waves-after-plan.ts`.
   */
  afterPlan?: OpWaveAfterPlanHook | readonly OpWaveAfterPlanHook[];
  /**
   * Hooks around each run of a wave with a `step`, in the job's own process
   * (#4842): `beforePlan` gives a run its engine's environment and a check
   * after init, or refuses it; `beforeApply` and `afterApply` run around
   * its apply. See `./op-waves-run-hooks.ts`.
   */
  runHooks?: OpWaveRunHooks | readonly OpWaveRunHooks[];
  /**
   * How the spec's command hooks run (#4614), when they call back into the
   * caller's own process: a product that runs the wave in process and serves
   * its hooks from that process passes an exec that lets the event loop run
   * while a hook does. Default: `exec`, which waits with `spawnSync`.
   */
  hookExec?: OpWaveAsyncExec;
  /**
   * Hooks served in the job's own process (#4994), by the spec hook's
   * `name`: a hook the spec names (read at base) whose name this holds is
   * called with its command's argv and variables in place of running the
   * command, at every moment and in every job that runs it, a split wave's
   * plan, gate and applying jobs included. Its exit code counts as the
   * command's, and its approved re-run after a hold on another gate calls it
   * again. See {@link OpWaveInProcessHook}.
   */
  inProcessHooks?: Readonly<Record<string, OpWaveInProcessHook>>;
  /** The seams of the soak of the wave before this one (#5326): its check reader, what it applied, and the time. Default: the job's own. */
  soak?: OpWaveSoakOptions;
  /**
   * Run this applying job (`share` or `group`) on an op runtime and take its
   * result from the record the machine wrote (`./op-waves-host.ts`). The
   * machine plans its runs again and applies those whose plan digest the
   * decision holds; this process holds no apply identity.
   */
  host?: OpWaveHost;
  /**
   * This job is the one a runtime's machine runs: its run record takes this
   * id and is printed as one JSON line. Default for an applying job: the id
   * in `CHANT_HOSTED_RUN_ID`, which is then taken out of the environment.
   */
  hosted?: { runId: string; print?: (line: string) => void };
}

/** Where an op wave job's run record goes (#4551). */
export interface OpWaveRunPort {
  append(record: OpRunRecordInput): Promise<{ pushWarning?: string } | void>;
}

/** The run ledger on `chant/lifecycle` (#4551): `appendRunRecord`, then a push. Honours `--no-record` through the git layer. */
export function gitOpWaveRunPort(opts?: { cwd?: string }): OpWaveRunPort {
  return {
    async append(record) {
      await appendRunRecord(record, opts);
      // plywood#22 finding 9: a push another writer beat replays on its tip and pushes again; one that never lands throws LifecyclePushLostError.
      const { pushWarning } = await pushLifecycleRebasing(opts);
      return pushWarning ? { pushWarning } : {};
    },
  };
}

export interface RunOpWaveResult {
  /**
   * 0 applied (or decided), 1 a run or a hook failed, 3 waiting for an
   * approval, 4 a plan moved since the decision, 5 the apply applied nothing
   * because another run holds what it changes, 6 the apply stood down for a
   * newer run, 7 the product's policy denied a run and no override counts
   * (5, 6 and 7: #3821), 8 the gate's decision point was answered with an
   * answer it does not pass on (#3836).
   */
  exitCode: number;
  /** Set when the apply applied nothing and stood down or was held by another run (#3821): not a failure. */
  outcome?: OpWaveApplyOutcome;
  /** Set when the apply asked to plan again (#3821); {@link runOpWave} does, so a caller sees it only on a pass that gave up. */
  replan?: { reason?: string };
  /** The newer commit on the branch the apply stood down for (#4581), with `outcome` `stood-down` and exit 6. */
  supersededBy?: { branch: string; commit: string };
  /** The waves a `rest` wave's job ran (#3821), in order, with how each ended. */
  rest?: Array<{ wave: number; exitCode: number; digest?: string }>;
  decision?: OpWaveDecision;
  applied: string[];
  failed: string[];
  /** Runs a share job refused because their plan moved since the decision. */
  moved: string[];
  /**
   * The runs a failure blocked (#4322), each with the run whose failure
   * blocked it: a run of an earlier wave, or one listed before it in this
   * wave. None of them was planned or applied.
   */
  blocked?: Record<string, string>;
  /** The hooks that ran (#3762). */
  hooks: OpWaveHookOutcome[];
  /** Each target the job applied or tried to (#4555): when, how long, and what its capability knew. */
  targets?: Record<string, OpRunWaveTarget>;
  /** Each planned run with policy rows or an after-plan hook's files (#4614), as the run record's `wave.plans`. */
  plans?: Record<string, OpRunWavePlan>;
  /** With `policyOnly` (#4926): the `ci.policy` rows the wave's policy hold gave, in run order. Empty when no policy ran. */
  policyRows?: OpRunPolicyRow[];
  /** A split wave's applying job (#4992): what its record job writes with the token, beside the run record. */
  handoff?: OpWaveSplitHandoff;
  /**
   * An applying job that started a machine: the runtime, the run's id as
   * `chant run log <id>` takes it, how the run ended, and why its record was
   * not taken when it was not. `applied`, `failed`, `moved`, `targets` and
   * `plans` are then the machine's, from its record.
   */
  hosted?: { runtime: string; runId: string; state: string; problem?: string };
  /** Set when the job only checked its decision on a runtime's machine (`./op-waves-machine-check.ts`): it planned and applied nothing, so there is nothing to report. */
  checked?: true;
}

/** What one wave job works with. */
interface WaveContext {
  spec: OpWavesSpec;
  k: number;
  wave: OpWave;
  cwd: string;
  exec: OpWaveExec;
  log: (line: string) => void;
  result: RunOpWaveResult;
  options: RunOpWaveOptions;
  /** How another gate a hook holds the wave on is decided (#3821): the approval mode and base the wave's rules were read at, and whether pending facts carry neverOverMcp. */
  gateRule: { approval: GateApprovalSource; base: string; neverOverMcp: boolean };
  /** On a machine that checks a decision: the approved change sets the deciding job found to cover the wave. */
  covering?: readonly string[];
  /** With a `step` (#4545): each run's plan through it, by target, which its apply hands back. */
  steps?: Map<string, OpWaveStepPlan>;
  /** Each run's environment from the run hooks (#4842), by target, which its plan and its apply run with. */
  runEnv?: Map<string, Record<string, string>>;
  /** The wave's serial section (#4864), made when its runs plan or apply several at once and shared by its plans and applies. */
  serial?: SerialSection;
  /** The plans file's change set (#4551), which a `pull-request` gate checks the pull request's approval against (#4550). */
  changeSetDoc?: ChangeSetDocument;
  /** An after-plan hook's report of the wave's plans (#4842), stored beside the pending fact. */
  report?: string;
  /** The approvals the after-plan hooks settled before the gate (terragucci issue 1303), recorded at it before it is decided. */
  answerApprovals?: OpWaveAnswerApproval[];
  /** The wave's change risk under `holds.risk` (#5325), recorded on the decision. */
  risk?: ChangeRisk;
  /** The approval rules an over risk adds to the wave's gate (#5325). */
  riskQuorum?: GateQuorumRule[];
  /** In a split wave's plan job: the facts its gate job scores. */
  riskFacts?: OpWaveRiskFacts;
}

function planRun(opts: { spec: OpWavesSpec; wave: number; cwd: string; exec: OpWaveExec }, waveName: string, run: OpWaveRun): OpWaveMember {
  const op = run.op ?? opts.spec.op;
  const plan = opWavePlanPath(opts.spec, opts.wave, run.target);
  mkdirSync(dirname(join(opts.cwd, plan)), { recursive: true });
  const code = opts.exec(opWaveArgv(opts.spec.plan!, { op, target: run.target, wave: waveName, plan }), opts.cwd);
  if (code !== 0) throw new Error(`planning ${run.target} exited ${code}`);
  let file: OpWavePlanFile;
  try {
    file = JSON.parse(readFileSync(join(opts.cwd, plan), "utf-8")) as OpWavePlanFile;
  } catch (err) {
    throw new Error(`planning ${run.target} wrote no readable plan file at ${plan}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (typeof file.planDigest !== "string" || file.planDigest === "") {
    throw new Error(`the plan file for ${run.target} (${plan}) has no planDigest`);
  }
  return member(run.target, op, file);
}

/** A plan file's `resources`: a map of address to digest, or nothing. Anything else is a mistake the wave names. */
function resourcesOf(value: unknown, target: string): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "object" || Array.isArray(value) || !Object.values(value).every((d) => typeof d === "string" && d !== "")) {
    throw new Error(`the plan of ${target} has resources ${JSON.stringify(value)}; it is a map of a resource's address to its digest`);
  }
  return Object.fromEntries(Object.entries(value as Record<string, string>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function member(target: string, op: string, file: OpWavePlanFile): OpWaveMember {
  for (const key of ["denied", "held"] as const) {
    const value = file[key] as unknown;
    if (value === undefined) continue;
    const d = value as { rules?: unknown; reason?: unknown } | null;
    if (!d || typeof d !== "object" || !Array.isArray(d.rules) || d.rules.length === 0 || !d.rules.every((r) => typeof r === "string" && r.trim() !== "") || (d.reason !== undefined && typeof d.reason !== "string")) {
      throw new Error(`the plan of ${target} has ${key} ${JSON.stringify(value)}; ${key === "denied" ? "a denial" : "a hold"} is { "rules": ["<rule id>", ...], "reason"?: "<text>" }`);
    }
  }
  return {
    member: target,
    planDigest: file.planDigest,
    op,
    ...(resourcesOf(file.resources, target) ? { resources: resourcesOf(file.resources, target)! } : {}),
    ...(file.destructive === true ? { destructive: true } : {}),
    ...(file.empty === true ? { empty: true } : {}),
    ...(file.denied ? { denied: { rules: file.denied.rules, ...(file.denied.reason ? { reason: file.denied.reason } : {}) } } : {}),
    ...(file.held ? { held: { rules: [...new Set(file.held.rules)].sort(), ...(file.held.reason ? { reason: file.held.reason } : {}) } } : {}),
  };
}

/** Write the `{runs}` file: the runs, with their plans once planned. */
function writeRunsFile(
  at: { spec: OpWavesSpec; k: number; wave: OpWave; cwd: string },
  runs: readonly OpWaveRun[],
  members?: ReadonlyMap<string, OpWaveMember>,
  digest?: string,
  path: string = opWaveRunsPath(at.spec, at.k),
  discover = false,
): string {
  const file: OpWaveRunsFile = {
    wave: at.wave.name,
    number: at.k,
    ...(digest ? { digest } : {}),
    ...(discover ? { discover: true as const } : {}),
    runs: runs.map((run) => {
      const m = members?.get(run.target);
      return {
        target: run.target,
        op: run.op ?? at.spec.op,
        ...(m ? { planDigest: m.planDigest, ...(m.destructive ? { destructive: true } : {}), ...(m.empty ? { empty: true } : {}) } : {}),
      };
    }),
  };
  mkdirSync(dirname(join(at.cwd, path)), { recursive: true });
  writeFileSync(join(at.cwd, path), JSON.stringify(file, null, 2) + "\n");
  return path;
}

/**
 * Plan `runs` of wave `k`: one `plan` call per run, or one `planWave` call
 * for all of them (#3762). A wave plan is written out as each run's plan file
 * too, so a per-run `apply` or hook reads `{plan}` either way.
 */
async function planRuns(at: { spec: OpWavesSpec; k: number; wave: OpWave; cwd: string; exec: OpWaveExec; waveExec?: OpWaveAsyncExec }, runs: readonly OpWaveRun[], discover = false): Promise<PlannedRuns> {
  const { spec, k, wave, cwd, exec } = at;
  if (!spec.planWave) {
    const members = runs.map((run) => planRun({ spec, wave: k, cwd, exec }, wave.name, run));
    // #4545: a plan file's `changeSet` part, which a policy hold reads.
    const parts = new Map(runs.flatMap((run) => {
      const part = partOf(readPlanFileField(join(cwd, opWavePlanPath(spec, k, run.target)), "changeSet"));
      return part ? [[run.target, part] as const] : [];
    }));
    return { members, ...(parts.size > 0 ? { parts } : {}) };
  }
  const runsPath = writeRunsFile(at, runs, undefined, undefined, undefined, discover);
  const plans = opWavePlansPath(spec, k);
  rmSync(join(cwd, plans), { force: true });
  const planArgv = opWaveArgv(spec.planWave, { op: spec.op, wave: wave.name, runs: runsPath, plans });
  const code = at.waveExec ? await at.waveExec(planArgv, cwd) : exec(planArgv, cwd);
  if (code !== 0) throw new Error(`planning wave ${k} (${wave.name}) exited ${code}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(cwd, plans), "utf-8"));
  } catch (err) {
    throw new Error(`planning wave ${k} (${wave.name}) wrote no readable plans file at ${plans}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const entries = Array.isArray(parsed) ? parsed : (parsed as { runs?: unknown } | null)?.runs;
  if (!Array.isArray(entries)) throw new Error(`the plans file of wave ${k} (${plans}) must hold { "runs": [{ "target", "planDigest" }] }`);
  const wanted = new Set(runs.map((r) => r.target));
  const byTarget = new Map<string, OpWavePlanFile>();
  // #3821: a discovering wave's runs are the ones the plans file names.
  const found: OpWaveRun[] = [];
  for (const entry of entries as Array<Partial<OpWavePlanFile & { target: string; op: string }>>) {
    const target = entry?.target;
    if (discover && typeof target === "string" && target !== "" && !byTarget.has(target)) {
      if (entry.op !== undefined && (typeof entry.op !== "string" || entry.op === "")) throw new Error(`the plans file of wave ${k} (${plans}) gives ${target} an op that is not a name`);
      found.push({ target, ...(entry.op && entry.op !== spec.op ? { op: entry.op } : {}) });
      wanted.add(target);
    }
    if (typeof target !== "string" || !wanted.has(target)) {
      throw new Error(`the plans file of wave ${k} (${plans}) plans ${JSON.stringify(target)}, which is not a run it was asked to plan`);
    }
    if (byTarget.has(target)) throw new Error(`the plans file of wave ${k} (${plans}) plans ${target} twice`);
    if (typeof entry.planDigest !== "string" || entry.planDigest === "") throw new Error(`the plans file of wave ${k} (${plans}) has no planDigest for ${target}`);
    byTarget.set(target, entry as OpWavePlanFile);
  }
  const missing = runs.filter((r) => !byTarget.has(r.target)).map((r) => r.target);
  if (missing.length > 0) throw new Error(`the plans file of wave ${k} (${plans}) has no plan for ${missing.join(", ")}`);
  if (discover) runs = found;
  const extras = Array.isArray(parsed) ? undefined : extraMembers((parsed as { members?: unknown }).members, new Set(runs.map((r) => r.target)), `the plans file of wave ${k} (${plans})`);
  const count = Array.isArray(parsed) ? undefined : (parsed as { waves?: unknown }).waves;
  if (count !== undefined && (!Number.isInteger(count) || (count as number) < 0)) throw new Error(`the plans file of wave ${k} (${plans}): \`waves\` must be the number of waves found, a whole number`);
  const pending = Array.isArray(parsed) ? undefined : pendingFields((parsed as { pending?: unknown }).pending, `the plans file of wave ${k} (${plans})`);
  const changeSetDoc = Array.isArray(parsed) ? undefined : (parsed as { changeSet?: unknown }).changeSet;
  if (changeSetDoc !== undefined && (changeSetDoc === null || typeof changeSetDoc !== "object" || Array.isArray(changeSetDoc))) {
    throw new Error(`the plans file of wave ${k} (${plans}): \`changeSet\` must be a change-set document`);
  }
  const parts = new Map(runs.flatMap((run) => {
    const part = partOf((byTarget.get(run.target) as { changeSet?: unknown } | undefined)?.changeSet);
    return part ? [[run.target, part] as const] : [];
  }));
  const members = runs.map((run) => {
    const m = member(run.target, run.op ?? spec.op, byTarget.get(run.target)!);
    const path = join(cwd, opWavePlanPath(spec, k, run.target));
    writeFileSync(path, JSON.stringify({ planDigest: m.planDigest, ...(m.destructive ? { destructive: true } : {}), ...(m.empty ? { empty: true } : {}), ...(m.denied ? { denied: m.denied } : {}), ...(m.held ? { held: m.held } : {}) }) + "\n");
    return m;
  });
  const overriders = Array.isArray(parsed) ? undefined : (parsed as { overriders?: unknown }).overriders;
  const overridersSource = Array.isArray(parsed) ? undefined : (parsed as { overridersSource?: unknown }).overridersSource;
  if (overridersSource !== undefined && (typeof overridersSource !== "string" || overridersSource.trim() === "")) {
    throw new Error(`the plans file of wave ${k} (${plans}): \`overridersSource\` must be a label for where the overriders come from, such as "policy.override in terragucci.yml"`);
  }
  if (overriders !== undefined && (!Array.isArray(overriders) || !overriders.every((o) => typeof o === "string"))) {
    throw new Error(`the plans file of wave ${k} (${plans}): \`overriders\` must be a list of principals`);
  }
  return {
    members,
    ...(parts.size > 0 ? { parts } : {}),
    ...(pending ? { pending } : {}),
    ...(overriders ? { overriders: overriders as string[] } : {}),
    ...(overriders && overridersSource ? { overridersSource: overridersSource as string } : {}),
    ...(extras ? { extras } : {}),
    ...(count !== undefined ? { waves: count as number } : {}),
    ...(changeSetDoc !== undefined ? { changeSet: changeSetDoc as ChangeSetDocument } : {}),
  };
}

/** Which job of the wave this is, as a hook names it. */
function jobKind(options: Pick<RunOpWaveOptions, "decide" | "share" | "group">): "wave" | "decide" | "share" | "group" {
  return options.decide ? "decide" : options.group !== undefined ? "group" : options.share !== undefined ? "share" : "wave";
}

/** A run as a run hook sees it (#4842). */
function runHookRun(at: { spec: OpWavesSpec; k: number; wave: OpWave; cwd: string; options: Pick<RunOpWaveOptions, "decide" | "share" | "group"> }, run: OpWaveRun) {
  return { spec: at.spec.name, op: at.spec.op, wave: at.k, waveName: at.wave.name, job: jobKind(at.options), target: run.target, runOp: run.op ?? at.spec.op, cwd: at.cwd };
}

/**
 * Apply one run through the spec's step (#4545) with the product's run hooks
 * around it (#4842): `beforeApply` first, which can stop it, then the apply
 * with the run's environment, then `afterApply`, whose files go on the
 * result and whose failure fails a run that applied.
 */
async function applyStepRun(ctx: WaveContext, registry: CapabilityRegistry, run: OpWaveRun, plan: OpWaveStepPlan, serial?: SerialSection): Promise<OpWaveStepApply & { files?: string[] }> {
  const { spec, wave, k, options } = ctx;
  const hooks = opWaveRunHookList(options.runHooks);
  const env = ctx.runEnv?.get(run.target);
  const at = { spec, wave, registry, cwd: ctx.cwd, ...(env ? { processEnv: env } : {}), ...(serial ? { serial } : {}) };
  if (hooks.length === 0) return applyOpWaveStep(at, run, plan);
  const planned = { ...runHookRun(ctx, run), planDigest: plan.planDigest, plan: opWavePlanPath(spec, k, run.target), ...(plan.artifact !== undefined ? { artifact: plan.artifact } : {}) };
  const stop = await runOpWaveBeforeApply(hooks, planned);
  if (stop !== undefined) return { outcome: "failed", reason: stop };
  const got = await applyOpWaveStep(at, run, plan);
  const after = await runOpWaveAfterApply(hooks, { ...planned, outcome: got.outcome, ...(got.outcome === "applied" ? { output: got.output } : { reason: got.reason }) });
  const files = after.files.length > 0 ? { files: after.files } : {};
  if (after.failed && got.outcome === "applied") return { outcome: "failed", reason: `applied, and then ${after.failed}`, ...(got.facts ? { facts: got.facts } : {}), ...files };
  if (after.failed) ctx.log(`${run.target}: ${after.failed}`);
  return { ...got, ...files };
}

/**
 * Plan `runs` of wave `k` (#4545): through the spec's `step` when it names
 * one, each run's plan kept on `at.steps` for its apply, else with the
 * commands ({@link planRuns}). With the wave's `parallelism` over 1 the
 * step plans up to that many runs at once (#4864), each with the wave's
 * serial section on its context, and the members, parts and plan files come
 * out as one at a time makes them, in the wave's order.
 */
async function planWaveRuns(
  at: { spec: OpWavesSpec; k: number; wave: OpWave; cwd: string; exec: OpWaveExec; options: Pick<RunOpWaveOptions, "capabilities" | "lockGrain" | "base" | "waveExec" | "runHooks" | "decide" | "share" | "group">; steps?: Map<string, OpWaveStepPlan>; runEnv?: Map<string, Record<string, string>>; serial?: SerialSection },
  runs: readonly OpWaveRun[],
  discover = false,
): Promise<PlannedRuns> {
  const { spec, k, wave, cwd } = at;
  if (!spec.step) return planRuns({ ...at, ...(at.options.waveExec ? { waveExec: at.options.waveExec } : {}) }, runs, discover);
  const registry = await opWaveRegistry(at.options, cwd, at.options.capabilities);
  const base = (at as { gateRule?: { base: string } }).gateRule?.base ?? at.options.base;
  const lockGrain = at.options.lockGrain ?? (await declaredLockGrain(cwd, base));
  // #4613: a step's own policy engine (CrossGuard) reads its packs at the base the wave's rules were read at.
  const policyBase = base && base !== "HEAD" ? base : undefined;
  // #4842: a discovering wave's runs are the ones its step's capability finds for wave k.
  const found = discover ? await discoverOpWaveStepRuns({ spec, wave, k, registry, cwd }) : undefined;
  if (found) runs = found.runs;
  const plans: OpWaveStepPlan[] = [];
  const hooks = opWaveRunHookList(at.options.runHooks);
  const beforePlan = async (run: OpWaveRun): Promise<{ env?: Record<string, string>; afterInit?: () => Promise<void> }> => {
    // #4842: the product's run hooks give the run its environment and a check after init, or refuse it.
    const before = hooks.length > 0 ? await runOpWaveBeforePlan(hooks, runHookRun(at, run)) : {};
    if ("refused" in before) throw new Error(`${run.target} was not planned: ${before.refused}`);
    if (before.env) {
      at.runEnv ??= new Map();
      at.runEnv.set(run.target, before.env);
    }
    return before;
  };
  let together: string | undefined;
  if (wave.together && runs.length > 0) {
    // #4842: one plan of the whole wave, each run's hooks first.
    const own = new Map<string, { env?: Record<string, string>; afterInit?: () => Promise<void> }>();
    for (const run of runs) own.set(run.target, await beforePlan(run));
    const runCtx = (target: string) => {
      const b = own.get(target) ?? {};
      return { ...(b.env ? { processEnv: b.env } : {}), ...(b.afterInit ? { afterInit: b.afterInit } : {}) };
    };
    for (const plan of await planOpWaveStepGroup({ spec, wave, cwd, registry, planPath: (target) => opWavePlanPath(spec, k, target), lockGrain, ...(policyBase ? { policyBase } : {}), runCtx }, runs)) {
      at.steps?.set(plan.target, plan);
      plans.push(plan);
    }
    together = plans[0]?.group?.digest;
  } else {
    const limit = wave.parallelism ?? spec.parallelism ?? 1;
    // #4864: runs that plan beside each other share the wave's serial section, such as a turn at the provider cache for init.
    const serial = limit > 1 && runs.length > 1 ? (at.serial ??= keyedSerial()) : undefined;
    const planOne = async (run: OpWaveRun): Promise<OpWaveStepPlan> => {
      const before = await beforePlan(run);
      return planOpWaveStep({ spec, wave, cwd, registry, planPath: opWavePlanPath(spec, k, run.target), lockGrain, ...(policyBase ? { policyBase } : {}), ...(before.env ? { processEnv: before.env } : {}), ...(before.afterInit ? { afterInit: before.afterInit } : {}), ...(serial ? { serial } : {}) }, run);
    };
    if (!serial) {
      for (const run of runs) {
        const plan = await planOne(run);
        at.steps?.set(run.target, plan);
        plans.push(plan);
      }
    } else {
      // #4864: up to `limit` plans at once, started in the wave's order. A failure starts no more, and the
      // first failing run in the wave's order fails the wave, the one a plan one at a time would have stopped at.
      let stopped = false;
      const got = await mapLimited(runs, limit, async (run): Promise<{ plan: OpWaveStepPlan } | { error: unknown } | undefined> => {
        if (stopped) return undefined;
        try {
          return { plan: await planOne(run) };
        } catch (error) {
          stopped = true;
          return { error };
        }
      });
      const failure = got.find((g) => g !== undefined && "error" in g);
      if (failure && "error" in failure) throw failure.error;
      for (const g of got) {
        if (!g || !("plan" in g)) continue;
        at.steps?.set(g.plan.target, g.plan);
        plans.push(g.plan);
      }
    }
  }
  const members = plans.map((p) => ({
    member: p.target,
    planDigest: p.planDigest,
    ...(p.resources ? { resources: p.resources } : {}),
    op: runs.find((r) => r.target === p.target)?.op ?? spec.op,
    ...(p.destructive ? { destructive: true } : {}),
    ...(p.empty ? { empty: true } : {}),
  }));
  const parts = new Map(plans.flatMap((p) => (p.part ? [[p.target, p.part] as const] : [])));
  const changeSet = opWaveStepChangeSet(plans);
  return {
    members,
    ...(parts.size > 0 ? { parts } : {}),
    ...(changeSet ? { changeSet } : {}),
    // #4842: the capability's digest of the whole wave is a digest member of its own.
    ...(together ? { extras: [{ member: OP_WAVE_TOGETHER_MEMBER, planDigest: together }] } : {}),
    ...(found?.waves !== undefined ? { waves: found.waves } : {}),
  };
}

/**
 * `ci.lockGrain` of the member holding `cwd` (#4552), read at `base`, behind
 * a dynamic import so the wave-job runtime bundle leaves the declaration
 * reader out. Null when none is declared or the declaration cannot be read
 * there: each run then takes its lexicon's default.
 */
async function declaredLockGrain(cwd: string, base: string | undefined): Promise<LockGrain | null> {
  try {
    const { ciLockGrainAt } = await import("../workspace/ci-lock-grain");
    return ciLockGrainAt(cwd, base);
  } catch {
    return null;
  }
}

/**
 * Lease the rows of a wave's runs (#4552), before anything of the wave
 * applies. First the rows its runs on the `target` and `repo` grains wait
 * for (ruling for ci-products 2026-10-28, "Ledger lock"): a stock Pulumi
 * stack's `stack` row, a Terraform root's `root` row, the `repo` row. The
 * wave waits for them in the ledger's queue, oldest commit first, up to
 * `lockWaitSeconds` (`CHANT_LOCK_WAIT`, set from the job's timeout), and at
 * the deadline applies nothing with the `held` outcome, exit 5. Then the rows
 * of its runs on the resource grain, all in one take with no wait: a held row
 * makes the wave apply nothing with the `held` outcome, exit 5, naming the
 * run that holds it. A run whose plan changes nothing takes no row, and
 * outside a git work tree the waiting grains take none.
 */
async function leaseWaveRows(
  options: RunOpWaveOptions,
  ctx: WaveContext,
  runs: readonly OpWaveRun[],
  opts: { noBeat?: boolean } = {},
): Promise<{ release(): Promise<boolean>; held: OpWaveSplitLease[] } | OpWaveApplyOutcome | { failed: string } | undefined> {
  const locks = runs.flatMap((r) => {
    const plan = ctx.steps?.get(r.target);
    return plan?.lock && !plan.empty ? [plan.lock] : [];
  });
  const rows = locks.flatMap((l) => (l.grain === "resource" ? l.rows : []));
  // Outside a git work tree no ledger holds a queue, so a waiting grain takes no row there, as `chant run --components` takes none.
  const queued = locks.flatMap((l) => (l.grain !== "resource" ? (l.queue ?? []) : []));
  const queue = queued.length > 0 && inGitWorkTree(ctx.cwd) ? queued : [];
  if (rows.length === 0 && queue.length === 0) return undefined;
  const { commitTimeOf, leaseLockRows, lockPollMs, lockWaitSeconds } = await import("../lifecycle/resource-lock");
  const { PR_APPLY_GATE } = await import("../pr-loop");
  const gate = options.lockGate ?? PR_APPLY_GATE;
  const label = `wave ${ctx.k} (${ctx.wave.name})`;
  const alive = options.lockLiveness ? { alive: options.lockLiveness } : {};
  const held: LockRowsLease[] = [];
  const releaseAll = async () => {
    let ok = true;
    for (const l of held.reverse()) ok = (await l.release()) && ok;
    return ok;
  };
  const take = async (wanted: typeof rows, wait: boolean): Promise<OpWaveApplyOutcome | { failed: string } | undefined> => {
    if (wanted.length === 0) return undefined;
    let leased: Awaited<ReturnType<typeof leaseLockRows>>;
    try {
      const waitFor = wait
        ? {
            wait: {
              deadline: Date.now() + (options.lockWaitSeconds ?? lockWaitSeconds(process.env)) * 1000,
              pollMs: options.lockPollMs ?? lockPollMs(process.env),
              log: (line: string) => ctx.log(`${label}: ${line}`),
              ...(await commitTimeOf(options.head ?? "HEAD", ctx.cwd).then((t) => (t ? { commitAt: t } : {}))),
            },
          }
        : {};
      // #4992: a split wave's gate job ends before its rows are applied, so its hold carries no heartbeat of its process:
      // the forge's run, the same in its applying and record jobs, keeps it, as a hold from before #4660 is kept.
      leased = await leaseLockRows(gate, wanted, { cwd: ctx.cwd, ...alive, ...waitFor, ...(opts.noBeat ? { beat: () => () => {} } : {}) });
    } catch (err) {
      return { failed: `${label}: could not hold the rows its runs change in ${gate}, so nothing was applied: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (!leased.ok) {
      const first = leased.held[0]?.holder;
      const reason = leased.timedOut ? `LockWaitTimeoutError: ${leased.message}` : leased.message;
      return { outcome: "held", reason, ...(first ? { holder: { run: first.run, ...(first.url ? { url: first.url } : {}) } } : {}) };
    }
    for (const h of leased.tookOver) ctx.log(`${label}: took over the rows of run ${h.run}, which is gone`);
    const waited = leased.waited ? ` after waiting ${leased.waitedSeconds ?? 0}s` : "";
    ctx.log(`${label}: holds ${leased.lease.keys.length} row${leased.lease.keys.length === 1 ? "" : "s"} of ${gate}${waited} while it applies`);
    held.push(leased.lease);
    return undefined;
  };
  for (const [wanted, wait] of [[queue, true], [rows, false]] as const) {
    const stop = await take(wanted, wait);
    if (stop) {
      if (!(await releaseAll())) ctx.log(`${label}: could not let go of the rows it held; the next apply takes them over once this run is gone`);
      return stop;
    }
  }
  return { release: releaseAll, held: held.map((l) => ({ gate: l.gate, run: l.holder.run, keys: [...l.keys] })) };
}

/**
 * The lease of a split wave with a `step` (#4992), in its gate job: the
 * rows its runs wait for and change, taken as {@link leaseWaveRows} takes
 * them before an apply, with no heartbeat, since this job ends before the
 * applying jobs start. The decision names the lease, and the record job
 * lets go of it. A held row ends the wave here with the `held` outcome,
 * exit 5, before the approval is spent.
 */
async function leaseSplitRows(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, recordPath: string): Promise<{ end: RunOpWaveResult } | { release(): Promise<boolean> } | undefined> {
  const lease = await leaseWaveRows(options, ctx, ctx.wave.runs, { noBeat: true });
  if (!lease) return undefined;
  if ("failed" in lease) return { end: failed(ctx, lease.failed) };
  if ("outcome" in lease) {
    ctx.log(`wave ${ctx.k} (${ctx.wave.name}): applied nothing: ${lease.reason}`);
    ctx.result.outcome = lease;
    ctx.result.exitCode = CHANT_EXIT.held;
    writeRecord(recordPath, decision, ctx.result);
    return { end: ctx.result };
  }
  const first = lease.held[0];
  if (first) {
    decision.lease = { gate: first.gate, run: first.run, keys: [...new Set(lease.held.flatMap((h) => h.keys))].sort() };
    ctx.log(`wave ${ctx.k} (${ctx.wave.name}): holds ${decision.lease.keys.length} row${decision.lease.keys.length === 1 ? "" : "s"} of ${first.gate} for its applying jobs, until its record job lets go of them`);
  }
  return lease;
}

/** Let go of the rows a split wave's gate job leased (#4992), as the holder the decision names. */
async function releaseSplitLease(cwd: string, lease: OpWaveSplitLease, k: number, log: (line: string) => void): Promise<void> {
  const { releaseLockRows } = await import("../lifecycle/resource-lock");
  if (await releaseLockRows(lease.gate, lease.keys, lease.run, { cwd })) log(`wave ${k}: let go of the ${lease.keys.length} row${lease.keys.length === 1 ? "" : "s"} of ${lease.gate} its gate job held`);
  else log(`wave ${k}: could not let go of the rows its gate job held on ${lease.gate}; the next apply takes them over once this run is gone`);
}

function inGitWorkTree(cwd: string): boolean {
  try {
    return execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim() === "true";
  } catch {
    return false;
  }
}

/** A wave's cost hold over its plans (#4545): each changing run priced, the sum against `approveAbove`. */
function costVerdictOf(
  hold: NonNullable<OpWaveHolds["cost"]>,
  spec: OpWavesSpec,
  k: number,
  members: readonly OpWaveMember[],
  steps: ReadonlyMap<string, OpWaveStepPlan> | undefined,
  cwd: string,
  exec?: GatePolicyExec,
  runEnv?: ReadonlyMap<string, Record<string, string>>,
) {
  return opWaveCostVerdict(hold, waveCostsOf(hold, spec, k, members, steps, cwd, exec, runEnv));
}

/** Each run's estimate under a wave's cost hold (#4545), with the environment its run hooks gave it (#5433). */
function waveCostsOf(
  hold: NonNullable<OpWaveHolds["cost"]>,
  spec: OpWavesSpec,
  k: number,
  members: readonly OpWaveMember[],
  steps: ReadonlyMap<string, OpWaveStepPlan> | undefined,
  cwd: string,
  exec?: GatePolicyExec,
  runEnv?: ReadonlyMap<string, Record<string, string>>,
): OpWaveRunCost[] {
  const runs = members.map((m) => {
    const env = runEnv?.get(m.member);
    return { target: m.member, plan: opWavePlanPath(spec, k, m.member), artifact: steps?.get(m.member)?.artifact, empty: m.empty === true, ...(env ? { env } : {}) };
  });
  return opWaveCosts(hold, runs, cwd, exec);
}

/** What a wave's plans give its change risk (#5325). A split wave's plan job hands them to its gate job, which scores them with the review. */
export interface OpWaveRiskFacts {
  changeSet: Pick<ChangeSetDocument, "members" | "entries">;
  destructive?: string[];
  environments?: string[];
  /** The runs whose plan gave no change set to score. */
  unread: string[];
}

/** The facts of a wave's plans: the runs' change-set parts, the engine's destructive classes and the stage's environment. */
function waveRiskFacts(ctx: WaveContext, members: readonly OpWaveMember[], parts: ReadonlyMap<string, ChangeSetPart> | undefined): OpWaveRiskFacts {
  const read = members.map((m) => parts?.get(m.member) ?? ctx.steps?.get(m.member)?.part).filter((p): p is ChangeSetPart => p !== undefined);
  const unread = members.filter((m) => m.empty !== true && !parts?.has(m.member) && !ctx.steps?.get(m.member)?.part).map((m) => m.member);
  const destructive = [...new Set(members.flatMap((m) => ctx.steps?.get(m.member)?.destructiveClasses ?? []))].sort();
  const env = ctx.spec.labels?.Env;
  return { changeSet: { members: read.map((p) => p.member), entries: read.flatMap((p) => p.entries) }, ...(destructive.length ? { destructive } : {}), ...(env ? { environments: [env] } : {}), unread };
}

/**
 * The change risk of a wave's plans (#5325, `../change-risk.ts`): their
 * facts, and when `ci.risk` at base has questions, the pull request's review
 * and its answers. Over its threshold, or with a run whose change set it
 * cannot read, the wave waits: the hold lines say why. It never lets a wave
 * through. The record, the quorum and the log line go on the job.
 */
async function waveRiskOf(ctx: WaveContext, settings: NonNullable<OpWaveHolds["risk"]>, facts: OpWaveRiskFacts, base: string): Promise<{ record: ChangeRisk; holds: string[] }> {
  const { k, wave, cwd, log } = ctx;
  const { prLoopRiskAt, reviewRiskFact } = await import("../components/pr-risk");
  const own = prLoopRiskAt(cwd, base).settings?.questions ?? [];
  const questions = ctx.options.riskQuestions ? joinRiskQuestions(own, await ctx.options.riskQuestions(base)) : own;
  const review = questions.length > 0 ? await waveReviewOf(ctx) : undefined;
  if (review && !review.found) log(`wave ${k} (${wave.name}): risk: ${review.reason ?? "no review was found"}, so its questions have no answer`);
  const { unread, ...scored } = facts;
  const record = scoreChangeRisk({ ...scored, ...(review ? { review: reviewRiskFact(review) } : {}) }, { ...settings, ...(questions.length > 0 ? { questions } : {}) });
  const holds: string[] = [];
  if (record.over) holds.push(`risk ${record.score.toFixed(2)} (${record.level}): ${record.overBy.join("; ")}`);
  if (unread.length > 0) holds.push(`risk: the plans of ${unread.join(", ")} gave no change set to score`);
  ctx.risk = record;
  ctx.riskQuorum = changeRiskQuorum(record, settings);
  log(`wave ${k} (${wave.name}): risk ${record.score.toFixed(2)} (${record.level})${record.over ? `, ${record.overBy.join("; ")}` : ""}`);
  return { record, holds };
}

/**
 * The review of the pull request a wave applies: the one a before-merge run
 * names, else the merged one that produced the applied commit. A split
 * wave's plan job holds no token, so its gate job reads the review. A job
 * that cannot read one finds none, and each question then has no answer.
 */
async function waveReviewOf(ctx: WaveContext): Promise<PolicyReview> {
  const { options, cwd } = ctx;
  const none = (reason: string): PolicyReview => ({ found: false, risk: "unknown", head: null, reason });
  if (options.phase === "plan") return none("the gate job reads the review");
  const head = options.head ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    if (options.review) return await options.review(head);
    const { detectForge } = await import("../pr-forge");
    const kind = detectForge();
    if (!kind) return none("this run is in no forge's job, so no review was read");
    const { forgeFromJobEnv } = await import("../pr-forge-job");
    const { policyReviewOf } = await import("../components/pr-policy");
    const { REVIEW_AUTHOR_ENV, REVIEW_TOKEN_ENV } = await import("../ci-review-read");
    const token = process.env[REVIEW_TOKEN_ENV];
    const forge = forgeFromJobEnv(kind, token ? { ...process.env, CHANT_FORGE_TOKEN: token } : process.env);
    const author = process.env[REVIEW_AUTHOR_ENV];
    const named = Number((await import("./before-merge")).beforeMergeRunFromEnv().pr);
    return await policyReviewOf(forge, Number.isInteger(named) && named > 0 ? named : await forge.pullRequestFor(head), author ? { author } : {});
  } catch (err) {
    return none(`the pull request's review could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Run a wave's holds over its plans (#4545): the policy marks each run it
 * denies or holds (the gate then settles them as a product's plan file
 * would), and the cost adds its digest member and, over its amount, a hold.
 * `failed` when the policy cannot run, or a run gave it no change set.
 */
async function runWaveHolds(
  ctx: WaveContext,
  holds: OpWaveHolds | undefined,
  members: OpWaveMember[],
  parts: ReadonlyMap<string, ChangeSetPart> | undefined,
  base: string,
): Promise<{ holds: string[]; extras: WaveMember[]; rows: Map<string, OpRunPolicyRow>; policySource?: ResolvedGatePolicySource } | { failed: string }> {
  const { spec, k, wave, cwd, log, options } = ctx;
  // #4614: each run's ci.policy row, which the after-plan hooks and the run record read.
  const out: { holds: string[]; extras: WaveMember[]; rows: Map<string, OpRunPolicyRow>; policySource?: ResolvedGatePolicySource } = { holds: [], extras: [], rows: new Map<string, OpRunPolicyRow>() };
  if (!holds) return out;
  // #5325: the wave's change set is scored once, before the policy, so each run's policy reads it as input.risk.
  let risk: { record: ChangeRisk; holds: string[] } | undefined;
  if (holds.risk) {
    const facts = waveRiskFacts(ctx, members, parts);
    try {
      risk = await waveRiskOf(ctx, holds.risk, facts, base);
    } catch (err) {
      return { failed: `wave ${k} (${wave.name}): ${err instanceof Error ? err.message : String(err)}, so nothing in it was applied` };
    }
    // A split wave's gate job scores the facts again with the pull request's review, and holds the wave on that score.
    if (options.phase === "plan") ctx.riskFacts = facts;
    else out.holds.push(...risk.holds);
  }
  // #5334: the wave is priced once, before the policy, so each run's policy reads the estimate as input.cost.
  const costs = holds.cost ? waveCostsOf(holds.cost, spec, k, members, ctx.steps, cwd, options.holdExec, ctx.runEnv) : undefined;
  if (holds.policy) {
    const missing = members.filter((m) => !parts?.has(m.member)).map((m) => m.member);
    if (missing.length > 0) return { failed: `wave ${k} (${wave.name}): holds.policy reads each run's change set, and the plans of ${missing.join(", ")} gave none, so nothing in it was applied` };
    let head = options.head;
    if (!head) {
      try {
        head = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
      } catch {
        head = "";
      }
    }
    let got: Awaited<ReturnType<typeof opWavePolicyVerdicts>>;
    try {
      got = await opWavePolicyVerdicts({ spec, gate: opWaveGateName(spec, k), env: spec.labels?.Env ?? wave.name, base, head, cwd, ...(options.holdExec ? { exec: options.holdExec } : {}) }, parts!, holds.cost && costs ? opWaveCostEstimate(holds.cost, costs) : undefined, risk?.record);
    } catch (err) {
      return { failed: `wave ${k} (${wave.name}): ${err instanceof Error ? err.message : String(err)}, so nothing in it was applied` };
    }
    if ("note" in got) log(`wave ${k} (${wave.name}): ${got.note}`);
    else {
      if (got.source) {
        out.policySource = got.source;
        log(`wave ${k} (${wave.name}): ci.policy read from ${got.source.repo}@${got.source.ref} at commit ${got.source.commit}`);
      }
      for (const m of members) {
        const v = got.verdicts.get(m.member);
        if (v && v.result !== "error") {
          const rules = v.result === "held" ? v.holds : v.result === "denied" ? v.rules : [];
          out.rows.set(m.member, { source: "ci.policy", result: v.result, rules, ...(v.reason ? { reason: v.reason } : {}) });
        }
        if (!v || v.result === "passed") continue;
        if (v.result === "error") return { failed: `wave ${k} (${wave.name}): the policy did not run on ${m.member} (${v.reason ?? "no answer"}), so nothing in it was applied` };
        if (v.result === "denied") m.denied = { rules: v.rules, ...(v.reason ? { reason: v.reason } : {}) };
        else m.held = { rules: v.holds, ...(v.reason ? { reason: v.reason } : {}) };
      }
    }
  }
  if (holds.cost) {
    const verdict = opWaveCostVerdict(holds.cost, costs ?? []);
    out.extras.push(verdict.member);
    log(`wave ${k} (${wave.name}): cost ${verdict.monthlyDelta >= 0 ? "+" : ""}${verdict.monthlyDelta.toFixed(2)} ${verdict.currency} a month${verdict.unestimated.length ? `, ${verdict.unestimated.length} run${verdict.unestimated.length === 1 ? "" : "s"} not priced` : ""}`);
    if (verdict.hold) out.holds.push(verdict.hold);
  }
  return out;
}

/** The job's after-plan hooks (#4614), as a list. */
function afterPlanHooks(options: RunOpWaveOptions): readonly OpWaveAfterPlanHook[] {
  const given = options.afterPlan;
  if (given === undefined) return [];
  return Array.isArray(given) ? (given as readonly OpWaveAfterPlanHook[]) : [given as OpWaveAfterPlanHook];
}

/**
 * Run the after-plan hooks in the job's process over a wave's plans (#4614),
 * fold their policy rows into each run's denial and hold, and put each run's
 * rows and files on the result for the run record. With no hook, the rows
 * chant's `holds.policy` gave still go on the result.
 */
async function runAfterPlan(
  ctx: WaveContext,
  members: OpWaveMember[],
  parts: ReadonlyMap<string, ChangeSetPart> | undefined,
  policyRows: ReadonlyMap<string, OpRunPolicyRow>,
): Promise<{ failed?: string; holds: string[]; wave?: OpWaveAfterPlanWaveOutcome }> {
  const { spec, k, wave, cwd, options, result } = ctx;
  const hooks = afterPlanHooks(options);
  const job: OpWaveAfterPlanRun["job"] = options.decide ? "decide" : options.group !== undefined ? "group" : options.share !== undefined ? "share" : "wave";
  const runs: OpWaveAfterPlanRun[] = members.map((m) => {
    const plan = opWavePlanPath(spec, k, m.member);
    const step = ctx.steps?.get(m.member);
    const planJson = runPlanJson(ctx, m.member, plan);
    const part = parts?.get(m.member) ?? step?.part;
    const row = policyRows.get(m.member);
    return {
      spec: spec.name,
      op: spec.op,
      wave: k,
      waveName: wave.name,
      job,
      target: m.member,
      runOp: m.op,
      planDigest: m.planDigest,
      plan,
      ...(planJson ? { planJson } : {}),
      ...(step?.artifact !== undefined ? { artifact: step.artifact } : {}),
      ...(part ? { changeSet: part } : {}),
      empty: m.empty === true,
      destructive: m.destructive === true,
      policy: row ? [row] : [],
      // #5422: the wave's change risk, a copy per run so a hook cannot change the record the decision keeps.
      ...(ctx.risk ? { risk: structuredClone(ctx.risk) } : {}),
      cwd,
    };
  });
  const out = hooks.length > 0 && runs.length > 0 ? await runOpWaveAfterPlanHooks(hooks, runs, ctx.log) : undefined;
  if (out) result.hooks.push(...out.outcomes);
  const plans: Record<string, OpRunWavePlan> = { ...(result.plans ?? {}) };
  for (const m of members) {
    const mine = out?.runs.get(m.member);
    const chant = policyRows.get(m.member);
    const rows = [...(chant ? [chant] : []), ...(mine?.policy ?? [])];
    if (mine?.policy.length) {
      const folded = foldPolicyRows(mine.policy, { ...(m.denied ? { denied: m.denied } : {}), ...(m.held ? { held: m.held } : {}) });
      if (folded.denied) m.denied = folded.denied;
      if (folded.held) m.held = folded.held;
    }
    if (mine?.overriders) m.overriders = mine.overriders;
    if (rows.length === 0 && !mine?.files.length) continue;
    plans[m.member] = { planDigest: m.planDigest, ...(rows.length ? { policy: rows } : {}), ...(mine?.files.length ? { files: [...mine.files] } : {}) };
  }
  if (Object.keys(plans).length > 0) result.plans = plans;
  return { ...(out?.failed ? { failed: out.failed } : {}), holds: out?.holds ?? [], ...(out ? { wave: out.wave } : {}) };
}

/** One field of a plan file, or undefined when the file or the field is missing. */
function readPlanFileField(path: string, field: string): unknown {
  try {
    return (JSON.parse(readFileSync(path, "utf-8")) as Record<string, unknown>)[field];
  } catch {
    return undefined;
  }
}

/** A plan file's change-set part (#4545), when it gives one of the right shape. */
function partOf(value: unknown): ChangeSetPart | undefined {
  const p = value as Partial<ChangeSetPart> | undefined;
  return p && typeof p === "object" && p.member && typeof p.member.member === "string" && Array.isArray(p.entries) ? (p as ChangeSetPart) : undefined;
}

/** What planning a wave's runs gave: each run's plan, and the product's pending-fact fields (#3821). */
interface PlannedRuns {
  members: OpWaveMember[];
  /** Each run's change-set part, by target, when its plan gave one (#4545): what a policy hold reads. */
  parts?: Map<string, ChangeSetPart>;
  pending?: Record<string, unknown>;
  /** The plans file's overriders (#3821). */
  overriders?: string[];
  /** A label for where those overriders come from, used in refusals (#3848). */
  overridersSource?: string;
  /** Digest members that are not runs, such as the wave's cost (#3821). */
  extras?: WaveMember[];
  /** The change-set document the plans file gave (#4551). */
  changeSet?: ChangeSetDocument;
  /** How many waves the product found (#3821), for a `rest` wave. */
  waves?: number;
}

/** A plans file's `members` (#3821): digest members that are no run, each named once and by no run's target. */
function extraMembers(value: unknown, targets: ReadonlySet<string>, where: string): WaveMember[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error(`${where}: \`members\` must be a list of { "member", "planDigest" }`);
  const seen = new Set<string>();
  const out: WaveMember[] = [];
  for (const m of value as Array<Partial<WaveMember>>) {
    if (!m || typeof m.member !== "string" || m.member === "" || typeof m.planDigest !== "string" || m.planDigest === "") throw new Error(`${where}: each of \`members\` needs a member and a planDigest`);
    if (targets.has(m.member)) throw new Error(`${where}: member ${m.member} is also a run's target; a digest member that is no run needs a name of its own`);
    if (seen.has(m.member)) throw new Error(`${where}: names member ${m.member} twice`);
    seen.add(m.member);
    out.push({ member: m.member, planDigest: m.planDigest });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * A wave's set digest (#3821): {@link waveSetDigest} over its runs' plans,
 * or under `digest.over: "changing"` over the runs whose plan is not empty,
 * falling back to every run when all of them are empty. `extras`, the plans
 * file's members that are no run (a cost), are always in it.
 */
export function opWaveSetDigest(spec: Pick<OpWavesSpec, "digest">, members: ReadonlyArray<WaveMember & { empty?: boolean }>, extras: readonly WaveMember[] = []): string {
  return waveSetDigest(waveDigestMembers(members, { ...(spec.digest?.over ? { over: spec.digest.over } : {}), extras }));
}

/** What one moment's hooks came to. */
interface HooksOutcome {
  /** Set when a hook with `onFailure: fail` failed; the hooks after it did not run. */
  failed?: string;
  /** The `onFailure: approve` hooks that failed. */
  holds: string[];
  /** A hook held the wave on another gate that nobody approved yet (#3821): the wave waits. */
  waitingOn?: OpWaveHeldOn;
}

const placeOf = (ctx: WaveContext): HookPlace => ({ name: ctx.spec.name, op: ctx.spec.op, waveName: ctx.wave.name, k: ctx.k, cwd: ctx.cwd, exec: ctx.exec, log: ctx.log });

const hookRuns = (ctx: WaveContext, runs: readonly OpWaveRun[], members?: ReadonlyMap<string, OpWaveMember>): OpWaveHookRun[] =>
  runs.map((run) => {
    const { spec, k } = ctx;
    const m = members?.get(run.target);
    if (!m) return { target: run.target, op: run.op ?? spec.op };
    const plan = opWavePlanPath(spec, k, run.target);
    // #4614: the engine's plan document, from the step's artifact or the plan file's.
    const planJson = runPlanJson(ctx, run.target, plan);
    return { target: run.target, op: run.op ?? spec.op, plan, planDigest: m.planDigest, ...(planJson ? { planJson } : {}) };
  });

/** The engine's plan document a run's plan names (#4614): the step's artifact, else the plan file's `artifact`. */
function runPlanJson(ctx: Pick<WaveContext, "cwd" | "steps">, target: string, plan: string): string | undefined {
  const artifact = ctx.steps?.get(target)?.artifact ?? readPlanFileField(join(ctx.cwd, plan), "artifact");
  return planJsonOf(artifact, ctx.cwd);
}

/**
 * Run one moment's hooks in the wave job (#3762), recording each outcome on
 * the result. A hook that held the wave on another gate (#3821) has that
 * gate settled here: approved, the hook runs again with
 * `CHANT_HOLD_APPROVED`; otherwise the wave waits on it. The re-run passes,
 * or holds the wave on a further gate (#3847), settled the same way, up to
 * {@link OP_WAVE_MAX_CHAINED_HOLDS} gates per hook call.
 */
async function runHooks(
  ctx: WaveContext,
  moment: OpWaveHookMoment,
  hooks: readonly OpWaveHook[] | undefined,
  runs: readonly OpWaveRun[],
  members?: ReadonlyMap<string, OpWaveMember>,
  digest?: string,
  extraEnv: Record<string, string> = {},
): Promise<HooksOutcome> {
  if (!hooks || hooks.length === 0) return { holds: [] };
  const runsPath = writeRunsFile(ctx, runs, members, digest);
  const own = ctx.options.inProcessHooks;
  // #4994: a hook the job's process serves runs in it; the other hooks run as before, through hookExec or exec.
  const hookExec = ctx.options.hookExec ?? (own ? (argv: string[], cwd: string, env?: Record<string, string>) => Promise.resolve(ctx.exec(argv, cwd, env)) : undefined);
  const out = hookExec
    ? await runHookListAsync({ ...placeOf(ctx), exec: hookExec, ...(own ? { inProcess: own } : {}) }, moment, hooks, hookRuns(ctx, runs, members), runsPath, extraEnv)
    : runHookList(placeOf(ctx), moment, hooks, hookRuns(ctx, runs, members), runsPath, extraEnv);
  ctx.result.hooks.push(...out.outcomes);
  const back: HooksOutcome = { holds: out.holds, ...(out.failed ? { failed: out.failed } : {}) };
  if (out.failed) return back;
  for (const first of out.otherGates) {
    // #3847: an approved re-run may hold the wave on a further gate (a second state migration that plans against the first one's states), settled in turn.
    let hold = first;
    const approved: OpWaveHeldOnApproval[] = [];
    for (;;) {
      const held = await settleOtherGate(ctx, hold, runs);
      if (held.status === "waiting") {
        if (approved.length > 0) held.after = approved;
        back.waitingOn ??= held;
        break;
      }
      const now: OpWaveHeldOnApproval = { op: held.op, gate: held.gate, digest: held.digest, approvedBy: held.approvedBy!, approvedAt: held.approvedAt! };
      approved.push(now);
      const target = hold.target ? { target: hold.target } : {};
      const approvedEnv: Record<string, string> = {
        ...hold.env,
        CHANT_HOLD_APPROVED: JSON.stringify(now),
        // Every hold this hook call was approved through so far, oldest first (#3847).
        CHANT_HOLDS_APPROVED: JSON.stringify(approved),
      };
      const holdPath = join(ctx.cwd, hold.env.CHANT_HOLD!);
      rmSync(holdPath, { force: true });
      // #4623: a hold that asks chant to record its gate is spent here, before the re-run acts under the approval.
      let spent: AppliedGateRecord | undefined;
      let finishedAt: string | undefined;
      // #4994: the gate job of an earlier run of this head spent the approval for this re-run; the gate job after this
      // plan job writes the finished line, from what the re-run leaves at CHANT_HOLD_FINISHED.
      const spentEarlier = hold.request.record && ctx.options.phase === "plan" ? held.spentForRerun : undefined;
      if (spentEarlier) {
        spent = spentEarlier;
        const finishedRel = holdFinishedPath(hold.env.CHANT_HOLD!);
        finishedAt = join(ctx.cwd, finishedRel);
        rmSync(finishedAt, { force: true });
        approvedEnv.CHANT_HOLD_FINISHED = finishedRel;
      } else if (hold.request.record && noTokenPhase(ctx.options)) {
        // #4992: the approval is spent before the re-run acts under it, and a job with no write token cannot spend it.
        ctx.result.hooks.push({ moment, name: hold.name, ...target, exit: 1, outcome: "failed" });
        back.failed = `${hold.label}: ${held.approvedBy} approved ${held.op} / ${held.gate}, and the hold asks chant to record the gate, which spends the approval before the hook runs again; this ${ctx.options.phase} job of a split wave holds no write token, so it cannot spend it and the hook did not run again`;
        ctx.log(back.failed);
        return back;
      } else if (hold.request.record) {
        const got = await spendHeldGate(ctx, hold, now);
        if ("failed" in got) {
          ctx.result.hooks.push({ moment, name: hold.name, ...target, exit: 1, outcome: "failed" });
          back.failed = got.failed;
          ctx.log(back.failed);
          return back;
        }
        spent = got.record;
        const finishedRel = holdFinishedPath(hold.env.CHANT_HOLD!);
        finishedAt = join(ctx.cwd, finishedRel);
        rmSync(finishedAt, { force: true });
        approvedEnv.CHANT_HOLD_FINISHED = finishedRel;
      }
      let code: number;
      try {
        // #4994: an in-process hook runs again in this process, as it ran the first time.
        const again = inProcessHookOf(own, hold.name);
        code = again
          ? await again({ name: hold.name, moment: hold.moment, ...(hold.target ? { target: hold.target } : {}), argv: hold.argv, cwd: ctx.cwd, env: approvedEnv })
          : hookExec ? await hookExec(hold.argv, ctx.cwd, approvedEnv) : ctx.exec(hold.argv, ctx.cwd, approvedEnv);
      } catch (err) {
        ctx.log(`${hold.label} did not run: ${err instanceof Error ? err.message : String(err)}`);
        code = 127;
      }
      if (spent && finishedAt && spentEarlier) handHoldFinished(ctx, hold, spent, readHoldFinished(finishedAt, ctx.log, hold.label), code);
      else if (spent && finishedAt) await finishHeldGate(ctx, hold, spent, readHoldFinished(finishedAt, ctx.log, hold.label), code);
      if (code === 0) {
        ctx.result.hooks.push({ moment, name: hold.name, ...target, exit: code, outcome: "passed" });
        ctx.log(`${hold.label}: ${held.approvedBy} approved ${held.op} / ${held.gate} at ${held.digest}, and the hook ran again and passed`);
        break;
      }
      const next = readHoldRequest(holdPath, ctx.log, hold.label);
      const problem = !next
        ? `${hold.label} exited ${code} after ${held.approvedBy} approved ${held.gate}`
        : approved.some((a) => a.op === (next.op ?? ctx.spec.name) && a.gate === next.gate && a.digest === next.digest)
          ? `${hold.label} exited ${code} after ${held.approvedBy} approved ${held.gate}, and holds the wave again on ${next.op ?? ctx.spec.name} / ${next.gate} at ${next.digest}, which is already approved`
          : approved.length >= OP_WAVE_MAX_CHAINED_HOLDS
            ? `${hold.label} held the wave on ${approved.length} gates in turn and asks for one more; a hook call holds on at most ${OP_WAVE_MAX_CHAINED_HOLDS}`
            : undefined;
      if (problem) {
        ctx.result.hooks.push({ moment, name: hold.name, ...target, exit: code, outcome: "failed" });
        back.failed = problem;
        ctx.log(back.failed);
        return back;
      }
      ctx.result.hooks.push({ moment, name: hold.name, ...target, exit: code, outcome: "held" });
      ctx.log(`${hold.label}: ${held.approvedBy} approved ${held.op} / ${held.gate}; the hook ran again, exited ${code} and holds wave ${ctx.k} (${ctx.wave.name}) on gate ${next!.op ?? ctx.spec.name} / ${next!.gate}, digest ${next!.digest}`);
      hold = { ...hold, request: next! };
    }
  }
  return back;
}

/**
 * The hooks that run before a job plans (#4288): `before-observe`, then
 * `before-plan`. A failure or a hold on another gate in the first ends it
 * there; the holds of both add up.
 */
async function runBeforePlanHooks(ctx: WaveContext, hooks: Partial<Record<OpWaveHookMoment, OpWaveHook[]>> | undefined, runs: readonly OpWaveRun[]): Promise<HooksOutcome> {
  const observe = await runHooks(ctx, "before-observe", hooks?.["before-observe"], runs);
  if (observe.failed || observe.waitingOn) return observe;
  const plan = await runHooks(ctx, "before-plan", hooks?.["before-plan"], runs);
  return { ...plan, holds: [...observe.holds, ...plan.holds] };
}

/** How many gates one hook call holds a wave on in turn (#3847): the first hold and the holds its approved re-runs ask for. */
export const OP_WAVE_MAX_CHAINED_HOLDS = 10;

/**
 * The gate ledger a wave decides by: the job's port, its `identity.gates`
 * rule read at the wave's base (#3841), and the signers at base as a second
 * rule when `approval` is `sealed`.
 */
async function gatePort(options: RunOpWaveOptions, cwd: string, gate: string, approval: GateApprovalSource, base: string): Promise<{ ledger: GateLedgerPort; port: GateLedgerPort }> {
  const ledger = options.gates ?? gitGateLedgerPort({ cwd });
  // #5488: with no commit before this one there is no declaration at base. The rule is not read from the working tree, which is the change itself.
  const atBase = (g: string) => (isEmptyBase(base) ? Promise.resolve(null) : (ledger.approvalRule?.(g, { base }) ?? Promise.resolve(null)));
  // #5508: why the rule the change names is not read, at the same base.
  const notice = ledger.approvalRuleNotice ? { approvalRuleNotice: (g: string) => ledger.approvalRuleNotice!(g, { base }) } : {};
  if (approval !== "sealed") return { ledger, port: ledger.approvalRule ? { ...ledger, approvalRule: atBase, ...notice } : ledger };
  // #3684: only an approval sealed by a signer listed at base counts.
  const review = await import("./gate-review");
  const sealed = review.sealedApprovalRule(gate, (options.trust ?? ((b) => review.trustPolicyAt(cwd, b)))(base));
  return {
    ledger,
    port: {
      ...ledger,
      ...notice,
      async approvalRule(g) {
        const own = await atBase(g);
        return g === gate ? review.bothRules(own, sealed) : own;
      },
    },
  };
}

/** Log that the gate is judged without the `identity.gates` entry the change adds (#5508). A read that fails logs nothing: the line is advice. */
async function logRuleNotice(port: GateLedgerPort, log: (line: string) => void, label: string, gate: string): Promise<void> {
  const notice = await port.approvalRuleNotice?.(gate).catch(() => null);
  if (notice) log(`${label}: ${notice.message}`);
}

/** Log each approval of the digest a rule did not count (#3841), so a wait says why. */
/**
 * The `wave` a wave's pending facts carry (#5480): its number and name, the
 * spec, and the environment it applies to, the spec's `labels.Env` else the
 * wave's name, as a wave's step reads it. `pendingApprovals` finds the facts
 * of an environment by it. A plans file's `pending` may not set `wave`
 * (`OP_WAVE_PENDING_RESERVED`).
 */
function pendingWaveOf(spec: OpWavesSpec, k: number, wave: OpWave): PendingGateWave {
  return { number: k, name: wave.name, op: spec.name, environment: spec.labels?.Env ?? wave.name };
}

function logRefused(log: (line: string) => void, label: string, check: GateCheck): void {
  if (check.satisfied) return;
  for (const { resolution: r, reason } of check.refused ?? []) log(`${label}: the approval by ${r.resolvedBy} at ${r.timestamp} does not count: ${reason}`);
}

/**
 * Spend a held gate's approval before the hook runs again under it (#4623),
 * when the hold asked chant to `record` the gate: an applied line in
 * `_gates/<op>/applied.jsonl`, as a gated request's (#4551). A digest that
 * already applied under this gate does not apply again, and a line that did
 * not reach the remote stops the re-run, so two jobs never act on one
 * approval.
 */
async function spendHeldGate(ctx: WaveContext, hold: OtherGateHold, approval: OpWaveHeldOnApproval): Promise<{ record: AppliedGateRecord } | { failed: string }> {
  const { k, wave, cwd, options } = ctx;
  const port = options.gates ?? gitGateLedgerPort({ cwd });
  const label = `${approval.op} / ${approval.gate}`;
  try {
    if (!port.appendApplied) throw new Error("this gate ledger cannot record an applied approval");
    const prior = ((await port.readApplied?.(approval.op)) ?? []).filter((a) => a.gate === approval.gate && samePlanDigest(a.planDigest, approval.digest)).at(-1);
    if (prior) return { failed: `${hold.label}: ${label} at ${approval.digest} applied already under the approval by ${prior.approvedBy} (${prior.timestamp}); a held request applies once, so the hook did not run again` };
    const commit = typeof hold.request.pending?.commit === "string" ? hold.request.pending.commit : undefined;
    const runId = ciRunIdFromEnv();
    const record: AppliedGateRecord = {
      version: 1,
      kind: "applied",
      op: approval.op,
      gate: approval.gate,
      planDigest: approval.digest,
      approvedAt: approval.approvedAt,
      approvedBy: approval.approvedBy,
      timestamp: options.now ?? new Date().toISOString(),
      wave: { number: k, name: wave.name },
      ...(runId ? { runId } : {}),
      ...(commit ? { commit } : {}),
    };
    requireSpendPushed(await port.appendApplied(record));
    ctx.log(`${hold.label}: ${label} applies under the approval by ${record.approvedBy} at ${record.approvedAt}, which is now spent`);
    return { record };
  } catch (err) {
    return { failed: `${hold.label}: could not record that ${label} applies under the approval by ${approval.approvedBy}, so the hook did not run again: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/**
 * Write the finished line of a held gate the hook ran again under (#4623):
 * how it ended, from the hook's `CHANT_HOLD_FINISHED` file, else from its
 * exit code, with the file's detail. A line that is not written is logged;
 * the work under the approval is done either way.
 */
async function finishHeldGate(ctx: WaveContext, hold: OtherGateHold, spent: AppliedGateRecord, wrote: OpWaveHoldFinished | undefined, code: number): Promise<void> {
  const port = ctx.options.gates ?? gitGateLedgerPort({ cwd: ctx.cwd });
  const record: FinishedGateRecord = {
    version: 1,
    kind: "finished",
    op: spent.op,
    gate: spent.gate,
    planDigest: spent.planDigest,
    applied: spent.timestamp,
    result: wrote?.result ?? (code === 0 ? "applied" : "failed"),
    timestamp: ctx.options.now ?? new Date().toISOString(),
    ...(wrote?.detail ? { detail: wrote.detail } : {}),
  };
  try {
    if (!port.appendFinished) throw new Error("this gate ledger keeps no finished lines");
    const pushed = await port.appendFinished(record);
    if (!pushed.pushed && pushed.pushWarning && !isLifecycleLocalNote(pushed.pushWarning)) ctx.log(`${hold.label}: the finished line of ${spent.op} / ${spent.gate} was written and not pushed: ${pushed.pushWarning}`);
  } catch (err) {
    ctx.log(`${hold.label}: the finished line of ${spent.op} / ${spent.gate} was not written: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Settle a hold on another gate (#3821): an approval of that gate and digest
 * under the wave's approval mode (`pr-review` counts the ledger alone, since
 * no review planned that digest), else a pending fact for it.
 */
async function settleOtherGate(ctx: WaveContext, hold: OtherGateHold, runs: readonly OpWaveRun[]): Promise<OpWaveHeldOn> {
  const { spec, k, wave, log } = ctx;
  const rules = ctx.gateRule;
  const op = hold.request.op ?? spec.name;
  const mode: GateApprovalSource = rules.approval === "sealed" ? "sealed" : "ledger";
  const { port } = await gatePort(ctx.options, ctx.cwd, hold.request.gate, mode, rules.base);
  const neverOverMcp = rules.neverOverMcp;
  const now = ctx.options.now ?? new Date().toISOString();
  // #4992: a split wave's plan and apply jobs hold no write token. They read the other gate and, while it waits, leave its
  // pending fact and the file the request carries to the gate or record job, which records them (recordDeferredHold).
  const deferring = noTokenPhase(ctx.options);
  // #4623: the file the request carries, stored once before the pending fact, which names its SHA-256.
  const attachment = hold.request.attachment;
  if (attachment !== undefined && !deferring) await storeHoldAttachment(port, op, hold.request.digest, attachment, `${op} / ${hold.request.gate}: the file ${hold.label} attached`, log);
  const proof = attachment !== undefined ? { proof: `sha256:${createHash("sha256").update(attachment).digest("hex")}` } : {};
  const input: GateCheckInput = {
    op,
    gate: hold.request.gate,
    planDigest: hold.request.digest,
    description: hold.request.description ?? `wave ${k} (${wave.name}) of ${spec.name} is held on it by ${hold.label}`,
    now,
    // #3839: the wave a hold belongs to, as a field, whatever the hook's own description says.
    fields: { ...hold.request.pending, ...proof, approvalMode: rules.approval, wave: pendingWaveOf(spec, k, wave), heldBy: { hook: hold.name, moment: hold.moment, ...(hold.target ? { target: hold.target } : {}) } },
    ...(neverOverMcp ? { neverOverMcp: true } : {}),
  };
  const check = await evaluateGate(deferring ? readOnlyGatePort(port) : port, input);
  const base = { op, gate: hold.request.gate, digest: hold.request.digest, hook: hold.label };
  logRefused(log, `${op} / ${hold.request.gate}`, check);
  // #4574: a per-run hook's hold names its run; else the wave's target, as the wave's own gate does.
  const target = hold.target ?? waveApproveTarget(wave.name, runs.map((r) => r.target));
  const approve = approveCommand(op, hold.request.gate, undefined, hold.request.digest, mode === "sealed", target);
  // #4994: a split wave's plan job cannot spend the approval a `record` hold needs spent before its hook runs again.
  const spendLater = deferring && hold.request.record === true && ctx.options.phase === "plan";
  if (spendLater) {
    // The gate job of an earlier run of this commit spent the approval for this very re-run, and no finished line names it yet.
    const spent = await spentForRerun(port, op, hold.request.gate, hold.request.digest, waveHeadOf(ctx.options, ctx.cwd));
    if (spent) {
      log(`${hold.label}: the approval by ${spent.approvedBy} of ${op} / ${hold.request.gate} at ${hold.request.digest} was spent at ${spent.timestamp} for this re-run of the hook, so it runs again under it`);
      return { ...base, status: "approved", approvedBy: spent.approvedBy, approvedAt: spent.approvedAt, spentForRerun: spent };
    }
  }
  if (check.satisfied && spendLater) {
    const head = waveHeadOf(ctx.options, ctx.cwd);
    log(`wave ${k} (${wave.name}): ${check.resolution.resolvedBy} approved ${op} / ${hold.request.gate} at ${hold.request.digest}, and ${hold.label} asks chant to record the gate, which spends the approval before the hook runs again; this plan job holds no write token, so the gate job spends it and the wave waits until it runs again from its plan job, where the hook runs again under it`);
    return {
      ...base,
      status: "waiting",
      approve,
      recorded: false,
      deferred: { input, mode, base: rules.base, ...(attachment !== undefined ? { attachment } : {}), spend: { approvedBy: check.resolution.resolvedBy, approvedAt: check.resolution.timestamp, ...(head ? { head } : {}) } },
    };
  }
  if (check.satisfied) return { ...base, status: "approved", approvedBy: check.resolution.resolvedBy, approvedAt: check.resolution.timestamp };
  log(`wave ${k} (${wave.name}) waits on ${op} / ${hold.request.gate}, which ${hold.label} holds it on: nobody approved ${hold.request.digest}. Approve: ${approve}`);
  if (deferring) {
    log(`wave ${k} (${wave.name}): this job holds no write token, so the ${ctx.options.phase === "plan" ? "gate" : "record"} job records the pending fact of ${op} / ${hold.request.gate}`);
    return { ...base, status: "waiting", approve, recorded: false, deferred: { input, mode, base: rules.base, ...(attachment !== undefined ? { attachment } : {}) }, ...(check.mismatch ? { mismatch: check.mismatch } : {}) };
  }
  return {
    ...base,
    status: "waiting",
    approve,
    waitingSince: check.pending.timestamp,
    recorded: check.recorded,
    ...(check.mismatch ? { mismatch: check.mismatch } : {}),
  };
}

/** The commit a wave job runs (#4994): `options.head`, a split wave's decided head, else the checkout's HEAD; undefined outside a git checkout. */
function waveHeadOf(options: Pick<RunOpWaveOptions, "head">, cwd: string): string | undefined {
  if (options.head) return options.head;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The applied line a split wave's gate job wrote for a re-run of a held
 * hook at `head` (#4994), when no finished line names it yet; else
 * undefined. A port that cannot read finished lines gives none, so no
 * approval is used twice.
 */
async function spentForRerun(port: GateLedgerPort, op: string, gate: string, digest: string, head: string | undefined): Promise<AppliedGateRecord | undefined> {
  if (!head || !port.readApplied || !port.readFinished) return undefined;
  const line = (await port.readApplied(op)).filter((a) => a.gate === gate && samePlanDigest(a.planDigest, digest)).at(-1);
  if (!line || line.rerun?.head !== head) return undefined;
  return finishedApply(await port.readFinished(op), line) ? undefined : line;
}

/** The finished lines a split wave's plan job leaves its gate job to write (#4994), by the job's options. */
const handedFinished = new WeakMap<RunOpWaveOptions, OpWaveHandedFinished[]>();

/**
 * A held hook's re-run in a split wave's plan job under an approval an
 * earlier gate job spent (#4994): how it ended, which the gate job after
 * this plan job writes as the finished line.
 */
export interface OpWaveHandedFinished {
  hook: string;
  /** The applied line the re-run ran under. */
  applied: Pick<AppliedGateRecord, "op" | "gate" | "planDigest" | "timestamp" | "rerun">;
  result: "applied" | "failed";
  detail?: Record<string, string | number | boolean>;
}

/** Keep a re-run's end for the gate job (#4994), in the saved plan. */
function handHoldFinished(ctx: WaveContext, hold: OtherGateHold, spent: AppliedGateRecord, wrote: OpWaveHoldFinished | undefined, code: number): void {
  const list = handedFinished.get(ctx.options) ?? [];
  list.push({
    hook: hold.label,
    applied: { op: spent.op, gate: spent.gate, planDigest: spent.planDigest, timestamp: spent.timestamp, ...(spent.rerun ? { rerun: spent.rerun } : {}) },
    result: wrote?.result ?? (code === 0 ? "applied" : "failed"),
    ...(wrote?.detail ? { detail: wrote.detail } : {}),
  });
  handedFinished.set(ctx.options, list);
}

/**
 * Write the finished lines a split wave's plan job handed on (#4994), with
 * the token: each for an applied line the ledger holds, spent for a re-run
 * at this job's head and not finished yet. The plan job ran the change's
 * code, so a line it names that is not one of those is left out.
 */
async function writeHandedFinished(options: RunOpWaveOptions, cwd: string, handed: readonly OpWaveHandedFinished[] | undefined, log: (line: string) => void): Promise<void> {
  if (!handed?.length) return;
  const port = options.gates ?? gitGateLedgerPort({ cwd });
  const head = waveHeadOf(options, cwd);
  for (const h of handed) {
    const where = `${h.applied.op} / ${h.applied.gate}`;
    try {
      if (!port.appendFinished || !port.readApplied || !port.readFinished) throw new Error("this gate ledger keeps no finished lines");
      const line = (await port.readApplied(h.applied.op)).find((a) => a.gate === h.applied.gate && samePlanDigest(a.planDigest, h.applied.planDigest) && a.timestamp === h.applied.timestamp);
      if (!line || !head || line.rerun?.head !== head) {
        log(`${h.hook}: the plan job says it ran again under ${where} applied at ${h.applied.timestamp}, which the ledger holds no re-run of this commit for, so no finished line is written`);
        continue;
      }
      if (finishedApply(await port.readFinished(h.applied.op), line)) continue;
      const record: FinishedGateRecord = {
        version: 1,
        kind: "finished",
        op: line.op,
        gate: line.gate,
        planDigest: line.planDigest,
        applied: line.timestamp,
        result: h.result,
        timestamp: options.now ?? new Date().toISOString(),
        ...(h.detail ? { detail: h.detail } : {}),
      };
      const pushed = await port.appendFinished(record);
      if (!pushed.pushed && pushed.pushWarning && !isLifecycleLocalNote(pushed.pushWarning)) log(`${h.hook}: the finished line of ${where} was written and not pushed: ${pushed.pushWarning}`);
      log(`${h.hook}: wrote the finished line of ${where} (${h.result}) for the plan job's re-run`);
    } catch (err) {
      log(`${h.hook}: the finished line of ${where} was not written: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/**
 * Spend the approval a split wave's plan job found for a `record` hold
 * (#4994), with the token, under this job's rules at base: the gate is read
 * again, and still approved, an applied line bound to this job's head is
 * written for the hook's re-run in the next run's plan job. Not approved
 * any more, the hold is recorded as waiting (`recordDeferredHold`). A digest
 * already applied under the gate is not spent again.
 */
async function spendDeferredHold(
  options: RunOpWaveOptions,
  ctx: WaveContext,
  heldOn: OpWaveHeldOn,
  log: (line: string) => void,
): Promise<{ heldOn: OpWaveHeldOn } | { failed: string }> {
  const deferred = heldOn.deferred!;
  const rule = ctx.gateRule;
  const mode: GateApprovalSource = rule.approval === "sealed" ? "sealed" : "ledger";
  const { port } = await gatePort(options, ctx.cwd, deferred.input.gate, mode, rule.base);
  const where = `${deferred.input.op} / ${deferred.input.gate}`;
  const digest = deferred.input.planDigest!;
  // A re-run this commit's earlier gate job spent the approval for, which the plan job did not take up: the wave waits for it.
  const pending = await spentForRerun(port, deferred.input.op, deferred.input.gate, digest, waveHeadOf(options, ctx.cwd));
  if (pending) {
    log(`${heldOn.hook}: the approval of ${where} at ${digest} is already spent for a re-run of the hook; the wave waits until it runs again from its plan job`);
    const { deferred: _d, ...rest } = heldOn;
    return { heldOn: { ...rest, approvedBy: pending.approvedBy, approvedAt: pending.approvedAt, spentForRerun: pending } };
  }
  const check = await evaluateGate(readOnlyGatePort(port), { ...deferred.input, now: options.now ?? new Date().toISOString(), ...(rule.neverOverMcp || deferred.input.neverOverMcp ? { neverOverMcp: true } : {}) });
  if (!check.satisfied) {
    log(`${heldOn.hook}: ${where} is not approved under this job's rules, so its approval is not spent`);
    const { spend: _s, ...waiting } = deferred;
    return { heldOn: await recordDeferredHold(options, ctx.cwd, { ...heldOn, deferred: waiting }, rule, log) };
  }
  const head = waveHeadOf(options, ctx.cwd);
  if (!head) return { failed: `${heldOn.hook}: this job cannot tell which commit the wave runs, so it does not spend the approval of ${where} for the hook's re-run` };
  if (deferred.spend?.head && deferred.spend.head !== head) return { failed: `${heldOn.hook}: the plan job ran at ${deferred.spend.head.slice(0, 12)} and this job at ${head.slice(0, 12)}, so the approval of ${where} is not spent` };
  try {
    if (!port.appendApplied || !port.readApplied) throw new Error("this gate ledger cannot record an applied approval");
    const prior = (await port.readApplied(deferred.input.op)).filter((a) => a.gate === deferred.input.gate && samePlanDigest(a.planDigest, digest)).at(-1);
    if (prior) return { failed: `${heldOn.hook}: ${where} at ${digest} applied already under the approval by ${prior.approvedBy} (${prior.timestamp}); a held request applies once, so it is not spent again` };
    const commit = typeof deferred.input.fields?.commit === "string" ? deferred.input.fields.commit : undefined;
    const runId = ciRunIdFromEnv();
    const record: AppliedGateRecord = {
      version: 1,
      kind: "applied",
      op: deferred.input.op,
      gate: deferred.input.gate,
      planDigest: digest,
      approvedAt: check.resolution.timestamp,
      approvedBy: check.resolution.resolvedBy,
      timestamp: options.now ?? new Date().toISOString(),
      wave: { number: ctx.k, name: ctx.wave.name },
      ...(runId ? { runId } : {}),
      ...(commit ? { commit } : {}),
      rerun: { head },
    };
    requireSpendPushed(await port.appendApplied(record));
    log(`${heldOn.hook}: ${where} applies under the approval by ${record.approvedBy} at ${record.approvedAt}, which is now spent for the hook's re-run at ${head.slice(0, 12)}; run the wave again, and its plan job runs the hook again under it`);
    const { deferred: _d, ...rest } = heldOn;
    return { heldOn: { ...rest, approvedBy: record.approvedBy, approvedAt: record.approvedAt, spentForRerun: record } };
  } catch (err) {
    return { failed: `${heldOn.hook}: could not record that ${where} applies under the approval by ${check.resolution.resolvedBy}: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Whether a split wave's job holds no write token (#4992): its plan and applying jobs run the change's code. */
function noTokenPhase(options: Pick<RunOpWaveOptions, "phase">): boolean {
  return options.phase === "plan" || options.phase === "apply";
}

/** Store the file a held request carries (#4623). A file not stored is logged; the pending fact still names its SHA-256. */
async function storeHoldAttachment(port: GateLedgerPort, op: string, digest: string, attachment: string, what: string, log: (line: string) => void): Promise<void> {
  try {
    if (!port.storeRequestAttachment) throw new Error("this gate ledger keeps no request files");
    await port.storeRequestAttachment(op, digest, attachment);
  } catch (err) {
    log(`${what} was not stored beside the pending fact: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * The gate ledger as a job with no write token reads it (#4992): every read
 * the port has, and a pending fact that is never written. `evaluateGate`
 * then says whether the gate is approved, and the fact it would have
 * recorded goes to a job that can write it.
 */
function readOnlyGatePort(port: GateLedgerPort): GateLedgerPort {
  const { appendResolution: _r, appendApplied: _a, appendFinished: _f, storeRequestAttachment: _s, writeCheckpoint: _c, ...reads } = port;
  return {
    ...reads,
    async appendPending(input) {
      return { record: { version: 1, kind: "pending", ...input } as PendingGateRecord, pushed: false, pushWarning: "not recorded: this job holds no write token" };
    },
  };
}

/**
 * Record a hold on another gate that a split wave's plan or apply job left
 * (#4992): the file its request carries and the gate's pending fact, with
 * the token, as that job would have without the split. Returns the hold as
 * the decision records it. A gate approved since the plan or apply job read
 * it is said so: the wave waits all the same, and running it again from its
 * plan job goes on under the approval.
 */
async function recordDeferredHold(
  options: RunOpWaveOptions,
  cwd: string,
  heldOn: OpWaveHeldOn,
  rule: { approval: GateApprovalSource; base: string; neverOverMcp: boolean },
  log: (line: string) => void,
): Promise<OpWaveHeldOn> {
  const deferred = heldOn.deferred;
  if (!deferred) return heldOn;
  const { deferred: _d, ...rest } = heldOn;
  // The approval mode, the base and neverOverMcp are this job's own, read at base, whatever the job that left the hold said.
  const mode: GateApprovalSource = rule.approval === "sealed" ? "sealed" : "ledger";
  const { port } = await gatePort(options, cwd, deferred.input.gate, mode, rule.base);
  const where = `${deferred.input.op} / ${deferred.input.gate}`;
  if (deferred.attachment !== undefined) await storeHoldAttachment(port, deferred.input.op, deferred.input.planDigest!, deferred.attachment, `${where}: the file ${heldOn.hook} attached`, log);
  const check = await evaluateGate(port, { ...deferred.input, now: options.now ?? new Date().toISOString(), ...(rule.neverOverMcp || deferred.input.neverOverMcp ? { neverOverMcp: true } : {}) });
  if (check.satisfied) {
    log(`${where} was approved by ${check.resolution.resolvedBy} after the job that ${heldOn.hook} ran in read it; the wave waits all the same, and goes on when it runs again from its plan job`);
    return rest;
  }
  log(`${where}: ${check.recorded ? "recorded the pending fact" : "the pending fact stands"} that ${heldOn.hook} holds wave ${options.wave} on`);
  return { ...rest, waitingSince: check.pending.timestamp, recorded: check.recorded };
}

/**
 * Read the hooks file chant hands an apply command (#3804): the one at
 * `path`, by default `CHANT_HOOKS`. Null when there is none, as for an apply
 * that a wave job did not start.
 */
export function readOpWaveHooksFile(path: string | undefined = process.env.CHANT_HOOKS, cwd: string = process.cwd()): OpWaveHooksFile | null {
  if (!path) return null;
  const at = isAbsolute(path) ? path : join(cwd, path);
  let parsed: OpWaveHooksFile;
  try {
    parsed = JSON.parse(readFileSync(at, "utf-8")) as OpWaveHooksFile;
  } catch (err) {
    throw new Error(`the hooks file ${path} cannot be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (parsed?.version !== 1 || !Array.isArray(parsed.runs) || typeof parsed.hooks !== "object") throw new Error(`${path} is not an Op waves hooks file (version 1)`);
  return parsed;
}

/**
 * Run one moment's hooks from a hooks file (#3804): what an apply command
 * calls under its own lock, `before-apply` right before it changes anything
 * and `after-apply` once it has, when the spec's `hooks.apply.runBy` at base
 * is `apply`. Also what a product's apply outside the waves calls, with a
 * file from {@link opWaveHooksAtBase}. A moment the file has no hooks for
 * runs nothing and proceeds, so an apply can call it whoever runs the hooks.
 *
 * Each call adds its outcomes to the file's `result` (`CHANT_HOOKS_RESULT`),
 * which chant reads back after the apply exits: the outcomes join the wave's
 * result and decision record, and a hold makes the wave wait for, or find,
 * an approval of its digest. `skip: "<reason>"` runs nothing and records the
 * moment as skipped with the reason (#3811), for an apply that changes nothing:
 * chant counts the moment as handled. A skip without a reason throws. `exec` runs one hook; inject it to run a hook
 * in process or to keep its output.
 */
export function runOpWaveApplyHooks(file: OpWaveHooksFile, moment: OpWaveHookMoment, options: RunOpWaveApplyHooksOptions = {}): OpWaveApplyHooksRun {
  const cwd = options.cwd ?? process.cwd();
  const log = options.log ?? ((line: string) => console.error(line));
  let run: OpWaveApplyHooksRun;
  if (options.skip !== undefined) {
    const reason = options.skip.trim();
    if (!reason) throw new Error(`skipping the ${moment} hooks needs a reason (skip: "nothing to apply")`);
    log(`${moment} hooks skipped: ${reason}`);
    run = { moment, outcomes: [{ moment, name: "skip", exit: 0, outcome: "skipped", reason }], held: [], proceed: true };
  } else if (file.refused) {
    log(`${file.refused}, so none of the ${moment} hooks run and the apply does not go on`);
    run = { moment, outcomes: [], held: [file.refused], proceed: false };
  } else {
    const place: HookPlace = { name: file.opWaves, op: file.op, waveName: file.wave, k: file.number, cwd, exec: options.exec ?? spawnExec, log };
    const out = runHookList(place, moment, file.hooks[moment], file.runs, file.runsFile);
    // A hold on another gate (#3821) is settled only by the wave job; under the apply's lock it stops the apply.
    const others = out.otherGates.map((o) => `${o.label} on ${o.request.op ?? file.opWaves} / ${o.request.gate}`);
    run = {
      moment,
      outcomes: out.outcomes,
      ...(out.failed ? { failed: out.failed } : {}),
      held: [...out.holds, ...others],
      proceed: !out.failed && others.length === 0 && (out.holds.length === 0 || file.approved),
    };
  }
  if (file.result) {
    const at = isAbsolute(file.result) ? file.result : join(cwd, file.result);
    let prior: OpWaveHooksResult = { version: 1, moments: [], outcomes: [] };
    if (existsSync(at)) {
      try {
        prior = JSON.parse(readFileSync(at, "utf-8")) as OpWaveHooksResult;
      } catch {
        // A result file that cannot be read is started again.
      }
    }
    const next: OpWaveHooksResult = { version: 1, moments: [...prior.moments, moment], outcomes: [...prior.outcomes, ...run.outcomes] };
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, JSON.stringify(next, null, 2) + "\n");
  }
  return run;
}

/**
 * The hooks of wave `wave` read at base, for an apply outside the waves
 * (#3804): a product's own `apply <env>` that runs the same Op as the wave
 * does, and the same hooks. All four moments are in the file; the apply runs
 * the ones it has a stage for with {@link runOpWaveApplyHooks}. Nothing is
 * approved: a held hook stops the apply. The wave or the file missing at
 * base has no hooks, as in a wave job.
 */
export function opWaveHooksAtBase(options: {
  specFile: string;
  wave: string;
  /** The runs this apply applies. Default: the wave's runs in the working tree's spec. */
  runs?: ReadonlyArray<{ target: string; op?: string }>;
  /** Default: the spec's `base`, else `HEAD^1`. */
  base?: string;
  cwd?: string;
  show?: OpWaveShowAtBase;
}): OpWaveHooksFile {
  const cwd = options.cwd ?? process.cwd();
  const spec = parseOpWavesSpec(readFileSync(isAbsolute(options.specFile) ? options.specFile : join(cwd, options.specFile), "utf-8"), options.specFile);
  const k = spec.waves.findIndex((w) => w.name === options.wave) + 1;
  const rules = readOpWavePolicy(options.specFile, options.wave, options.base ?? spec.base ?? "HEAD^1", cwd, options.show);
  const runs = (options.runs ?? spec.waves[k - 1]?.runs ?? []).map((r) => ({ target: r.target, op: r.op ?? spec.op }));
  const runsFile = `.chant/op-waves/${spec.name}/${options.wave.replace(/[^A-Za-z0-9._-]/g, "_")}.runs.json`;
  const runsBody: OpWaveRunsFile = { wave: options.wave, number: k, runs };
  mkdirSync(dirname(join(cwd, runsFile)), { recursive: true });
  writeFileSync(join(cwd, runsFile), JSON.stringify(runsBody, null, 2) + "\n");
  const hooks = Object.fromEntries(Object.entries(rules.hooks).filter(([, list]) => list.length > 0));
  return {
    version: 1,
    opWaves: spec.name,
    op: spec.op,
    wave: options.wave,
    number: k,
    base: rules.base,
    approved: false,
    runBy: "apply",
    runs,
    runsFile,
    hooks,
    outcomes: [],
    ...(rules.hooksRefused ? { refused: rules.hooksRefused } : {}),
  };
}

/** Whether `policy` lets a wave with these members through without an approval. */
export function opWaveNeedsApproval(policy: OpWaveGatePolicy, members: readonly OpWaveMember[]): boolean {
  if (policy === "never") return false;
  if (members.every((m) => m.empty === true)) return false;
  if (policy === "on-destructive") return members.some((m) => m.destructive === true);
  return true;
}

/** Log when the change's hooks are not the ones at base, which are the ones that run. */
function noteHooksAtBase(ctx: WaveContext, rules: OpWaveBaseRules): void {
  const { hooks: atBase, base } = rules;
  const own = opWaveHooksAt(ctx.spec, ctx.wave.name);
  if (JSON.stringify(own) !== JSON.stringify(atBase) || opWaveApplyHooksRunBy(ctx.spec, ctx.wave.name) !== rules.applyHooksRunBy) {
    ctx.log(`wave ${ctx.k} (${ctx.wave.name}): its hooks are read at ${base.slice(0, 12)}, and this change's differ; the ones at base run`);
  }
}

/**
 * Plan, decide and apply one wave, or one part of a wide wave: the wave
 * engine's loop (`runWaveLoop`, #3766) over this module's steps. An apply
 * that comes back `replan` plans the wave again (#3821), at most
 * {@link OP_WAVE_MAX_REPLANS} times; a `rest` wave goes on through the waves
 * its plan command found.
 */
export async function runOpWave(options: RunOpWaveOptions): Promise<RunOpWaveResult> {
  assertOpWavesSpec(options.spec);
  if (options.phase !== undefined) {
    // #4987: a split wave's plan and gate jobs are its deciding job, in two; the record job writes the applying jobs' records.
    const wrong = opWavePhaseProblem(options);
    if (wrong) throw new Error(`Op waves "${options.spec.name}": ${wrong}`);
    if (options.phase === "record") return runOpWaveRecordPhase(options);
    if (options.phase === "plan" || options.phase === "gate") options = { ...options, decide: true };
  }
  const afterPlanWrong = opWaveAfterPlanProblems(options.afterPlan);
  if (afterPlanWrong.length > 0) throw new Error(`Op waves "${options.spec.name}": ${afterPlanWrong.join("; ")}`);
  const runHooksWrong = opWaveRunHooksProblems(options.runHooks);
  if (runHooksWrong.length > 0) throw new Error(`Op waves "${options.spec.name}": ${runHooksWrong.join("; ")}`);
  // #4926: the policy step applies nothing, so it keeps no run record and no outcome file.
  if (options.policyOnly) return runOpWavePolicyOnly(options);
  const applying = options.share !== undefined || options.group !== undefined;
  const check = hostedOpWaveCheckFromEnv();
  if (check) {
    delete process.env[HOSTED_CHECK_ENV];
    if (!applying) throw new Error(`Op waves "${options.spec.name}": a machine checks the decision of a share's or a job group's job, and this is wave ${options.wave}'s own`);
    return checkHostedOpWave(options, check);
  }
  if (options.host &&(!applying || (options.phase !== undefined && options.phase !== "apply"))) {
    throw new Error(`Op waves "${options.spec.name}": only a share's or a job group's job applies on a runtime; wave ${options.wave}'s ${options.phase ?? (options.decide ? "deciding" : "whole-wave")} job runs here`);
  }
  if (applying && (options.phase === undefined || options.phase === "apply") && !options.host && !options.hosted && process.env[HOSTED_RUN_ID_ENV]) {
    // Taken out of the environment first: a command of the wave that runs chant again starts a run of its own.
    options = { ...options, hosted: { runId: process.env[HOSTED_RUN_ID_ENV]! } };
    delete process.env[HOSTED_RUN_ID_ENV];
  }
  const runtime = opWaveAt(options.spec, options.wave)?.runtime;
  if (runtime && !options.decide && !options.host && !options.hosted) {
    throw new Error(
      `Op waves "${options.spec.name}": wave ${options.wave} applies on the ${runtime.name} runtime, and this job was given none, so it applies nothing. ` +
        (applying ? `Run it with --on ${runtime.name}, as a rendered pipeline does.` : "Run its deciding job (--decide), then its applying jobs."),
    );
  }
  // #4551: one run record per job, on every way the job ends.
  const started = new Date().toISOString();
  // #4555: the job's run events and its trace, when a reader or an exporter wants them.
  const events = await openOpWaveEvents(options);
  if (events) jobEvents.set(options, events);
  events?.start();
  let result: RunOpWaveResult;
  try {
    result = await runOpWaveJob(options);
  } catch (err) {
    const { lost, ...record } = await recordOpWaveRun(options, started, { error: err });
    printHostedRecord(options, record, lost);
    await closeOpWaveEvents(options, events, record);
    throw err;
  }
  const { lost, ...record } = await recordOpWaveRun(options, started, { result });
  printHostedRecord(options, record, lost, result.handoff);
  await closeOpWaveEvents(options, events, record, result);
  // plywood#22 finding 9: a run record that never reached the remote fails a job that would have passed.
  if (lost !== undefined && result.exitCode === CHANT_EXIT.done) result.exitCode = CHANT_EXIT.failed;
  return result;
}

/** On a runtime's machine: the job's record as one JSON line, which the forge job waiting for the run reads. */
function printHostedRecord(options: RunOpWaveOptions, record: OpRunRecordInput, lost: string | undefined, handoff?: OpWaveSplitHandoff): void {
  if (!options.hosted) return;
  // A record that never reached the remote fails the job here, so it says so there too.
  const wave = record.wave && lost !== undefined && record.wave.exitCode === CHANT_EXIT.done ? { ...record.wave, exitCode: CHANT_EXIT.failed } : record.wave;
  (options.hosted.print ?? ((line: string) => void process.stdout.write(`${line}\n`)))(JSON.stringify({ version: 1, ...record, id: options.hosted.runId, ...(wave ? { wave } : {}), ...(handoff ? { handoff } : {}) }));
}

/**
 * On a runtime's machine, before it holds an identity or runs the change's
 * code: check the decision it was handed against the ledger it fetched. The
 * checkout here is the target branch's. A refusal is printed as the job's
 * record, with exit 3 or 4, for the forge job waiting for the run.
 */
async function checkHostedOpWave(options: RunOpWaveOptions, at: { runId: string; commit: string }): Promise<RunOpWaveResult> {
  const { spec, wave: k } = options;
  const cwd = options.cwd ?? process.cwd();
  const log = options.log ?? ((line: string) => console.error(line));
  const started = new Date().toISOString();
  const result: RunOpWaveResult = { exitCode: CHANT_EXIT.done, applied: [], failed: [], moved: [], hooks: [], checked: true };
  const decision = JSON.parse(readFileSync(join(cwd, opWaveRecordPath(spec, k)), "utf-8")) as OpWaveDecision;
  result.decision = decision;
  const refused = await refusalOnMachine(options, decision, at.commit, cwd);
  if (!refused) {
    log(`wave ${k}: the decision for ${decision.digest} is the one recorded for ${at.commit.slice(0, 12)}${decision.status === "approved" ? `, approved by ${decision.approvedBy}` : ""}`);
    return result;
  }
  log(`wave ${k}: this machine applies nothing: ${refused.reason}`);
  result.exitCode = refused.exitCode;
  const record = opWaveRunRecord(options, { started, ended: new Date().toISOString(), gitSha: at.commit }, { result });
  if (record.failure) record.failure.reason = refused.reason;
  printHostedRecord({ ...options, hosted: { runId: at.runId, ...(options.hosted?.print ? { print: options.hosted.print } : {}) } }, record, undefined);
  return result;
}

async function refusalOnMachine(options: RunOpWaveOptions, decision: OpWaveDecision, commit: string, cwd: string): Promise<OpWaveCheckRefusal | undefined> {
  const { spec, wave: k } = options;
  const { requireLifecycleLedger } = await import("../lifecycle/git");
  const { readRunLedger } = await import("../lifecycle/run-ledger");
  await requireLifecycleLedger({ cwd });
  const { records } = await readRunLedger(spec.labels?.Env ?? DEFAULT_RUN_ENV, spec.name, { cwd });
  const unrecorded = opWaveDecisionRecorded(decision, records, { spec: spec.name, wave: k, commit });
  if (unrecorded) return unrecorded;
  const { base } = decision;
  const rules = readOpWavePolicy(options.specFile, decision.name, base, cwd, options.show);
  let baseOnTarget = isEmptyBase(base);
  if (!baseOnTarget) {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", base, "HEAD"], { cwd, stdio: "ignore" });
      baseOnTarget = true;
    } catch {
      // Not an ancestor, or not a commit of this repository.
    }
  }
  return checkOpWaveDecision(decision, {
    setDigest: opWaveSetDigest({ ...(decision.digestOver ? { digest: { over: decision.digestOver } } : {}) }, decision.members, decision.extras),
    rules,
    baseOnTarget,
    needsApproval: opWaveNeedsApproval(rules.policy, decision.members),
    approval: () => approvalOnMachine(options, decision, commit, cwd),
  });
}

/**
 * Settle an approved decision's gate once more from the ledger, by the code
 * that decides it, writing nothing: why no approval stands, or undefined.
 * The deciding job spent the approval for this apply, so spent lines are not
 * read. An answer to a decision point, a promotion's approval and the
 * approval a stopped apply resumes under a pull request stand by the
 * deciding job's record.
 */
async function approvalOnMachine(options: RunOpWaveOptions, decision: OpWaveDecision, commit: string, cwd: string): Promise<string | undefined> {
  const { spec, wave: k } = options;
  if (decision.via === "point" || decision.via === "promotion" || (decision.resumes && decision.approval === "pull-request")) return undefined;
  const ledger = options.gates ?? gitGateLedgerPort({ cwd });
  const gates: GateLedgerPort = {
    ...ledger,
    appendPending: async (input) => ({ record: { version: 1, kind: "pending", ...input } as PendingGateRecord, pushed: false }),
    appendResolution: async (input) => ({ record: { version: 1, ...input } as GateResolutionRecord, pushed: false }),
  };
  const again: OpWaveDecision = { ...structuredClone(decision), status: "waiting", digest: decision.resumes?.planDigest ?? decision.digest };
  for (const key of ["spend", "spentAt", "approvedBy", "approvedAt", "via"] as const) delete again[key];
  const lines: string[] = [];
  const reviews: ReviewSource = { kind: "github", mergedReview: async () => decision.mergedReview ?? null };
  const wave: OpWave = { ...opWaveAt(spec, k), name: decision.name, runs: decision.members.map((m) => ({ target: m.member })) };
  const ctx: WaveContext = {
    spec, k, wave, cwd, exec: spawnExec, options, log: (line) => void lines.push(line),
    result: { exitCode: 0, applied: [], failed: [], moved: [], hooks: [] },
    gateRule: { approval: decision.approval, base: decision.base, neverOverMcp: decision.neverOverMcp === true },
    ...(decision.coveredBy?.digest ? { covering: decision.coveredBy.digests ?? [decision.coveredBy.digest] } : {}),
  };
  await settleGate({ ...options, gates, reviews, head: commit }, ctx, again);
  // `settleGate` sets the status, which the compiler still has as the one above.
  return (again.status as OpWaveDecision["status"]) === "approved" ? undefined : lines.at(-1) ?? "none is recorded";
}

/** How each hosted applying job's run ended, by its options: whose record the job's is. */
const hostedEnds = new WeakMap<RunOpWaveOptions, HostedOpWaveEnd>();

/**
 * An applying job on its runtime. Undefined when there is nothing to start a
 * machine for (no run left, a wave that waits or was refused, a job the wave
 * does not have), which the ordinary job answers without planning. A missing
 * decision throws there too.
 */
async function runOpWaveOnHost(options: RunOpWaveOptions, on: OpWaveHost, log: (line: string) => void, dir: string, blocked: ReadonlyMap<string, string>): Promise<RunOpWaveResult | undefined> {
  const { spec, wave: k } = options;
  const cwd = options.cwd ?? process.cwd();
  let decision: OpWaveDecision;
  try {
    decision = JSON.parse(readFileSync(join(cwd, opWaveRecordPath(spec, k)), "utf-8")) as OpWaveDecision;
  } catch {
    return undefined;
  }
  if (decision.status === "waiting" || decision.status === "refused") return undefined;
  // Before merge this checkout is the target branch's, whose spec may not list a run the pull request adds. The machine cuts
  // its share from the runs the plan job planned and blocked, so this side cuts the same ones.
  const beforeMerge = options.phase === "apply";
  const found = opWaveAt(spec, k)?.discover ? decision.members.map((m) => ({ target: m.member })) : beforeMerge ? decidedRuns(decision, blocked.keys()) : undefined;
  // The job groups are the target branch's too: a run they do not hold would apply in no job and be missed.
  const holds = opWaveAt(spec, k);
  const ungrouped = beforeMerge && found && holds?.jobs ? opWaveGroupsProblem(holds, found.map((r) => r.target)) : undefined;
  if (ungrouped !== undefined) {
    log(`${ungrouped}, as the target branch has them, so nothing is applied; merge the job groups first, then apply the pull request`);
    return { exitCode: CHANT_EXIT.failed, decision, applied: [], failed: [], moved: [], hooks: [] };
  }
  const targets = jobRuns(options, found).filter((t) => !blocked.has(t));
  if (targets.length === 0) return beforeMerge ? { exitCode: CHANT_EXIT.done, decision, applied: [], failed: [], moved: [], hooks: [] } : undefined;
  let commit = options.head;
  if (commit === undefined) {
    try {
      commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      // The runtime reads the commit itself, and refuses a checkout with none.
    }
  }
  const decided = readWaveOutcomeFile([dir], waveOutcomeFileName(k));
  let host = on;
  if (options.standDown ?? spec.standDown === true) {
    // The machine checks out a commit, so it is told the branch a newer commit would be on.
    const branch = await opWaveRunBranch(cwd);
    const main = options.defaultBranch ?? opWaveDefaultBranch();
    host = { ...host, env: { ...(branch ? { GITHUB_REF_NAME: branch } : {}), ...(main ? { CHANT_DEFAULT_BRANCH: main } : {}), ...host.env } };
  }
  const run = beforeMerge ? beforeMergeRunFromEnv() : undefined;
  const ref = beforeMergeHeadRef(run?.pr);
  const target = await opWaveRunBranch(cwd);
  const end = await runHostedOpWave(host, {
    spec,
    specFile: options.specFile,
    wave: k,
    ...(options.share !== undefined ? { share: options.share } : {}),
    ...(options.group !== undefined ? { group: options.group } : {}),
    ...(commit ? { commit } : {}),
    decision,
    ...(decided ? { decided } : {}),
    targets,
    ...(beforeMerge ? { beforeMerge: ref !== undefined ? { ref } : {} } : {}),
    ...(target !== undefined ? { target } : {}),
  }, log);
  hostedEnds.set(options, end);
  const hosted = { runtime: on.provider.name, runId: end.runId, state: end.status.state, ...(end.problem !== undefined ? { problem: end.problem } : {}) };
  if (!end.record) {
    log(`wave ${k}: ${end.problem}; ${shareLabel(options)} fails, and its runs (${targets.join(", ")}) may have changed something`);
    return { exitCode: CHANT_EXIT.failed, decision, applied: [], failed: targets, moved: [], hooks: [], hosted };
  }
  const w = end.record.wave;
  for (const t of w.moved) log(`${t}: its plan moved since wave ${k} was decided, so the machine did not apply it`);
  const result: RunOpWaveResult = {
    exitCode: w.exitCode,
    decision,
    applied: [...w.applied],
    failed: [...w.failed],
    moved: [...w.moved],
    hooks: [],
    hosted,
    // The releases and the hold the machine recorded nothing of: the wave's record job writes them with its token.
    ...(beforeMerge && (end.record as OpWaveRunRecordFile).handoff ? { handoff: (end.record as OpWaveRunRecordFile).handoff } : {}),
    ...(w.outcome ? { outcome: { outcome: w.outcome } } : {}),
    ...(w.supersededBy ? { supersededBy: w.supersededBy } : {}),
    ...(w.blocked ? { blocked: w.blocked } : {}),
    ...(w.targets ? { targets: w.targets } : {}),
    ...(w.plans ? { plans: w.plans } : {}),
  };
  // The hooks that run on the forge's job, once the machine's part ended well: the machine left them out.
  const own = decision.hooks?.["after-apply"]?.filter((h) => h.runsOn === "forge") ?? [];
  if (own.length > 0 && result.exitCode === CHANT_EXIT.done) {
    const wave = opWaveAt(spec, k)!;
    const exec = options.exec ?? spawnExec;
    const ctx: WaveContext = { spec, k, wave, cwd, exec, log, result, options, gateRule: { approval: decision.approval, base: decision.base, neverOverMcp: decision.neverOverMcp === true } };
    const runs = targets.map((target) => wave.runs?.find((r) => r.target === target) ?? { target });
    const after = await runHooks(ctx, "after-apply", own, runs, new Map(decision.members.map((m) => [m.member, m])), decision.digest);
    if (after.failed) {
      log(`wave ${k} (${wave.name}) applied on the ${on.provider.name} runtime, and then a hook after the apply failed on this job`);
      result.exitCode = CHANT_EXIT.failed;
    }
  }
  return result;
}

/** Each running job's events (#4555), by its options, which every step of the job is handed. */
const jobEvents = new WeakMap<RunOpWaveOptions, OpWaveRunEvents>();

/** The job's run events (#4555): to `options.events`, and to a trace when the exporter is on. Undefined when neither wants them. */
async function openOpWaveEvents(options: RunOpWaveOptions): Promise<OpWaveRunEvents | undefined> {
  const log = options.log ?? ((line: string) => console.error(line));
  let exporter: OtlpExporter | undefined;
  try {
    exporter = options.otlp === false ? undefined : (options.otlp ?? activeOtlp());
  } catch (err) {
    log(`wave ${options.wave}: no trace is sent: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!options.events && !exporter) return undefined;
  let trace: RunEventTrace | undefined;
  if (exporter) {
    const run = await resolveRunEventRun({ kind: "op", name: options.spec.name, cwd: options.cwd ?? process.cwd() });
    trace = new RunEventTrace(run, { exporter });
  }
  return new OpWaveRunEvents(joinRunEventSinks(options.events, trace?.sink)!, trace);
}

/** Settle the job's events from its run record and send its trace (#4555). A trace that does not go out is a line in the log, never a change of exit code. */
async function closeOpWaveEvents(options: RunOpWaveOptions, events: OpWaveRunEvents | undefined, record: OpRunRecordInput, result?: RunOpWaveResult): Promise<void> {
  if (!events) return;
  jobEvents.delete(options);
  events.finish(record, { ...(result ? { moved: result.moved } : {}), ...(result?.blocked ? { blocked: result.blocked } : {}) });
  const problem = await events.trace?.flush();
  const log = options.log ?? ((line: string) => console.error(line));
  if (problem) return log(`wave ${options.wave}: the trace was not sent: ${problem}`);
  const link = events.trace?.link();
  if (link) log(`wave ${options.wave}: trace: ${link}`);
}

/** A target's apply began (#4555): its start time for the record, and its `step-start`. */
function targetStarted(options: RunOpWaveOptions, k: number, target: string): number {
  jobEvents.get(options)?.stepStart(k, target);
  return Date.now();
}

/** A target's apply ended (#4555): its time and facts on the result, and its `step-settle`. */
function targetSettled(options: RunOpWaveOptions, result: RunOpWaveResult, k: number, target: string, startedMs: number, status: "ok" | "failed" | "skipped", opts: { error?: string; facts?: CapabilityTraceFacts; files?: string[] } = {}): void {
  const durationMs = Math.max(0, Date.now() - startedMs);
  result.targets = {
    ...result.targets,
    [target]: {
      startedAt: new Date(startedMs).toISOString(),
      durationMs,
      ...(opts.facts?.attributes ? { attributes: opts.facts.attributes } : {}),
      ...(opts.facts?.spans?.length ? { spans: opts.facts.spans } : {}),
      // #4629: what the failed-apply triage reads back from the run record.
      ...(status === "failed" && opts.error ? { error: opts.error } : {}),
      ...(status === "failed" && opts.facts?.resources?.some((r) => r.status === "failed")
        ? { failedResources: opts.facts.resources.filter((r) => r.status === "failed").map((r) => r.name ?? r.resource) }
        : {}),
      // #4842: what the run hooks wrote after the apply.
      ...(opts.files?.length ? { files: opts.files } : {}),
    },
  };
  jobEvents.get(options)?.stepSettle(k, target, status, durationMs, opts);
  // #4615: one log line per resource the engine reported.
  if (opts.facts?.resources?.length) {
    const log = options.log ?? ((line: string) => console.error(line));
    for (const line of opWaveResourceLines(target, opts.facts.resources)) log(line);
  }
}

/** The log lines for what a target's engine reported per resource (#4615): `<target>: <resource> (<type>) ok in 412 ms, 3 calls`. */
export function opWaveResourceLines(target: string, resources: readonly RunEventResource[]): string[] {
  return resources.map((r) => {
    const what = r.name ? `${r.name}${r.type ? ` (${r.type})` : ""}` : `${r.resource}${r.type ? ` (${r.type})` : ""}`;
    const took = r.durationMs === null ? "" : ` in ${Math.round(r.durationMs)} ms`;
    const calls = r.calls !== undefined ? `, ${r.calls} call${r.calls === 1 ? "" : "s"}` : "";
    return `${target}: ${what} ${r.status === "ok" ? "ok" : "failed"}${took}${calls}`;
  });
}

/** The run ledger's status and failure for a job's exit code (#4551), by chant's exit-code table. */
function opWaveRunStatus(result: RunOpWaveResult): { status: OpRunRecordInput["status"]; failure?: { code: string; reason: string } } {
  const d = result.decision;
  switch (result.exitCode) {
    case CHANT_EXIT.done:
    case CHANT_EXIT.held:
    case CHANT_EXIT.superseded:
      return { status: "ok" };
    case CHANT_EXIT.waiting:
      return { status: d?.point?.question ? "waiting" : "gated" };
    case CHANT_EXIT.moved:
      return { status: "fail", failure: { code: "moved", reason: d?.refused?.reason === "moved" ? d.refused.message ?? "the plans are not the ones the pull request previewed" : `plans moved since the decision: ${result.moved.join(", ") || "(none named)"}` } };
    case CHANT_EXIT.denied:
      return { status: "fail", failure: { code: "denied", reason: d?.refused?.message ?? `the policy denied ${d?.refused?.runs.join(", ") ?? "a run"}, and no override counts` } };
    case CHANT_EXIT.declined:
      return { status: "fail", failure: { code: "point-refused", reason: d?.refused?.message ?? "the gate's decision point was answered with an answer it does not pass on" } };
    default:
      return { status: "fail", failure: { code: "command-failed", reason: result.failed.length > 0 ? `failed: ${result.failed.join(", ")}` : "the wave job failed" } };
  }
}

/**
 * The run record of one `chant run wave` job (#4551): one phase per wave the
 * job walked, one step per run target. A run that applied is `ok`, one that
 * failed `fail`, and one that moved, was blocked or waited `skipped`.
 */
export function opWaveRunRecord(
  options: Pick<RunOpWaveOptions, "spec" | "wave" | "decide" | "share" | "group">,
  times: { started: string; ended: string; gitSha?: string; runOrigin?: OpRunRecordInput["runOrigin"] },
  outcome: { result: RunOpWaveResult } | { error: unknown },
): OpRunRecordInput {
  const { spec } = options;
  const result: RunOpWaveResult = "result" in outcome ? outcome.result : { exitCode: CHANT_EXIT.failed, applied: [], failed: [], moved: [], hooks: [] };
  const d = result.decision;
  const applied = new Set(result.applied);
  const failedRuns = new Set(result.failed);
  const walked = result.rest?.length ? result.rest.map((r) => r.wave) : [options.wave];
  const last = walked[walked.length - 1];
  const phases = walked.map((k) => {
    const targets = k === last && d ? d.members.map((m) => m.member) : (spec.waves[k - 1]?.runs ?? []).map((r) => r.target);
    const steps: OpRunStepRecord[] = targets.map((t) => ({
      fn: t,
      status: failedRuns.has(t) ? "fail" : applied.has(t) ? "ok" : "skipped",
      durationMs: result.targets?.[t]?.durationMs ?? 0,
    }));
    const status: "ok" | "fail" | "skipped" = steps.some((x) => x.status === "fail") ? "fail" : steps.length > 0 && steps.every((x) => x.status === "skipped") ? "skipped" : "ok";
    return { name: `wave-${k}`, status, steps };
  });
  const verdict: ReturnType<typeof opWaveRunStatus> = "error" in outcome
    ? { status: "fail", failure: { code: "command-failed", reason: outcome.error instanceof Error ? outcome.error.message : String(outcome.error) } }
    : opWaveRunStatus(result);
  const wave: OpRunWave = {
    spec: spec.name,
    number: options.wave,
    name: opWaveAt(spec, options.wave)?.name ?? `wave-${options.wave}`,
    job: options.decide ? "decide" : options.group !== undefined ? "group" : options.share !== undefined ? "share" : "wave",
    ...(options.share !== undefined ? { share: options.share } : {}),
    ...(options.group !== undefined ? { group: options.group } : {}),
    ...(d?.digest ? { digest: d.digest } : {}),
    exitCode: result.exitCode,
    ...(result.outcome && result.outcome.outcome !== "replan" ? { outcome: result.outcome.outcome } : {}),
    ...(result.supersededBy ? { supersededBy: { ...result.supersededBy } } : {}),
    applied: [...result.applied],
    failed: [...result.failed],
    moved: [...result.moved],
    ...(result.blocked && Object.keys(result.blocked).length > 0 ? { blocked: { ...result.blocked } } : {}),
    ...(result.targets && Object.keys(result.targets).length > 0 ? { targets: { ...result.targets } } : {}),
    ...(result.plans && Object.keys(result.plans).length > 0 ? { plans: { ...result.plans } } : {}),
  };
  const labels = { ...(spec.labels ?? {}) };
  return {
    op: spec.name,
    env: labels.Env ?? DEFAULT_RUN_ENV,
    started: times.started,
    ended: times.ended,
    status: verdict.status,
    labels,
    outcomes: {},
    phases,
    ...(verdict.status === "gated" && d ? { gate: { name: d.gate, since: d.waitingSince ?? times.ended, ...(d.op !== spec.name ? { op: d.op } : {}) } } : {}),
    ...(verdict.status === "waiting" && d?.point?.question ? { point: { ...d.point.question, since: d.waitingSince ?? times.ended } } : {}),
    ...(times.gitSha ? { gitSha: times.gitSha } : {}),
    ...(times.runOrigin ? { runOrigin: times.runOrigin } : {}),
    ...(verdict.failure ? { failure: { ...verdict.failure, exitCode: result.exitCode } } : {}),
    wave,
  };
}

/** The digest of the decision file a deciding job let its wave through with, as its applying jobs are handed it. */
function writtenDecisionDigest(options: RunOpWaveOptions, result: RunOpWaveResult, cwd: string): string | undefined {
  if (result.exitCode !== CHANT_EXIT.done || !result.decision) return undefined;
  try {
    const written = JSON.parse(readFileSync(join(cwd, opWaveRecordPath(options.spec, options.wave)), "utf-8")) as OpWaveDecision;
    return written.digest === result.decision.digest ? opWaveDecisionDigest(written) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Append the job's run record (#4551). A failed write warns and never
 * changes the job's exit code, except a record whose push never landed
 * after its replays (`LifecyclePushLostError`, plywood#22 finding 9): that
 * fails the job by name, through `lost`.
 */
async function recordOpWaveRun(options: RunOpWaveOptions, started: string, outcome: { result: RunOpWaveResult } | { error: unknown }): Promise<OpRunRecordInput & { lost?: string }> {
  const cwd = options.cwd ?? process.cwd();
  // #4987: a split wave's plan job records nothing (its gate job records the decision), and an applying job leaves its record for the record job.
  const port = options.phase === "plan" ? undefined : options.phase === "apply" ? fileOpWaveRunPort(options, "result" in outcome ? outcome.result.handoff : undefined) : options.runs ?? (options.gates ? undefined : gitOpWaveRunPort({ cwd }));
  const log = options.log ?? ((line: string) => console.error(line));
  let gitSha = options.head;
  if (gitSha === undefined) {
    try {
      gitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      gitSha = undefined;
    }
  }
  const ci = resolveCiJob();
  // On a machine, and for a hosted run that left no record of its own, the record takes the hosted run's id.
  const end = hostedEnds.get(options);
  // Before merge a machine writes no ledger, so the forge job's file is the one record, under the machine's run id.
  const id = options.hosted?.runId ?? (end && (end.recorded === false || options.phase === "apply") ? end.runId : undefined);
  const decided = options.decide && "result" in outcome ? writtenDecisionDigest(options, outcome.result, cwd) : undefined;
  const record: OpRunRecordInput = {
    ...opWaveRunRecord(options, { started, ended: new Date().toISOString(), ...(gitSha ? { gitSha } : {}), ...(ci ? { runOrigin: ci.runOrigin } : {}) }, outcome),
    ...(id !== undefined ? { id } : {}),
  };
  if (decided !== undefined && record.wave) record.wave.decision = decided;
  if (end && !end.record) record.failure = { code: end.status.failure?.code ?? "command-failed", reason: end.problem!, exitCode: CHANT_EXIT.failed };
  // The record is built either way: the job's run events settle from it (#4555).
  if (!port || (end?.recorded && options.phase !== "apply")) return record;
  try {
    const wrote = await port.append(record);
    if (wrote && wrote.pushWarning) log(`wave ${options.wave}: the run record was written and not pushed: ${wrote.pushWarning}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof LifecyclePushLostError) {
      log(`wave ${options.wave}: LifecyclePushLostError: the run record was written and never reached the remote, so the job fails: ${message}`);
      return Object.assign(record, { lost: message });
    }
    log(`wave ${options.wave}: could not record the run on the run ledger: ${message}`);
  }
  return record;
}

/**
 * Store the change-set document a wave's plans file gave (#4551), so the
 * pending fact can cite it. A document that is not one, or does not hash to
 * its digest, is logged and left out; it never blocks the gate.
 */
async function storeWaveChangeSet(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, doc: ChangeSetDocument): Promise<void> {
  const ledger = options.gates ?? gitGateLedgerPort({ cwd: ctx.cwd });
  if (!ledger.storeChangeSet) return;
  try {
    await ledger.storeChangeSet(doc);
    decision.changeSet = doc.digest;
  } catch (err) {
    ctx.log(`wave ${ctx.k} (${ctx.wave.name}): the plans file's change set was not stored, so the pending fact cites none: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** One job's plan, decide and apply, which {@link runOpWave} records. */
async function runOpWaveJob(options: RunOpWaveOptions): Promise<RunOpWaveResult> {
  const { spec } = options;
  const log = options.log ?? ((line: string) => console.error(line));
  const cwd = options.cwd ?? process.cwd();
  const outcomeDir = options.outcomeDir ?? opWaveOutcomeDir(spec);
  const dir = isAbsolute(outcomeDir) ? outcomeDir : join(cwd, outcomeDir);
  // #4987: the gate job of a split wave reads what the plan job saved, not the outcome files again.
  if (options.phase === "gate") return runOpWaveGatePhase(options, dir);
  // #4322: what the earlier jobs' outcome files say: an earlier wave that stopped stops this one, and a failure blocks its dependents.
  const before = opWaveBefore(options, dir);
  const blocked = before.blocked;
  if (before.stop) {
    log(before.stop.line);
    const stopped: RunOpWaveResult = { exitCode: before.stop.exitCode, applied: [], failed: [], moved: [], hooks: [], ...(blocked.size > 0 ? { blocked: Object.fromEntries(blocked) } : {}) };
    writeOpWaveOutcome(options, dir, stopped, before.stop.members);
    if (options.phase === "plan") saveOpWavePlan(options, { end: stopped });
    return stopped;
  }
  // #5326: the wave before this one soaks first; while it holds, this job plans nothing and exits 3.
  if (options.share === undefined && options.group === undefined && options.phase !== "apply") {
    const soaking = await opWaveSoakStop({ spec, k: options.wave, cwd, ...(options.gates ? { gates: options.gates } : {}), ...(options.soak ? { soak: options.soak } : {}), log });
    if (soaking && !soaking.passed) {
      const held: RunOpWaveResult = { exitCode: soaking.exitCode, applied: [], failed: [], moved: [], hooks: [] };
      writeOpWaveOutcome(options, dir, held);
      if (options.phase === "plan") saveOpWavePlan(options, { end: held });
      return held;
    }
  }
  if (blocked.size > 0) log(`wave ${options.wave}: ${blockedWords(blocked)}, so not planned or applied`);
  const mine = options.host && options.phase === "apply" ? [] : jobRuns(options);
  if (mine.length > 0 && mine.every((t) => blocked.has(t))) {
    // Every run of this job is blocked: nothing to plan, decide or apply.
    const none: RunOpWaveResult = { exitCode: options.decide ? 0 : 1, applied: [], failed: [], moved: [], hooks: [], blocked: Object.fromEntries(blocked) };
    writeOpWaveOutcome(options, dir, none);
    if (options.phase === "plan") saveOpWavePlan(options, { end: none });
    return none;
  }
  if (options.phase === "plan") return runOpWavePlanPhase(options, dir, blocked);
  let result: RunOpWaveResult;
  const applied: string[] = [];
  try {
    const hosted = options.host ? await runOpWaveOnHost(options, options.host, log, dir, blocked) : undefined;
    result = hosted ?? (await runOpWaveLoop(options, log, applied, blocked));
  } catch (err) {
    writeOpWaveOutcome(options, dir, { exitCode: 1, applied, failed: [], moved: [], hooks: [], ...(blocked.size > 0 ? { blocked: Object.fromEntries(blocked) } : {}) });
    throw err;
  }
  if (options.phase === "apply" && result.replan) {
    // #4987: the plan job plans; an applying job that would plan again stops, and the wave runs again from its plan job.
    log(`wave ${options.wave}: the apply applied nothing and asks to plan again${result.replan.reason ? ` (${result.replan.reason})` : ""}; before merge the plan job plans, so run the wave again`);
    delete result.replan;
    result.exitCode = CHANT_EXIT.failed;
  }
  const all = { ...Object.fromEntries(blocked), ...(result.blocked ?? {}) };
  if (Object.keys(all).length > 0) {
    result.blocked = all;
    // A deciding job applies nothing; its share jobs fail for the blocked runs of their slices.
    if (result.exitCode === 0 && !options.decide) {
      log(`wave ${options.wave}: the runs that could apply did; ${blockedWords(new Map(Object.entries(all)))}, so this job fails`);
      result.exitCode = 1;
    }
  }
  writeOpWaveOutcome(options, dir, result);
  return result;
}

/**
 * The wave job's policy step (#4926): plan the wave, run its policy hold,
 * and write `policy:<wave>`'s claim file, passed only when `ci.policy` ran
 * over the plans and denied nothing. The exit says the same, so the forge's
 * record of the step (GitLab: of the `<wave>-policy` job) carries it where
 * the change's code in the later steps cannot rewrite it. A share or job
 * group's job has no policy of its own; its deciding job's stands.
 */
async function runOpWavePolicyOnly(options: RunOpWaveOptions): Promise<RunOpWaveResult> {
  const { spec } = options;
  if (options.share !== undefined || options.group !== undefined) throw new Error("--policy-only runs a wave's policy in its own or its deciding job; a share or job group's job has none of its own");
  const log = options.log ?? ((line: string) => console.error(line));
  const cwd = options.cwd ?? process.cwd();
  const outcomeDir = options.outcomeDir ?? opWaveOutcomeDir(spec);
  const dir = isAbsolute(outcomeDir) ? outcomeDir : join(cwd, outcomeDir);
  const wave = spec.waves[options.wave - 1] ?? spec.waves[spec.waves.length - 1]!;
  const check = `policy:${wave.name}`;
  const end = (exitCode: number, rows: OpRunPolicyRow[], line?: string): RunOpWaveResult => {
    if (line) log(line);
    const passed = exitCode === 0;
    writeCheckClaimFile(join(cwd, opWaveChecksDir(spec)), { check, passed, ...(passed ? { claim: JSON.stringify(rows) } : {}) });
    return { exitCode, applied: [], failed: [], moved: [], hooks: [], policyRows: rows };
  };
  const before = opWaveBefore(options, dir);
  if (before.stop) return end(CHANT_EXIT.failed, [], `${before.stop.line}; wave ${options.wave}'s policy did not run`);
  const step = await planOpWave(options, { k: options.wave, pass: 0 }, before.blocked);
  const got = "end" in step ? step.end : undefined;
  const rows = got?.policyRows ?? [];
  if (!got || got.exitCode !== 0 || got.policyRows === undefined) return end(got && got.exitCode !== 0 ? got.exitCode : CHANT_EXIT.failed, rows, `wave ${options.wave} (${wave.name}): its policy did not run to the end, so ${check} did not pass`);
  if (rows.length === 0) return end(CHANT_EXIT.failed, rows, `wave ${options.wave} (${wave.name}): no ci.policy ran over its plans (holds.policy is off, or the hold at base could not be read), so ${check} did not pass`);
  const denied = rows.filter((r) => r.result === "denied");
  if (denied.length > 0) return end(CHANT_EXIT.denied, rows, `wave ${options.wave} (${wave.name}): ci.policy denied ${denied.length} of its ${rows.length} plans, so ${check} did not pass`);
  return end(CHANT_EXIT.done, rows, `wave ${options.wave} (${wave.name}): ci.policy ran over its ${rows.length} plans and denied none`);
}

/** What {@link planOpWaveOnly} planned: the wave's decision as far as a plan settles it, and what an approval of it takes. */
export interface OpWavePlanOnly {
  wave: number;
  name: string;
  /** The set digest the wave's own gate would bind. */
  digest: string;
  members: OpWaveMember[];
  /** Whether the wave's gate policy at base, or a hold, asks for an approval of these plans. */
  needsApproval: boolean;
  /** The approval rules at base its targets take, a risk hold's included. */
  quorum: GateQuorumNode[];
  /** Which approvals the wave's own gate counts, read at base. */
  approval: GateApprovalSource;
}

/**
 * Plan one wave as its job would and stop before its gate (#5677): the hooks
 * before the plan, the plans, the holds and the in-process after-plan hooks,
 * to the set digest the wave decides. Reads no earlier wave's outcome, asks
 * and records nothing at the gate, and writes no run record. A wave that
 * could not be planned resolves to its exit code.
 */
export async function planOpWaveOnly(options: Omit<RunOpWaveOptions, "decide" | "share" | "group" | "phase" | "policyOnly">): Promise<{ planned: OpWavePlanOnly } | { exitCode: number }> {
  assertOpWavesSpec(options.spec);
  const step = await planOpWave(options, { k: options.wave, pass: 0 });
  if ("end" in step) return { exitCode: step.end.exitCode === 0 ? CHANT_EXIT.failed : step.end.exitCode };
  if (step.go.kind !== "decide") throw new Error(`wave ${options.wave} of "${options.spec.name}" is a share job's, which has no plan of its own`);
  const { ctx, rules, members, extras, holds, before } = step.go;
  const targets = members.map((m) => m.member);
  return {
    planned: {
      wave: ctx.k,
      name: ctx.wave.name,
      digest: opWaveSetDigest(ctx.spec, members, extras),
      members,
      needsApproval: opWaveNeedsApproval(rules.policy, members) || holds.length > 0 || before.length > 0 || members.some((m) => m.held !== undefined),
      quorum: [...(rules.quorum ? quorumRulesFor(rules.quorum, targets) : []), ...(ctx.riskQuorum?.length ? quorumRulesFor(ctx.riskQuorum, targets) : [])],
      approval: rules.approval,
    },
  };
}

/**
 * What a split wave's plan job saves for its gate and applying jobs
 * (#4987), at {@link opWaveSavedPlanPath} beside the run plan files: the
 * plans and their set digest, what the holds and hooks said of them, and
 * the runs a failure blocked. `end` instead: the plan job ended the wave,
 * with that result, and the gate job records it.
 */
export interface OpWaveSavedPlan {
  version: 1;
  op: string;
  wave: number;
  name: string;
  end?: RunOpWaveResult;
  digest?: string;
  members?: OpWaveMember[];
  extras?: WaveMember[];
  pending?: Record<string, unknown>;
  overriders?: string[];
  overridersSource?: string;
  changeSet?: ChangeSetDocument;
  /** The holds of the rules at base, the wave's holds and the in-process after-plan hooks. */
  holds?: string[];
  /** Under `holds.risk` (#5325): what the gate job scores, with the pull request's review it reads with its token. */
  risk?: OpWaveRiskFacts;
  /** The holds of the before-plan hooks. */
  before?: string[];
  blocked?: Record<string, string>;
  report?: string;
  answerApprovals?: OpWaveAnswerApproval[];
  ciPolicySource?: ResolvedGatePolicySource;
  discovered?: { waves?: number };
  hooks?: OpWaveHookOutcome[];
  plans?: Record<string, OpRunWavePlan>;
  /**
   * With a `step` (#4992): each run's plan through it, without the engine's
   * artifact, its change-set part or the wave's group plan. The gate job
   * leases the rows these name; the applying job plans its runs again
   * through the step and applies each whose plan digest the decision holds.
   */
  steps?: OpWaveSavedStep[];
  /**
   * The held hooks the plan job ran again under an approval an earlier gate
   * job spent for them (#4994), and how each ended: the gate job writes
   * their finished lines, whatever else the plan job came to.
   */
  holdsFinished?: OpWaveHandedFinished[];
}

/** A run's step plan as a split wave's plan job saves it (#4992). */
export type OpWaveSavedStep = Omit<OpWaveStepPlan, "artifact" | "part" | "group">;

/**
 * What a split wave's applying job hands its record job beside its run
 * record (#4992): the release records of the runs it applied through the
 * step, and a hold on another gate its hooks found waiting, which the
 * record job writes with the token.
 */
export interface OpWaveSplitHandoff {
  releases?: OpWaveReleaseRequest[];
  heldOn?: OpWaveHeldOn;
}

/** The lease a split wave's gate job takes for the wave's rows (#4992), which its record job lets go of. */
export interface OpWaveSplitLease {
  gate: string;
  /** The holder the rows name: the forge's run, the same in every job of it. */
  run: string;
  keys: string[];
}

/** Why `options` cannot run its phase (#4987), or undefined. */
function opWavePhaseProblem(options: RunOpWaveOptions): string | undefined {
  const { phase } = options;
  if (!OP_WAVE_PHASES.includes(phase!)) return `the phase is one of ${OP_WAVE_PHASES.join(", ")}, not ${JSON.stringify(phase)}`;
  if (options.decide) return "a phase takes the deciding job's place; pass --decide or --phase, not both";
  if (options.policyOnly && phase !== "plan") return "--policy-only runs in a split wave's plan job alone";
  if ((options.share !== undefined || options.group !== undefined) && phase !== "apply") return `--${options.share !== undefined ? "share" : "group"} names an applying job; the ${phase} job covers the whole wave`;
  return undefined;
}

/** Write the plan job's saved plan (#4987). */
function saveOpWavePlan(options: RunOpWaveOptions, plan: Omit<OpWaveSavedPlan, "version" | "op" | "wave" | "name">): void {
  const path = join(options.cwd ?? process.cwd(), opWaveSavedPlanPath(options.spec, options.wave));
  mkdirSync(dirname(path), { recursive: true });
  const name = opWaveAt(options.spec, options.wave)?.name ?? `wave-${options.wave}`;
  // #4994: the re-runs under an approval an earlier gate job spent, whose finished lines the gate job writes.
  const finished = handedFinished.get(options);
  const saved: OpWaveSavedPlan = { version: 1, op: options.spec.name, wave: options.wave, name, ...plan, ...(finished?.length ? { holdsFinished: finished } : {}) };
  writeFileSync(path, JSON.stringify(saved, null, 2) + "\n");
}

/** Read the saved plan the gate job decides on (#4987); throws when the plan job left none. */
function readSavedOpWavePlan(options: RunOpWaveOptions): OpWaveSavedPlan {
  const { spec, wave: k } = options;
  const rel = opWaveSavedPlanPath(spec, k);
  let doc: Partial<OpWaveSavedPlan> | null;
  try {
    doc = JSON.parse(readFileSync(join(options.cwd ?? process.cwd(), rel), "utf-8")) as Partial<OpWaveSavedPlan> | null;
  } catch {
    throw new Error(`wave ${k} found no saved plan at ${rel}: its plan job did not finish, so nothing is decided`);
  }
  if (doc?.version !== 1 || doc.op !== spec.name || doc.wave !== k) throw new Error(`${rel} is not the saved plan of wave ${k} of ${spec.name}`);
  if (doc.end === undefined && (!Array.isArray(doc.members) || typeof doc.digest !== "string")) throw new Error(`${rel} holds neither the plans of wave ${k} nor how its plan job ended`);
  return doc as OpWaveSavedPlan;
}

/**
 * The plan job of a split wave (#4987): plan the wave as its deciding job
 * would, then save the plan for the gate job and stop. It writes nothing to
 * `chant/lifecycle` and keeps no run record. A wave its plan ends (a hook
 * failed, a plan failed, the rules at base refuse it) writes its outcome
 * here, and the saved plan says how it ended.
 */
async function runOpWavePlanPhase(options: RunOpWaveOptions, dir: string, blocked: ReadonlyMap<string, string>): Promise<RunOpWaveResult> {
  const { spec, wave: k } = options;
  const log = options.log ?? ((line: string) => console.error(line));
  const ended = (r: RunOpWaveResult): RunOpWaveResult => {
    const all = { ...Object.fromEntries(blocked), ...(r.blocked ?? {}) };
    if (Object.keys(all).length > 0) r.blocked = all;
    writeOpWaveOutcome(options, dir, r);
    saveOpWavePlan(options, { end: r });
    return r;
  };
  let step: WaveStep<OpWavePlanned, RunOpWaveResult>;
  try {
    step = await planOpWave(options, { k, pass: 0 }, blocked);
  } catch (err) {
    ended({ exitCode: CHANT_EXIT.failed, applied: [], failed: [], moved: [], hooks: [] });
    throw err;
  }
  if ("end" in step) return ended(step.end);
  const p = step.go;
  if (p.kind !== "decide") throw new Error(`wave ${k}'s plan job planned as a share; it plans the whole wave`);
  const digest = opWaveSetDigest(spec, p.members, p.extras);
  saveOpWavePlan(options, {
    digest,
    members: p.members,
    ...(p.extras ? { extras: p.extras } : {}),
    ...(p.pending ? { pending: p.pending } : {}),
    ...(p.overriders ? { overriders: p.overriders } : {}),
    ...(p.overridersSource ? { overridersSource: p.overridersSource } : {}),
    ...(p.changeSet ? { changeSet: p.changeSet } : {}),
    holds: p.holds,
    ...(p.ctx.riskFacts ? { risk: p.ctx.riskFacts } : {}),
    before: p.before,
    ...(blocked.size > 0 ? { blocked: Object.fromEntries(blocked) } : {}),
    ...(p.ctx.report !== undefined ? { report: p.ctx.report } : {}),
    ...(p.ctx.answerApprovals?.length ? { answerApprovals: p.ctx.answerApprovals } : {}),
    ...(p.decision.ciPolicySource ? { ciPolicySource: p.decision.ciPolicySource } : {}),
    ...(p.decision.discovered ? { discovered: p.decision.discovered } : {}),
    ...(p.ctx.result.hooks.length > 0 ? { hooks: p.ctx.result.hooks } : {}),
    ...(p.ctx.result.plans ? { plans: p.ctx.result.plans } : {}),
    // #4992: the step plans, for the gate job's lease.
    ...(p.ctx.steps?.size ? { steps: [...p.ctx.steps.values()].map(({ artifact: _a, part: _p, group: _g, ...s }) => s) } : {}),
  });
  log(`wave ${k} (${p.ctx.wave.name}): planned ${p.members.length} run${p.members.length === 1 ? "" : "s"} to digest ${digest}; the plan is saved at ${opWaveSavedPlanPath(spec, k)} for the gate job`);
  return { exitCode: CHANT_EXIT.done, applied: [], failed: [], moved: [], hooks: [...p.ctx.result.hooks], ...(blocked.size > 0 ? { blocked: Object.fromEntries(blocked) } : {}) };
}

/** The runs whose plan file no longer gives the digest the saved plan names (#4987). */
function savedPlansMoved(ctx: WaveContext, members: readonly OpWaveMember[]): string[] {
  return members.filter((m) => readPlanFileField(join(ctx.cwd, opWavePlanPath(ctx.spec, ctx.k, m.member)), "planDigest") !== m.planDigest).map((m) => m.member);
}

/** An applying job's plans of `runs` (#4987), read from the plan files its plan job saved. */
function savedRunPlans(ctx: WaveContext, runs: readonly OpWaveRun[]): { planned: Map<string, OpWaveMember> } | { failed: string } {
  const planned = new Map<string, OpWaveMember>();
  for (const run of runs) {
    const path = opWavePlanPath(ctx.spec, ctx.k, run.target);
    try {
      const file = JSON.parse(readFileSync(join(ctx.cwd, path), "utf-8")) as OpWavePlanFile;
      if (typeof file.planDigest !== "string" || file.planDigest === "") throw new Error("it has no planDigest");
      planned.set(run.target, member(run.target, run.op ?? ctx.spec.op, file));
    } catch (err) {
      return { failed: `${shareLabel(ctx.options)} of wave ${ctx.k} (${ctx.wave.name}) found no saved plan of ${run.target} at ${path} (${err instanceof Error ? err.message : String(err)}), so nothing in it was applied` };
    }
  }
  return { planned };
}

/**
 * The gate job of a split wave (#4987), at the default branch's code with
 * the token: read the rules at base, take the plan its plan job saved,
 * refuse it (exit 4) when its set digest is not the one its plan files
 * give, then decide the gate on it as a wide wave's deciding job does:
 * write the pending fact, spend the approval and the overrides, keep the
 * decision record and the outcome. A wave its plan job ended is not
 * decided again; that end is this job's result, which its run record keeps.
 */
async function runOpWaveGatePhase(options: RunOpWaveOptions, dir: string): Promise<RunOpWaveResult> {
  const { spec, wave: k } = options;
  const cwd = options.cwd ?? process.cwd();
  const log = options.log ?? ((line: string) => console.error(line));
  const saved = readSavedOpWavePlan(options);
  // #4994: the plan job ran a held hook again under an approval an earlier gate job spent; this job writes how it ended.
  await writeHandedFinished(options, cwd, saved.holdsFinished, log);
  // #4992: a follow-on run's wave past the spec's is the rest wave's.
  const at = opWaveAt(spec, k);
  // #4992: a hook in the plan job held the wave on another gate it could not record; this job records it.
  const heldOn = saved.end?.exitCode === CHANT_EXIT.waiting ? saved.end.decision?.heldOn : undefined;
  if (saved.end && !(heldOn?.deferred && at)) {
    log(`wave ${k}: its plan job ended the wave with exit ${saved.end.exitCode}, so there is nothing to decide`);
    return saved.end;
  }
  if (!at) throw new Error(`Op waves "${spec.name}" has ${spec.waves.length} waves; there is no wave ${k}.`);
  const members = saved.members ?? [];
  // The runs the plan job planned, which a discovering wave found and the spec at the default branch may not list.
  const wave: OpWave = saved.end ? at : { ...at, runs: members.map((m) => ({ target: m.member, ...(m.op !== spec.op ? { op: m.op } : {}) })) };
  const blocked = saved.blocked ?? {};
  const result: RunOpWaveResult = { exitCode: 0, applied: [], failed: [], moved: [], hooks: [...(saved.end?.hooks ?? saved.hooks ?? [])], ...(saved.plans ? { plans: saved.plans } : {}) };
  const ctx: WaveContext = { spec, k, wave, cwd, exec: options.exec ?? spawnExec, log, result, options, gateRule: { approval: "ledger", base: "HEAD", neverOverMcp: spec.neverOverMcp === true } };
  // #4992: the rows a step's runs lease, as the plan job planned them.
  if (saved.steps?.length) ctx.steps = new Map(saved.steps.map((s) => [s.target, s]));
  const end = (r: RunOpWaveResult): RunOpWaveResult => {
    if (Object.keys(blocked).length > 0) r.blocked = { ...blocked, ...(r.blocked ?? {}) };
    writeOpWaveOutcome(options, dir, r);
    return r;
  };
  if (heldOn?.deferred) {
    // The decision is this job's own, from the rules at base: of the plan job's end it takes only the hold.
    const opened = await openWaveDecision(options, ctx, { evidence: false });
    if ("end" in opened) return end(opened.end);
    // #4994: an approved `record` hold, whose approval this job spends for the hook's re-run in the next run's plan job.
    if (heldOn.deferred.spend) {
      const spent = await spendDeferredHold(options, ctx, heldOn, log);
      if ("failed" in spent) return end(failed(ctx, `wave ${k} (${at.name}): ${spent.failed}`));
      return end(await decided(ctx, opened.go.decision, join(cwd, opWaveRecordPath(spec, k)), spent.heldOn));
    }
    const recorded = await recordDeferredHold(options, cwd, heldOn, ctx.gateRule, log);
    return end(await decided(ctx, opened.go.decision, join(cwd, opWaveRecordPath(spec, k)), recorded));
  }
  const opened = await openWaveDecision(options, ctx, { evidence: true });
  if ("end" in opened) return end(opened.end);
  const { rules, holds, decision } = opened.go;
  const digest = opWaveSetDigest(spec, members, saved.extras);
  const moved = savedPlansMoved(ctx, members);
  if (digest !== saved.digest || moved.length > 0) {
    log(
      `wave ${k} (${wave.name}): ` +
        (moved.length > 0 ? `the saved plan names plans its plan files do not hold (${moved.join(", ")})` : `the saved plan says digest ${saved.digest}, and its plans give ${digest}`) +
        ", so nothing is decided or applied; run the wave again",
    );
    return end({ ...result, exitCode: CHANT_EXIT.moved, moved: moved.length > 0 ? moved : members.map((m) => m.member) });
  }
  if (saved.discovered) decision.discovered = saved.discovered;
  if (saved.ciPolicySource) decision.ciPolicySource = saved.ciPolicySource;
  if (saved.report !== undefined) ctx.report = saved.report;
  if (saved.answerApprovals?.length) ctx.answerApprovals = saved.answerApprovals;
  const riskSettings = rules.holdsRefused ? undefined : opWaveHoldsAt(rules.holds, spec.holds)?.risk;
  if (riskSettings) {
    if (saved.risk) holds.push(...(await waveRiskOf(ctx, riskSettings, saved.risk, rules.base)).holds);
    else holds.push("risk: the plan job handed on no change set to score");
  }
  const planned: Extract<OpWavePlanned, { kind: "decide" }> = {
    kind: "decide",
    ctx,
    recordPath: join(cwd, opWaveRecordPath(spec, k)),
    rules,
    decision,
    holds: [...new Set([...holds, ...(saved.holds ?? [])])],
    before: saved.before ?? [],
    members,
    planned: new Map(members.map((m) => [m.member, m])),
    ...(saved.pending ? { pending: saved.pending } : {}),
    ...(saved.overriders ? { overriders: saved.overriders } : {}),
    ...(saved.overridersSource ? { overridersSource: saved.overridersSource } : {}),
    ...(saved.extras ? { extras: saved.extras } : {}),
    ...(saved.changeSet ? { changeSet: saved.changeSet } : {}),
  };
  const step = await decideOpWave(options, { k, pass: 0 }, planned, digest);
  return end("end" in step ? step.end : result);
}

/**
 * An applying job's run record port (#4987): a file in the outcome
 * directory, for the record job, in place of the ledger. #4992: with what
 * the job hands its record job under `handoff`, which the record job takes
 * off before it writes the record.
 */
function fileOpWaveRunPort(options: RunOpWaveOptions, handoff?: OpWaveSplitHandoff): OpWaveRunPort {
  const cwd = options.cwd ?? process.cwd();
  const outcomeDir = options.outcomeDir ?? opWaveOutcomeDir(options.spec);
  const dir = isAbsolute(outcomeDir) ? outcomeDir : join(cwd, outcomeDir);
  const part = { ...(options.group !== undefined ? { group: options.group } : {}), ...(options.share !== undefined ? { share: options.share } : {}) };
  return {
    async append(record) {
      mkdirSync(dir, { recursive: true });
      const file: OpWaveRunRecordFile = { ...record, ...(handoff && (handoff.releases?.length || handoff.heldOn) ? { handoff } : {}) };
      writeFileSync(join(dir, opWaveRunRecordFileName(options.wave, part)), JSON.stringify(file, null, 2) + "\n");
    },
  };
}

/** A run record file an applying job leaves (#4987), with its hand-off to the record job (#4992). */
type OpWaveRunRecordFile = OpRunRecordInput & { handoff?: OpWaveSplitHandoff };

/** The run records wave `k`'s applying jobs left under `dir` (#4987), at any depth up to four, the newest of each name, by name. */
function waveRunRecordFiles(dir: string, k: number, log: (line: string) => void): Array<{ name: string; record: OpWaveRunRecordFile }> {
  const newest = new Map<string, OpWaveRunRecordFile>();
  const walk = (at: string, depth: number): void => {
    let names: string[];
    try {
      names = readdirSync(at);
    } catch {
      return;
    }
    for (const name of names) {
      const abs = join(at, name);
      let isDir = false;
      try {
        isDir = statSync(abs).isDirectory();
      } catch {
        continue;
      }
      if (isDir) {
        if (depth < 4) walk(abs, depth + 1);
        continue;
      }
      if (OP_WAVE_RUN_RECORD_FILE.exec(name)?.[1] !== String(k)) continue;
      let record: OpWaveRunRecordFile;
      try {
        record = JSON.parse(readFileSync(abs, "utf-8")) as OpWaveRunRecordFile;
      } catch (err) {
        log(`wave ${k}: the run record ${abs} does not parse, so it is not written: ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      const had = newest.get(name);
      if (!had || had.ended <= record.ended) newest.set(name, record);
    }
  };
  walk(dir, 0);
  return [...newest].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, record]) => ({ name, record }));
}

/**
 * The record job of a split wave (#4987), at the default branch's code with
 * the token: write each run record the wave's applying jobs left to the run
 * ledger, and end as they did: 0 when each applied, else the first exit that
 * was not a failed run (a moved plan, a held or stood-down apply), else 1.
 * A record whose push never landed fails the job, as it fails a wave job.
 *
 * #4992: it also writes what the applying jobs handed it: the release
 * records of the runs they applied through the step, and the pending fact
 * of another gate a hook held the wave on (the wave then waits, exit 3).
 * Last it lets go of the rows the gate job leased, which the decision names.
 */
async function runOpWaveRecordPhase(options: RunOpWaveOptions): Promise<RunOpWaveResult> {
  const { spec, wave: k } = options;
  const cwd = options.cwd ?? process.cwd();
  const log = options.log ?? ((line: string) => console.error(line));
  const outcomeDir = options.outcomeDir ?? opWaveOutcomeDir(spec);
  const dir = isAbsolute(outcomeDir) ? outcomeDir : join(cwd, outcomeDir);
  const result: RunOpWaveResult = { exitCode: CHANT_EXIT.done, applied: [], failed: [], moved: [], hooks: [] };
  // The gate job's decision: the lease it took, and the rules a hold on another gate is recorded under.
  let decision: OpWaveDecision | undefined;
  try {
    decision = JSON.parse(readFileSync(join(cwd, opWaveRecordPath(spec, k)), "utf-8")) as OpWaveDecision;
  } catch {
    decision = undefined;
  }
  try {
    return await writeOpWaveRecords(options, { cwd, dir, log, result, decision });
  } finally {
    if (decision?.lease?.keys.length) await releaseSplitLease(cwd, decision.lease, k, log);
  }
}

/** {@link runOpWaveRecordPhase}'s writes, before it lets go of the lease. */
async function writeOpWaveRecords(
  options: RunOpWaveOptions,
  at: { cwd: string; dir: string; log: (line: string) => void; result: RunOpWaveResult; decision?: OpWaveDecision },
): Promise<RunOpWaveResult> {
  const { wave: k } = options;
  const { cwd, dir, log, result, decision } = at;
  const records = waveRunRecordFiles(dir, k, log);
  if (records.length === 0) {
    log(`wave ${k}: no applying job of it left a run record under ${relativeTo(cwd, dir)}, so there is none to write`);
    return { ...result, exitCode: CHANT_EXIT.failed };
  }
  const port = options.runs ?? (options.gates ? undefined : gitOpWaveRunPort({ cwd }));
  const codes: number[] = [];
  const releases: OpWaveReleaseRequest[] = [];
  const holds: OpWaveHeldOn[] = [];
  let lost = false;
  for (const { name, record: file } of records) {
    const { handoff, ...record } = file;
    releases.push(...(handoff?.releases ?? []));
    if (handoff?.heldOn?.deferred) holds.push(handoff.heldOn);
    const w = record.wave;
    codes.push(w?.exitCode ?? CHANT_EXIT.failed);
    result.applied.push(...(w?.applied ?? []));
    result.failed.push(...(w?.failed ?? []));
    result.moved.push(...(w?.moved ?? []));
    if (w?.blocked) result.blocked = { ...result.blocked, ...w.blocked };
    if (!port) continue;
    try {
      const wrote = await port.append(record);
      if (wrote && wrote.pushWarning) log(`wave ${k}: the run record ${name} was written and not pushed: ${wrote.pushWarning}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const never = err instanceof LifecyclePushLostError;
      if (never) lost = true;
      log(`wave ${k}: ${never ? `LifecyclePushLostError: the run record ${name} never reached the remote, so the job fails` : `could not record ${name} on the run ledger`}: ${message}`);
    }
  }
  // #4992: the release records of the runs the applying jobs applied through the step.
  const releasePort = options.releases === false ? undefined : (options.releases ?? (options.gates ? undefined : gitOpWaveReleasePort({ cwd })));
  if (releasePort && releases.length > 0) {
    const missed = await submitStepReleases(releasePort, releases, `wave ${k}`, log);
    for (const line of missed) log(line);
    if (missed.length > 0) lost = true;
  }
  // #5345: the dependents of what the applying jobs applied, planned again under the gate job's rule at base.
  await replanAfterWave(options, { cwd, log, env: options.spec.labels?.Env ?? decision?.name ?? options.spec.waves[k - 1]?.name ?? "local", k }, decision?.replanDependents, result.applied);
  // #4992: a hold on another gate an applying job's hook found waiting, recorded under the gate job's rules.
  for (const held of holds) {
    const rule = { approval: decision?.approval ?? "ledger", base: decision?.base ?? options.base ?? "HEAD", neverOverMcp: decision?.neverOverMcp === true || options.spec.neverOverMcp === true };
    await recordDeferredHold(options, cwd, held, rule, log);
  }
  result.exitCode = codes.every((c) => c === CHANT_EXIT.done) ? CHANT_EXIT.done : (codes.find((c) => c !== CHANT_EXIT.done && c !== CHANT_EXIT.failed) ?? CHANT_EXIT.failed);
  if (lost && result.exitCode === CHANT_EXIT.done) result.exitCode = CHANT_EXIT.failed;
  // #5047: how the apply under the gate job's applied line ended; an applying job that left no run record stopped, and says nothing.
  const line = decision ? remainderLine(decision) : undefined;
  if (line && !codes.includes(CHANT_EXIT.waiting)) {
    const applied = codes.every((c) => c === CHANT_EXIT.done) && result.failed.length === 0;
    await writeApplyFinished(options, { spec: options.spec, k, wave: { name: decision!.name }, cwd, log }, line, applied ? "applied" : "failed");
  }
  log(`wave ${k}: wrote the run record${records.length === 1 ? "" : "s"} of ${records.length} applying job${records.length === 1 ? "" : "s"}; the wave ends with exit ${result.exitCode}`);
  return result;
}

/** The wave engine's loop over this module's steps, from `options.wave` on, with the runs in `skip` left out of that wave. */
async function runOpWaveLoop(options: RunOpWaveOptions, log: (line: string) => void, applied: string[], skip: ReadonlyMap<string, string>): Promise<RunOpWaveResult> {
  const { spec } = options;
  const last = spec.waves[spec.waves.length - 1]!;
  const rest: NonNullable<RunOpWaveResult["rest"]> = [];
  // #4555: each wave a `rest` job walks keeps its targets' times.
  const targets: Record<string, OpRunWaveTarget> = {};
  const result = await runWaveLoop<OpWavePlanned, OpWaveDecided, RunOpWaveResult>({
    first: options.wave,
    plan: (at) => planOpWave(options, at, at.k === options.wave ? skip : undefined),
    // A share job applies under the digest its deciding job recorded; it does not take the set digest again.
    digest: (_at, planned) => (planned.kind === "share" ? planned.decision.digest : opWaveSetDigest(spec, planned.members, planned.extras)),
    decide: (at, planned, digest) => (planned.kind === "share" ? shareUnmoved(planned) : decideOpWave(options, at, planned, digest)),
    apply: (_at, planned, decided) => applyOpWave(options, planned, decided),
    // #4987: an applying job of a split wave has no plan of its own to make again.
    replan: (_at, outcome) => outcome.replan !== undefined && options.phase !== "apply",
    maxPasses: OP_WAVE_MAX_REPLANS,
    passesSpent({ k }, outcome) {
      log(`wave ${k}: its apply asked to plan again ${OP_WAVE_MAX_REPLANS} times, so the wave stops here`);
      outcome.exitCode = 1;
      return outcome;
    },
    replanning({ k }, outcome) {
      log(`wave ${k}: the apply applied nothing and asks to plan again${outcome.replan!.reason ? ` (${outcome.replan!.reason})` : ""}; planning again`);
    },
    onward(k, outcome) {
      applied.push(...outcome.applied);
      Object.assign(targets, outcome.targets ?? {});
      // #3821: a `rest` wave goes on through the waves its plan command found.
      const found = outcome.decision?.discovered?.waves;
      const onward = k >= spec.waves.length && last.rest === true && options.share === undefined && options.group === undefined && !options.decide && options.phase === undefined && outcome.exitCode === 0 && found !== undefined && k < found;
      if (rest.length > 0 || onward) rest.push({ wave: k, exitCode: outcome.exitCode, ...(outcome.decision ? { digest: outcome.decision.digest } : {}) });
      if (onward) log(`wave ${k} applied; the plan found ${found} waves, so this job goes on to wave ${k + 1}`);
      return onward;
    },
  });
  const timed = { ...targets, ...(result.targets ?? {}) };
  return { ...result, applied, ...(rest.length > 0 ? { rest } : {}), ...(Object.keys(timed).length > 0 ? { targets: timed } : {}) };
}

/** What the earlier outcome files hold for a job (#4322): the runs they block, or why the job does not run at all. */
interface OpWaveBefore {
  /** Each blocked run of this wave, with the run whose failure blocked it. */
  blocked: Map<string, string>;
  /** Set when the job runs nothing: its exit code, the log line, and the outcomes it writes. */
  stop?: { exitCode: number; line: string; members: Record<string, WaveMemberOutcome> };
}

/**
 * Read the outcome files under `dir` for wave `k`'s job (#4322). A wave or
 * deciding job reads the earlier waves': with none at all (a pipeline
 * rendered before #4322, or a job run by hand) every earlier run counts as
 * applied, as `needs:` used to promise. An earlier run that waits at its gate
 * stops this wave (exit 3), and one that was refused, held, stood down or
 * moved, or whose share never reported, stops it too (exit 1): only a failure
 * lets the waves after it go on. Otherwise a run whose `dependsOn` names a
 * run that failed or was blocked is blocked, and so is one that depends on
 * it. A share job reads its deciding job's file instead: the runs it blocked
 * stay blocked, and a run that job failed on stops the share (exit 1), so a
 * decision record it left behind before failing applies nothing.
 */
function opWaveBefore(options: RunOpWaveOptions, dir: string): OpWaveBefore {
  const { spec, wave: k } = options;
  const wave = opWaveAt(spec, k);
  if (!wave) return { blocked: new Map() };
  // #4987: a split wave's applying job reads its gate job's outcome, as a share reads its deciding job's.
  if (options.share !== undefined || options.group !== undefined || options.phase === "apply") {
    const decided = readWaveOutcomeFile([dir], waveOutcomeFileName(k));
    if (!decided) return { blocked: new Map() };
    const blocked = new Map<string, string>();
    const held: Array<[string, WaveMemberOutcome]> = [];
    for (const [target, o] of Object.entries(decided.members)) {
      if (o.status === "blocked") blocked.set(target, o.by ?? target);
      // A wave that waits or was refused says so in its decision record, which the share reads as before.
      else if (o.status !== "decided" && o.status !== "waiting" && o.status !== "refused") held.push([target, o]);
    }
    if (held.length === 0) return { blocked };
    const line = `${shareLabel(options)} of wave ${k} (${wave.name}) applies nothing: its deciding job did not decide ${held.map(([t, o]) => `${t} (${o.status})`).join(", ")}`;
    return { blocked, stop: { exitCode: 1, line, members: { ...decided.members } } };
  }
  if (k === 1) return { blocked: new Map() };
  const { members } = earlierWaveOutcomes([dir], k);
  if (members.size === 0) return { blocked: new Map() };
  const held = [...members].filter(([, o]) => !passesThrough(o) && o.status !== "failed" && o.status !== "blocked");
  if (held.length > 0) {
    const waiting = held.filter(([, o]) => o.status === "waiting");
    const shown = (waiting.length > 0 ? waiting : held).map(([t, o]) => `${t} (wave ${o.wave}${waiting.length > 0 ? "" : `, ${o.status}`})`).join(", ");
    const line = waiting.length > 0
      ? `Nothing in wave ${k} (${wave.name}) ran: ${shown} waits at its gate. Approve it and run that wave's job again, then this one.`
      : `Nothing in wave ${k} (${wave.name}) ran: ${shown} did not apply, and only a failure lets the waves after it go on.`;
    const status = waiting.length > 0 ? "waiting" : "not-applied";
    return { blocked: new Map(), stop: { exitCode: waiting.length > 0 ? CHANT_EXIT.waiting : CHANT_EXIT.failed, line, members: Object.fromEntries((wave.runs ?? []).map((r) => [r.target, { status }])) } };
  }
  const runs = wave.runs ?? [];
  const index = new Map(runs.map((r, i) => [r.target, i]));
  const ownBefore = (i: number, dep: string): boolean => (index.get(dep) ?? Infinity) < i;
  const upstreams = new Map(runs.map((r, i) => [r.target, (r.dependsOn ?? []).filter((d) => !ownBefore(i, d))]));
  const blocked = blockedMembers(runs.map((r) => r.target), upstreams, new Set([...upstreams.values()].flat()), members);
  // A run listed before this one in its own wave and blocked blocks it too, by the same failure.
  runs.forEach((run, i) => {
    if (blocked.has(run.target)) return;
    const dep = (run.dependsOn ?? []).filter((d) => ownBefore(i, d) && blocked.has(d)).sort()[0];
    if (dep !== undefined) blocked.set(run.target, blocked.get(dep)!);
  });
  return { blocked };
}

/** The runs a decision covers, with the ones its deciding job blocked: the wave as the change's own spec lists it. */
function decidedRuns(decision: OpWaveDecision, blocked: Iterable<string>): OpWaveRun[] {
  return [...new Set([...decision.members.map((m) => m.member), ...blocked])].map((target) => ({ target }));
}

/** The runs of wave `options.wave` this job holds (#4322): its slice for a share job, every run otherwise. Empty for a discovering wave. */
function jobRuns(options: RunOpWaveOptions, runs?: readonly OpWaveRun[]): string[] {
  const wave = opWaveAt(options.spec, options.wave);
  if (!wave) return [];
  const all = runs ?? (wave.discover ? [] : wave.runs);
  if (options.share === undefined && options.group === undefined) return all.map((r) => r.target);
  const group = options.group === undefined ? undefined : wave.jobs?.find((g) => g.name === options.group);
  if (options.group !== undefined && !group) return [];
  const shares = group ? (group.shares ?? 1) : (wave.shares ?? 1);
  return opWaveShare(group ? opWaveGroupRuns(group, all) : all, options.share ?? 1, shares).map((r) => r.target);
}

/**
 * Write this job's outcome file (#4322): each of its runs' outcome, from how
 * the job ended. `members`, when given, is written as it is.
 */
function writeOpWaveOutcome(options: RunOpWaveOptions, dir: string, result: RunOpWaveResult, members?: Record<string, WaveMemberOutcome>): void {
  const out: Record<string, WaveMemberOutcome> = { ...(members ?? {}) };
  if (!members) {
    // #4987: a split wave's gate job decides the runs its plan job planned, which the spec at the default branch may not list.
    // An applying job that starts a machine runs at the default branch too, and cuts its share as the machine does.
    const found = options.phase === "apply" && options.host && result.decision
      ? decidedRuns(result.decision, Object.keys(result.blocked ?? {}))
      : result.decision?.discovered !== undefined || (options.phase === "gate" && result.decision) ? result.decision.members.map((m) => ({ target: m.member })) : undefined;
    const targets = new Set([...jobRuns(options, found), ...result.applied, ...result.failed, ...result.moved, ...Object.keys(result.blocked ?? {})]);
    const applied = new Set(result.applied);
    const failed = new Set(result.failed);
    const moved = new Set(result.moved);
    const otherwise: WaveMemberOutcome["status"] =
      result.exitCode === 0 ? (options.decide ? "decided" : "unchanged")
      : result.exitCode === CHANT_EXIT.waiting ? "waiting"
      : result.exitCode === CHANT_EXIT.denied || result.exitCode === CHANT_EXIT.declined || result.decision?.refused?.reason === "moved" ? "refused"
      : result.exitCode >= CHANT_EXIT.moved && result.exitCode <= CHANT_EXIT.superseded ? "not-applied"
      : "failed";
    for (const t of targets) {
      const by = result.blocked?.[t];
      out[t] = by !== undefined ? { status: "blocked", by } : applied.has(t) ? { status: "applied" } : failed.has(t) ? { status: "failed" } : moved.has(t) && result.decision?.refused?.reason !== "moved" ? { status: "not-applied" } : { status: otherwise };
    }
  }
  const part = { ...(options.group !== undefined ? { group: options.group } : {}), ...(options.share !== undefined ? { share: options.share } : {}), ...(options.phase === "apply" ? { apply: true } : {}) };
  try {
    mkdirSync(dir, { recursive: true });
    writeWaveOutcomeFile(dir, options.wave, part, out, options.now ?? new Date().toISOString());
  } catch (err) {
    (options.log ?? ((line: string) => console.error(line)))(`wave ${options.wave}: could not write its outcome file in ${dir}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** What a share or job group's job calls itself in the log: `share 2`, `job group "prod"`, `share 2 of job group "prod"`. */
function shareLabel(options: Pick<RunOpWaveOptions, "share" | "group">): string {
  // #4987: a split wave's own applying job is neither a share nor a group's.
  if (options.group === undefined && options.share === undefined) return "the applying job";
  if (options.group === undefined) return `share ${options.share}`;
  return `${options.share !== undefined ? `share ${options.share} of ` : ""}job group "${options.group}"`;
}

/** How many times one wave job plans again when its apply asks to (#3821). */
export const OP_WAVE_MAX_REPLANS = 10;

/**
 * What planning one pass of a wave gave. `decide`: the deciding job (or a
 * narrow wave's only job), with the rules read at base and the decision it
 * fills in. `share`: a share job (`--share i`), with its deciding job's
 * decision and the slice it planned again.
 */
type OpWavePlanned =
  | {
      kind: "decide";
      ctx: WaveContext;
      recordPath: string;
      rules: OpWaveBaseRules;
      decision: OpWaveDecision;
      /** The holds so far: the hooks at base that cannot be run (#3762). */
      holds: string[];
      /** The holds of the before-plan hooks. */
      before: string[];
      members: OpWaveMember[];
      planned: Map<string, OpWaveMember>;
      pending?: Record<string, unknown>;
      overriders?: string[];
      overridersSource?: string;
      extras?: WaveMember[];
      changeSet?: ChangeSetDocument;
    }
  | {
      kind: "share";
      ctx: WaveContext;
      decision: OpWaveDecision;
      slice: OpWaveRun[];
      planned: Map<string, OpWaveMember>;
      /** The holds of the before-plan and after-plan hooks. */
      holds: string[];
    };

/** What a decided wave applies: these runs, with the holds of the hooks so far, writing the record at `recordPath` when the job owns it. */
interface OpWaveDecided {
  runs: readonly OpWaveRun[];
  earlierHolds: readonly string[];
  recordPath?: string;
}

/**
 * Read wave `k`'s rules at base and open its decision: the policy, the
 * approval mode, the hooks and the points, checked as the wave plans
 * (#3836, #4290, #4870), with the holds the rules give. Ends the wave when
 * the rules cannot be read or refuse it. The plan job and the gate job of a
 * split wave both read them (#4987); `evidence: false` leaves the evidence
 * the commit needs to the gate job.
 */
async function openWaveDecision(
  options: RunOpWaveOptions,
  ctx: WaveContext,
  opts: { evidence: boolean },
): Promise<WaveStep<{ rules: OpWaveBaseRules; holds: string[]; decision: OpWaveDecision }, RunOpWaveResult>> {
  const { spec, k, wave, cwd, log } = ctx;
  const rules = readOpWavePolicy(options.specFile, wave.name, options.base ?? spec.base ?? "HEAD^1", cwd, options.show);
  const { policy, approval, source, base } = rules;
  const neverOverMcp = rules.neverOverMcp || spec.neverOverMcp === true;
  ctx.gateRule = { approval, base, neverOverMcp };
  noteHooksAtBase(ctx, rules);
  // #5488: a repository's first commit has nothing reviewed before it, so its own spec does not set its gate.
  if (isEmptyBase(base)) log(`wave ${k} (${wave.name}): gate ${policy}: this commit has no parent, so the spec is absent at base and the wave waits for a person's approval`);
  // #3836: a point at base that cannot be asked fails the wave; the ledger never stands in for it.
  if (rules.pointRefused) return { end: failed(ctx, `wave ${k} (${wave.name}): ${rules.pointRefused}, so nothing in it was planned or applied`) };
  // #4290: rules at base that cannot be read fail the wave; fewer approvers never stand in for them.
  if (rules.quorumRefused) return { end: failed(ctx, `wave ${k} (${wave.name}): ${rules.quorumRefused}, so nothing in it was planned or applied`) };
  if (rules.quorum && rules.point) return { end: failed(ctx, `wave ${k} (${wave.name}): approvals.quorum and a decision point are both set at ${base.slice(0, 12)}; a gate that asks a point takes its deciders from the point, so nothing in it was planned or applied`) };
  // #4870: the checks whose evidence the commit needs, read at base, before anything is planned.
  if (rules.evidenceRefused) return { end: failed(ctx, `wave ${k} (${wave.name}): ${rules.evidenceRefused}, so nothing in it was planned or applied`) };
  if (rules.evidenceRequires && opts.evidence) {
    const refused = await opWaveEvidenceRefusal(cwd, options.head ?? "HEAD", base, rules.evidenceRequires);
    if (refused) return { end: failed(ctx, `wave ${k} (${wave.name}): ${refused}, so nothing in it was planned or applied`) };
  }
  if (JSON.stringify(spec.approvals?.quorum ?? null) !== JSON.stringify(rules.quorum ?? null)) {
    log(`wave ${k} (${wave.name}): its approval rules are read at ${base.slice(0, 12)}, and this change's differ; the ones at base hold`);
  }
  const own = opWavePointAt(spec, wave.name);
  if (JSON.stringify(own) !== JSON.stringify(rules.point)) {
    log(`wave ${k} (${wave.name}): its gate's decision point is read at ${base.slice(0, 12)} (${rules.point?.name ?? "none"}), and this change's differs (${own?.name ?? "none"}); the one at base holds`);
  }
  const holds: string[] = [];
  if (rules.hooksRefused) {
    holds.push(rules.hooksRefused);
    log(`wave ${k} (${wave.name}): ${rules.hooksRefused}, so none run and the wave waits for an approval`);
  }
  const hooks = Object.fromEntries(Object.entries(rules.hooks).filter(([, list]) => list.length > 0));
  const decision: OpWaveDecision = {
    wave: k,
    name: wave.name,
    op: spec.name,
    gate: opWaveGateName(spec, k),
    policy,
    approval,
    policySource: source,
    base,
    digest: "",
    members: [],
    status: "not-required",
    ...(options.promotionId !== undefined ? { promotionId: options.promotionId } : {}),
    ...(Object.keys(hooks).length > 0 ? { hooks } : {}),
    ...(rules.spend ? { spend: "base" as const } : spec.approvals?.spend === true ? { spend: "change" as const } : {}),
    ...(rules.remainder ? { remainder: true as const } : {}),
    ...(rules.spendStanding ? { spendStanding: true as const } : {}),
    ...(rules.applyHooksRunBy === "apply" ? { applyHooksRunBy: "apply" as const } : {}),
    ...(spec.digest?.over === "changing" ? { digestOver: "changing" as const } : {}),
    ...(neverOverMcp ? { neverOverMcp: true as const } : {}),
    ...(rules.point ? { point: { ...rules.point } } : {}),
    ...(rules.failureTolerance !== undefined ? { failureTolerance: rules.failureTolerance } : {}),
    ...(rules.replanDependents ? { replanDependents: [...rules.replanDependents] } : {}),
  };
  return { go: { rules, holds, decision } };
}

/**
 * Plan wave `k`: read its rules at base and run the before-plan hooks
 * around planning its runs, or for a share job, read the deciding job's
 * decision and plan the share's slice between its hooks. Ends the wave when
 * a hook fails or holds it on another gate, or a share's decision waits or
 * was refused.
 */
async function planOpWave(options: RunOpWaveOptions, { k, pass }: WaveAttempt<RunOpWaveResult>, skip?: ReadonlyMap<string, string>): Promise<WaveStep<OpWavePlanned, RunOpWaveResult>> {
  const { spec } = options;
  const cwd = options.cwd ?? process.cwd();
  const exec = options.exec ?? spawnExec;
  const log = options.log ?? ((line: string) => console.error(line));
  const last = spec.waves[spec.waves.length - 1]!;
  // #3821: past the spec's waves, a `rest` wave stands for each wave its plan command found.
  let wave = spec.waves[k - 1] ?? (last.rest ? last : undefined);
  if (!wave) throw new Error(`Op waves "${spec.name}" has ${spec.waves.length} waves; there is no wave ${k}.`);
  // #3914: a job group's job is a share job over the group's runs, split by the group's own shares.
  const group = options.group === undefined ? undefined : wave.jobs?.find((g) => g.name === options.group);
  if (options.group !== undefined && !group) {
    const names = (wave.jobs ?? []).map((g) => g.name);
    throw new Error(`wave ${k} (${wave.name}) has ${names.length > 0 ? `the job groups ${names.join(", ")}` : "no job groups"}; there is no group "${options.group}".`);
  }
  if (options.share !== undefined && options.group === undefined && wave.jobs !== undefined) {
    throw new Error(`wave ${k} (${wave.name}) is split into job groups; name the group a share belongs to with --group.`);
  }
  const shares = group ? (group.shares ?? 1) : (wave.shares ?? 1);
  if (options.share !== undefined && (options.share < 1 || options.share > shares)) {
    throw new Error(`${group ? `job group "${group.name}" of ` : ""}wave ${k} (${wave.name}) has ${shares} share${shares === 1 ? "" : "s"}; there is no share ${options.share}.`);
  }
  const part = shareLabel(options);
  const recordPath = join(cwd, opWaveRecordPath(spec, k));
  const result: RunOpWaveResult = { exitCode: 0, applied: [], failed: [], moved: [], hooks: [] };
  const ctx: WaveContext = { spec, k, wave, cwd, exec, log, result, options, gateRule: { approval: "ledger", base: "HEAD", neverOverMcp: spec.neverOverMcp === true } };
  if (pass > 0) log(`wave ${k} (${wave.name}): plan ${pass + 1}`);

  // #4987: a split wave's applying job applies under its gate job's decision, as a share does.
  if (options.share !== undefined || group !== undefined || options.phase === "apply") {
    let decision: OpWaveDecision;
    try {
      decision = JSON.parse(readFileSync(recordPath, "utf-8")) as OpWaveDecision;
    } catch {
      throw new Error(`${part} of wave ${k} (${wave.name}) found no decision at ${opWaveRecordPath(spec, k)}. Run the deciding job first.`);
    }
    // On a runtime's machine: the forge's waiting job runs these itself, with its own token.
    if (options.hosted && decision.hooks?.["after-apply"]?.some((h) => h.runsOn === "forge")) {
      decision.hooks = { ...decision.hooks, "after-apply": decision.hooks["after-apply"].filter((h) => h.runsOn !== "forge") };
    }
    result.decision = decision;
    ctx.gateRule = { approval: decision.approval, base: decision.base, neverOverMcp: decision.neverOverMcp === true };
    if (decision.status === "waiting" || decision.status === "refused") {
      log(`wave ${k} (${wave.name}) is ${decision.status === "refused" ? (decision.refused?.reason === "moved" ? "refused, its plans moved since the pull request previewed them" : "refused by its policy") : `waiting on ${decision.heldOn?.gate ?? decision.gate}`}; nothing applied. ${decision.approve ?? ""}`.trim());
      return { end: { ...result, exitCode: decision.status === "refused" ? refusedExit(decision) : CHANT_EXIT.waiting } };
    }
    // The share runs the hooks its deciding job read at base, around its own slice.
    if (wave.discover) {
      // #3821: a discovering wave's runs are the ones its deciding job planned.
      wave = { ...wave, runs: decision.members.map((m) => ({ target: m.member, ...(m.op !== spec.op ? { op: m.op } : {}) })) };
      ctx.wave = wave;
    }
    const whole = opWaveShare(group ? opWaveGroupRuns(group, wave.runs) : wave.runs, options.share ?? 1, shares);
    if (group && whole.length === 0) {
      log(`${part} of wave ${k} (${wave.name}) holds none of the wave's runs; nothing to apply`);
      return { end: result };
    }
    // #4322: the runs its deciding job blocked are neither planned nor applied here.
    const slice = whole.filter((r) => !skip?.has(r.target));
    if (slice.length === 0) return { end: result };
    // #4987: an applying job of a split wave plans nothing and runs no plan hooks (its plan and gate jobs did): it takes
    // the plan files the plan job saved, and shareUnmoved applies those whose digest the decision holds.
    // On a runtime's machine there are no plan files either: the decision came with it, and the runs are planned again there.
    if (options.phase === "apply" && (spec.step || options.hosted)) {
      // #4992: a step's plan lives in the process that made it (the engine's saved plan, the artifact it hands its
      // apply), so the applying job plans its runs again through the step, as a share does, and shareUnmoved applies
      // each whose plan digest the decision holds. Its hooks ran in the plan and gate jobs.
      if (spec.step) ctx.steps = new Map();
      const { members } = await planWaveRuns(ctx, slice);
      return { go: { kind: "share", ctx, decision, slice, planned: new Map(members.map((m) => [m.member, m])), holds: [] } };
    }
    if (options.phase === "apply") {
      const saved = savedRunPlans(ctx, slice);
      if ("failed" in saved) return { end: failed(ctx, saved.failed) };
      return { go: { kind: "share", ctx, decision, slice, planned: saved.planned, holds: [] } };
    }
    const before = await runBeforePlanHooks(ctx, decision.hooks, slice);
    if (before.failed) return { end: failed(ctx, `a hook before the plan failed, so nothing in ${part} of wave ${k} was planned or applied`) };
    if (before.waitingOn) return { end: await waitOnOther(ctx, decision, before.waitingOn) };
    if (spec.step) ctx.steps = new Map();
    const { members, parts: sliceParts } = await planWaveRuns(ctx, slice);
    // #4614: the after-plan hooks in the job's process, over the share's own plans.
    const inProcess = await runAfterPlan(ctx, members, sliceParts, new Map());
    if (inProcess.failed) return { end: failed(ctx, `${inProcess.failed}, so nothing in ${part} of wave ${k} was applied`) };
    const planned = new Map(members.map((m) => [m.member, m]));
    const after = await runHooks(ctx, "after-plan", decision.hooks?.["after-plan"], slice, planned);
    if (after.failed) return { end: failed(ctx, `a hook after the plan failed, so nothing in ${part} of wave ${k} was applied`) };
    if (after.waitingOn) return { end: await waitOnOther(ctx, decision, after.waitingOn) };
    return { go: { kind: "share", ctx, decision, slice, planned, holds: [...before.holds, ...inProcess.holds, ...after.holds] } };
  }

  // The policy, the approval mode and the hooks, read at base before anything runs.
  // #4987: a split wave's plan job leaves the evidence its commit needs to the gate job, which can fetch the notes.
  const opened = await openWaveDecision(options, ctx, { evidence: options.phase !== "plan" });
  if ("end" in opened) return opened;
  const { rules, holds, decision } = opened.go;
  const { base } = rules;
  if (skip?.size && !wave.discover) {
    // #4322: a run a failure blocked is neither planned nor in the set digest.
    wave = { ...wave, runs: wave.runs.filter((r) => !skip.has(r.target)) };
    ctx.wave = wave;
  }
  const before = await runBeforePlanHooks(ctx, rules.hooks, wave.runs);
  if (before.failed) return { end: failed(ctx, `a hook before the plan failed, so nothing in wave ${k} was planned or applied`) };
  // #4926: the policy step records no decision; the wave's own step does.
  if (before.waitingOn && options.policyOnly) return { end: failed(ctx, `wave ${k} (${wave.name}): a hook before the plan waits on ${before.waitingOn}, so its policy did not run`) };
  if (before.waitingOn && options.phase === "plan") {
    // #4992: the plan job ends the wave waiting on the other gate; its gate job records that gate's pending fact and the decision.
    markHeldOn(decision, before.waitingOn);
    return { end: { ...result, decision, exitCode: CHANT_EXIT.waiting } };
  }
  if (before.waitingOn) return { end: await decided(ctx, decision, recordPath, before.waitingOn) };
  if (spec.step) ctx.steps = new Map();
  const { members, pending: planPending, overriders: planOverriders, overridersSource: planOverridersSource, extras: planExtras, waves: found, changeSet, parts } = await planWaveRuns(ctx, wave.runs, wave.discover === true);
  // #4545: the holds at base (else the change's), run over the plans before the gate decides.
  let extras = planExtras;
  let policyRows = new Map<string, OpRunPolicyRow>();
  if (rules.holdsRefused) {
    holds.push(rules.holdsRefused);
    log(`wave ${k} (${wave.name}): ${rules.holdsRefused}, so none runs and the wave waits for an approval`);
  } else {
    const held = await runWaveHolds(ctx, opWaveHoldsAt(rules.holds, spec.holds), members, parts, base);
    if ("failed" in held) return { end: failed(ctx, held.failed) };
    holds.push(...held.holds);
    if (held.extras.length > 0) extras = [...(extras ?? []), ...held.extras];
    policyRows = held.rows;
    // #4613: the decision names the shared policy commit its runs were judged by.
    if (held.policySource) decision.ciPolicySource = held.policySource;
  }
  // #4926: the policy step ends here, with the rows its result stands for.
  if (options.policyOnly) return { end: { ...result, policyRows: [...policyRows.values()] } };
  // #4870: with a runner key, the wave's plan and policy checks are signed over its commit;
  // #4926: with an evidence job after it, the plan's claim file is left for that job.
  await signOpWaveChecks({ cwd, head: options.head ?? "HEAD", base, wave: wave.name, planDigest: opWaveSetDigest(spec, members), policyRows, log, checksDir: join(cwd, opWaveChecksDir(spec)) });
  // #4614: the after-plan hooks in the job's process, before the set digest and the gate.
  const inProcess = await runAfterPlan(ctx, members, parts, policyRows);
  if (inProcess.failed) return { end: failed(ctx, `${inProcess.failed}, so nothing in wave ${k} was approved or applied`) };
  holds.push(...inProcess.holds);
  // #4842: what the hooks added to the wave as a whole, over what a plans file gave.
  const answer = inProcess.wave;
  holds.push(...(answer?.holds ?? []));
  const pending = answer?.pending ? { ...planPending, ...answer.pending } : planPending;
  const overriders = answer?.overriders ?? planOverriders;
  const overridersSource = answer?.overriders ? answer.overridersSource : planOverridersSource;
  if (answer?.members.length) {
    const named = new Set((extras ?? []).map((m) => m.member));
    const clash = answer.members.find((m) => named.has(m.member));
    if (clash) return { end: failed(ctx, `wave ${k} (${wave.name}): an after-plan hook and the wave's holds both name the digest member ${clash.member}, so nothing in it was approved or applied`) };
    extras = [...(extras ?? []), ...answer.members];
  }
  if (answer?.report !== undefined) ctx.report = answer.report;
  if (answer?.approvals.length) ctx.answerApprovals = answer.approvals;
  if (wave.discover) {
    wave = { ...wave, runs: members.map((m) => ({ target: m.member, ...(m.op !== spec.op ? { op: m.op } : {}) })) };
    ctx.wave = wave;
    decision.discovered = { ...(found !== undefined ? { waves: found } : {}) };
    log(`wave ${k} (${wave.name}): the plan found ${members.length} run${members.length === 1 ? "" : "s"}${found !== undefined ? ` of ${found} waves` : ""}${members.length ? `: ${members.map((m) => m.member).join(", ")}` : ""}`);
    // #3914: each run found is in exactly one job group, or no group's job could apply it.
    const problem = wave.jobs ? opWaveGroupsProblem(wave, members.map((m) => m.member)) : undefined;
    if (problem) return { end: failed(ctx, `wave ${k} (${wave.name}): ${problem}, so nothing in it was applied`) };
  }
  const planned = new Map(members.map((m) => [m.member, m]));
  return {
    go: {
      kind: "decide",
      ctx,
      recordPath,
      rules,
      decision,
      holds,
      before: before.holds,
      members,
      planned,
      ...(pending ? { pending } : {}),
      ...(overriders ? { overriders } : {}),
      ...(overridersSource ? { overridersSource } : {}),
      ...(extras ? { extras } : {}),
      ...(changeSet ? { changeSet } : {}),
    },
  };
}

/**
 * A share job's decision is its deciding job's: it applies the runs of its
 * slice whose plan has not moved since, and names each one that has.
 */
async function shareUnmoved(planned: Extract<OpWavePlanned, { kind: "share" }>): Promise<WaveStep<OpWaveDecided, RunOpWaveResult>> {
  const { ctx, decision, slice, holds } = planned;
  const decidedDigests = new Map(decision.members.map((m) => [m.member, m.planDigest]));
  const unmoved: OpWaveRun[] = [];
  for (const run of slice) {
    const now = planned.planned.get(run.target)!;
    if (decidedDigests.get(run.target) !== now.planDigest && ctx.options.phase === "apply" && decision.remainder && decision.changes) {
      // #5047: a split wave's applying job run again after it stopped: a plan that makes only changes the decision recorded is their rest.
      const cover = opWaveRunCovered(decision.changes, run.target, now, ctx.steps);
      if (cover.covered && now.empty === true) {
        ctx.log(`${run.target}: its plan moved since wave ${ctx.k} was decided and changes nothing now, so every change the decision recorded for it is done`);
        continue;
      }
      if (cover.covered) {
        ctx.log(`${run.target}: its plan moved since wave ${ctx.k} was decided; ${cover.done.length} of the changes the decision recorded for it are done and it makes the other ${cover.remaining.length}, so it applies under the decision's approval`);
        unmoved.push(run);
        continue;
      }
      ctx.log(`${run.target}: its plan moved since wave ${ctx.k} was decided, and ${cover.why}`);
    }
    if (decidedDigests.get(run.target) !== now.planDigest) {
      ctx.log(
        `${run.target}: its plan moved since wave ${ctx.k} was decided, so it was not applied. ` +
          `decided: ${decidedDigests.get(run.target) ?? "(not in the decision)"}; planned now: ${now.planDigest}`,
      );
      ctx.result.moved.push(run.target);
      continue;
    }
    unmoved.push(run);
  }
  return { go: { runs: unmoved, earlierHolds: holds } };
}

/**
 * Decide wave `k` against its set digest: run the after-plan hooks, settle
 * the product's denials and the gate under the rules read at base, write the
 * decision record and run the after-gate hooks. Ends the wave when it waits,
 * is refused or failed, and for a deciding job (`--decide`), which spends the
 * approval and overrides its shares apply under and applies nothing.
 */
async function decideOpWave(
  options: RunOpWaveOptions,
  { prior }: WaveAttempt<RunOpWaveResult>,
  planned: Extract<OpWavePlanned, { kind: "decide" }>,
  digest: string,
): Promise<WaveStep<OpWaveDecided, RunOpWaveResult>> {
  const { ctx, recordPath, decision, holds, members, pending, overriders, overridersSource, extras } = planned;
  const { k, wave, log, result } = ctx;
  const { policy, source, base } = planned.rules;
  decision.digest = digest;
  decision.members = members;
  // #4290: the rules at base whose targets glob matches one of the wave's runs.
  const takes = planned.rules.quorum ? quorumRulesFor(planned.rules.quorum, members.map((m) => m.member)) : [];
  // #5325: an over risk adds its rules on top of the wave's own, and records the score.
  if (ctx.risk) decision.risk = ctx.risk;
  if (ctx.riskQuorum?.length) takes.push(...quorumRulesFor(ctx.riskQuorum, members.map((m) => m.member)));
  if (takes.length > 0) decision.quorum = takes;
  // terragucci issue 1303: a wave no rule covers still leaves the involved out, and counts a review the product recorded.
  if (takes.length > 0 || opWaveOneApprover(decision.approval, planned.rules)) {
    if (planned.rules.reviewLedger) decision.reviewLedger = planned.rules.reviewLedger;
    if (planned.rules.involved) decision.involved = planned.rules.involved;
  }
  if (extras) decision.extras = extras;
  if (pending) decision.pending = pending;
  if (planned.changeSet) await storeWaveChangeSet(options, ctx, decision, planned.changeSet);
  // #4550: a pull-request wave checks the pull request's approval against the plans file's change set.
  if (planned.changeSet) ctx.changeSetDoc = planned.changeSet;
  if (decision.approval === "pull-request" && planned.rules.pullRequestGate) decision.pullRequestGate = planned.rules.pullRequestGate;
  const after = await runHooks(ctx, "after-plan", planned.rules.hooks["after-plan"], wave.runs, planned.planned, digest);
  if (after.failed) return { end: failed(ctx, `a hook after the plan failed, so nothing in wave ${k} was applied`) };
  holds.push(...planned.before, ...after.holds);
  // #4294: a run the product's policy holds makes the wave wait for a person, as a held hook does.
  for (const m of members) if (m.held) holds.push(`policy on ${m.member} (${m.held.rules.join(", ")})${m.held.reason ? `: ${m.held.reason}` : ""}`);
  if (holds.length > 0) decision.heldBy = holds;
  if (after.waitingOn) return { end: await decided(ctx, decision, recordPath, after.waitingOn) };
  // #3821: a run the product's policy denied applies only under an override; with none the wave is refused, and no approval is waited for.
  const was = prior?.decision;
  const kept = was !== undefined && (was.status === "approved" || was.status === "not-required") && was.digest === digest;
  if (kept) {
    // The overrides this job applied under, and spent, still let the same plans through.
    const byRun = new Map(was.members.map((m) => [m.member, m.override]));
    for (const m of members) if (m.denied && byRun.get(m.member)) m.override = byRun.get(m.member);
    if (was.overridesSpentAt) decision.overridesSpentAt = was.overridesSpentAt;
  }
  if (members.some((m) => m.denied && !m.override)) await settleDenials(ctx, decision, overriders, overridersSource);
  // `approvals.preview` at base: the merged wave applies what the pull request previewed. Planned again to a digest this job already let through, it has been judged.
  let unseen = false;
  if (planned.rules.preview && !kept && decision.status !== "refused") {
    const seen = await previewOf(options, ctx, digest, members);
    if ("error" in seen) return { end: failed(ctx, `wave ${k} (${wave.name}): ${seen.error}, so it cannot be compared with what the pull request previewed and nothing in it was applied`) };
    decision.preview = seen.preview;
    unseen = seen.preview.status !== "matched";
    if (!unseen) log(`wave ${k} (${wave.name}): the plans are the ones pull request #${seen.preview.pr} previewed at ${seen.preview.head?.slice(0, 12)} (${seen.preview.compared === "resources" ? `${seen.preview.recorded}, compared resource by resource; the wave now plans ${digest}` : digest})`);
    else log(`wave ${k} (${wave.name}): ${seen.preview.reason}`);
  }
  // #5047: under approvals.remainder at base, the changes the applied line names, and the stopped apply these plans are the rest of.
  if (decision.remainder && !kept && decision.status !== "refused" && !unseen) await remainderOf(options, ctx, decision, members, extras);
  if (kept && was.status === "approved" && decision.status !== "refused") {
    // #3821: planned again after the apply asked to, to the same digest: the approval this job found still holds, and is not spent twice.
    for (const key of ["via", "approvedBy", "approvedAt", "review", "spentAt", "changes", "resumes"] as const) if (was[key] !== undefined) (decision as unknown as Record<string, unknown>)[key] = was[key];
    decision.status = "approved";
    log(`wave ${k} (${wave.name}): planned again to the same digest, so the approval by ${was.approvedBy} still holds`);
  } else if (options.promotion && decision.status !== "refused") {
    settlePromotion(ctx, decision, options.promotion);
  } else if (decision.resumes && decision.status !== "refused" && (opWaveNeedsApproval(policy, members) || holds.length > 0)) {
    // #5047: the rest of a stopped apply goes out under the approval it applied under, which its applied line already spent.
    decision.status = "approved";
    decision.via = "ledger";
    decision.approvedBy = decision.resumes.approvedBy;
    decision.approvedAt = decision.resumes.approvedAt;
    decision.spentAt = decision.resumes.appliedAt;
  } else if (decision.status !== "refused" && (unseen || opWaveNeedsApproval(policy, members) || holds.length > 0)) {
    // terragucci issue 1303: what the product settled before the gate, recorded at it for these plans first.
    if (ctx.answerApprovals?.length) await recordAnswerApprovals(options, ctx, decision);
    await settleGate(options, ctx, decision);
    // Plans nobody previewed apply only under an approval of these very plans, whatever the gate policy says.
    if (unseen) refuseUnseen(ctx, decision);
  }
  if (ctx.report !== undefined) await keepWaveReport(options, ctx, decision, ctx.report);
  const code = await decided(ctx, decision, recordPath);
  if (code.exitCode !== 0) return { end: code };
  log(
    `wave ${k} (${wave.name}): gate ${policy} (${isEmptyBase(base) ? "the commit has no parent, so the spec is absent at base" : `read at ${base.slice(0, 12)}${source === "absent-at-base" ? ", where the wave is absent" : ""}`}), ` +
      `digest ${digest}: ${decision.status}${decision.approvedBy ? ` by ${decision.approvedBy}` : ""}` +
      (decision.via === "pr-review" ? ` (review of #${decision.review?.pr})` : "") +
      (holds.length > 0 ? `; held by ${holds.join(", ")}` : ""),
  );
  // A wide wave's shares apply under the deciding job's approval and overrides, so they are spent here, once.
  if (options.decide) {
    // #4992: a split wave's gate job holds the rows its step's runs change for the applying jobs, before it spends the approval.
    const lease = options.phase === "gate" && ctx.spec.step ? await leaseSplitRows(options, ctx, decision, recordPath) : undefined;
    if (lease && "end" in lease) return lease;
    if (!(await spendApproval(options, ctx, decision)) || !(await spendOverrides(ctx, decision))) {
      if (lease && !(await lease.release())) log(`wave ${k} (${wave.name}): could not let go of the rows it held; the next apply takes them over once this run is gone`);
      if (lease) delete decision.lease;
      return { end: ctx.result };
    }
    if (decision.spentAt || decision.overridesSpentAt || decision.lease) writeRecord(recordPath, decision, result);
    return { end: result };
  }
  return { go: { runs: wave.runs, earlierHolds: [], recordPath } };
}

/** Where a wave's reports go for the job that explains a moved approval (#4842), relative to the job's directory. */
export function opWaveReportDir(spec: Pick<OpWavesSpec, "name">, k: number): string {
  return `.chant/op-waves/${spec.name}/wave-${k}/report`;
}

/**
 * Keep an after-plan hook's report of the wave's plans (#4842). While the
 * wave waits, it is stored beside the pending fact, once per digest. When
 * the plans moved after an approval, it and the report stored for the
 * approved plans are written to {@link opWaveReportDir} and named on the
 * decision. A report that cannot be kept is logged; it never decides the gate.
 */
async function keepWaveReport(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, report: string): Promise<void> {
  if (decision.status !== "waiting") return;
  const { spec, k, wave, cwd, log } = ctx;
  const port = options.gates ?? gitGateLedgerPort({ cwd });
  const label = `wave ${k} (${wave.name})`;
  if (port.storeGateReport) {
    try {
      await port.storeGateReport(spec.name, decision.gate, decision.digest, report);
    } catch (err) {
      log(`${label}: the report of these plans was not kept beside the pending fact: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const was = decision.mismatch?.approved;
  if (was === undefined) return;
  let approved: string | null = null;
  try {
    approved = (await port.readGateReport?.(spec.name, decision.gate, was)) ?? null;
  } catch (err) {
    log(`${label}: the report of the approved plans could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (approved === null) log(`${label}: no report was kept for the approved plans ${was}`);
  const dir = opWaveReportDir(spec, k);
  mkdirSync(join(cwd, dir), { recursive: true });
  const current = `${dir}/current.json`;
  writeFileSync(join(cwd, current), report);
  const reports: { current: string; approved?: string } = { current };
  if (approved !== null) {
    reports.approved = `${dir}/approved.json`;
    writeFileSync(join(cwd, reports.approved), approved);
  }
  decision.reports = reports;
}

/**
 * Compare the wave's set digest with the one the merged pull request's head
 * recorded for it (`--record-plans`): the plans its reviewers saw. The pull
 * request is the one the forge says produced the applied commit. Resolves to
 * `error` only when the forge or the ledger cannot be read, which fails the
 * wave: a missing answer never stands in for a match.
 */
async function previewOf(options: RunOpWaveOptions, ctx: WaveContext, digest: string, members: readonly OpWaveMember[]): Promise<{ preview: OpWavePreview } | { error: string }> {
  const { spec, k, cwd } = ctx;
  const review = await import("./gate-review");
  const head = options.head ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8" }).trim();
  let merged: MergedReview | null;
  try {
    merged = await (options.reviews ?? review.reviewSourceFromEnv()).mergedReview(head);
  } catch (err) {
    return { error: `the merged pull request could not be read from the forge (${err instanceof Error ? err.message : String(err)})` };
  }
  if (!merged) return { preview: { status: "unrecorded", reason: `no merged pull request produced ${head.slice(0, 12)}, so no plans were previewed for it` } };
  let plans: HeadPlans | null;
  try {
    plans = await (options.headPlans ?? ((name, h) => readHeadPlans(name, h, cwd)))(spec.name, merged.head);
  } catch (err) {
    return { error: `the plans recorded for #${merged.pr} could not be read (${err instanceof Error ? err.message : String(err)})` };
  }
  const seen = { pr: merged.pr, head: merged.head };
  const recordedWave = plans?.waves.find((w) => w.wave === k);
  const recorded = recordedWave?.digest;
  if (recorded === undefined) {
    return { preview: { status: "unrecorded", ...seen, reason: `no plans are recorded for wave ${k} at the head ${merged.head.slice(0, 12)} of #${merged.pr} (its pipeline runs \`chant run wave --record-plans\`), so nothing was previewed` } };
  }
  // plywood#55: a record that holds each run's resources is compared resource by resource, over the ones the pull request's plan changed.
  if (recordedWave!.members) {
    const moved = movedSincePreview(recordedWave!.members, members);
    if (moved.length > 0) {
      return {
        preview: {
          status: "moved",
          ...seen,
          recorded,
          compared: "resources",
          moved,
          reason: `the plans moved since #${merged.pr} previewed them: ${moved.join("; ")} (the head ${merged.head.slice(0, 12)} planned ${recorded}, and the merge plans ${digest})`,
        },
      };
    }
    return { preview: { status: "matched", ...seen, recorded, compared: "resources" } };
  }
  if (!samePlanDigest(recorded, digest)) {
    return {
      preview: {
        status: "moved",
        ...seen,
        recorded,
        compared: "wave",
        reason: `the plans moved since #${merged.pr} previewed them: the head ${merged.head.slice(0, 12)} planned ${recorded}, and the merge plans ${digest}. The record was written by chant 0.124.59, which keeps the wave's digest only, so the whole wave was compared; a later chant records each resource and compares those`,
      },
    };
  }
  return { preview: { status: "matched", ...seen, recorded, compared: "wave" } };
}

/**
 * The gate was asked about plans the pull request did not preview. An
 * approval of exactly these plans lets the wave apply, since a person saw
 * them; with none, the wave is refused as moved (exit 4) and the approval
 * that would let it through is named.
 */
function refuseUnseen(ctx: WaveContext, decision: OpWaveDecision): void {
  const preview = decision.preview!;
  if (decision.status === "approved") {
    preview.approvedAnyway = true;
    ctx.log(`wave ${ctx.k} (${ctx.wave.name}): ${preview.reason}; it applies under the approval of ${decision.digest} by ${decision.approvedBy}`);
    return;
  }
  const how = decision.approve ? ` Approve these plans to apply them: ${decision.approve}` : "";
  decision.status = "refused";
  decision.refused = { reason: "moved", runs: decision.members.map((m) => m.member).sort(), message: `${preview.reason}.${how}` };
}

/**
 * Settle a wave under the one approval of its promotion (#5677): the digest
 * planned now is the one the approval named, or the wave is refused as moved.
 * A wave whose plans change nothing goes on, since it applies nothing.
 */
function settlePromotion(ctx: WaveContext, decision: OpWaveDecision, promotion: NonNullable<RunOpWaveOptions["promotion"]>): void {
  if (samePlanDigest(decision.digest, promotion.digest)) {
    decision.status = "approved";
    decision.via = "promotion";
    decision.approvedBy = promotion.approvedBy;
    decision.approvedAt = promotion.approvedAt;
    return;
  }
  if (decision.members.every((m) => m.empty === true)) {
    decision.status = "not-required";
    ctx.log(`wave ${ctx.k} (${ctx.wave.name}): the plans change nothing now, so there is nothing of the approved plan left to apply`);
    return;
  }
  decision.status = "refused";
  decision.refused = {
    reason: "moved",
    runs: decision.members.map((m) => m.member).sort(),
    message: `the plans moved since the promotion was approved: ${promotion.approvedBy} approved ${promotion.digest}, and the wave now plans ${decision.digest}. Run the promote again to plan every wave and approve those plans`,
  };
}

/** Apply a decided wave, or a share's unmoved runs (exit 4 when any moved). */
async function applyOpWave(options: RunOpWaveOptions, planned: OpWavePlanned, decidedWave: OpWaveDecided): Promise<RunOpWaveResult> {
  const { ctx, decision } = planned;
  await applyStage(options, ctx, decision, decidedWave.runs, planned.planned, decidedWave.earlierHolds, decidedWave.recordPath);
  if (planned.kind === "share" && ctx.result.exitCode === 0 && ctx.result.moved.length > 0) ctx.result.exitCode = CHANT_EXIT.moved;
  // #5047: the job that applied the whole wave under an approval its applied line names says how the apply ended.
  const line = planned.kind === "share" ? undefined : remainderLine(decision);
  if (line && ctx.result.exitCode !== CHANT_EXIT.waiting) await writeApplyFinished(options, ctx, line, ctx.result.exitCode === 0 && ctx.result.failed.length === 0 ? "applied" : "failed");
  return ctx.result;
}

/**
 * The gate has decided (#3821): write the decision record, run the
 * `after-gate` hooks with the decision in their environment, and say whether
 * the wave goes on. Returns the result with exit 3 when it waits, 7 when its
 * policy refused it, 1 when an `after-gate` hook failed on a wave that would
 * apply; exit 0 to go on. A hook that fails while the wave waits or is
 * refused is logged and leaves the exit code alone.
 */
async function decided(ctx: WaveContext, decision: OpWaveDecision, recordPath: string, heldOn?: OpWaveHeldOn): Promise<RunOpWaveResult> {
  const { k, wave, log, result } = ctx;
  if (heldOn) markHeldOn(decision, heldOn);
  mkdirSync(dirname(recordPath), { recursive: true });
  writeRecord(recordPath, decision, result);
  result.decision = decision;
  if (decision.approval === "pr-review" && decision.status === "waiting" && decision.review?.reason) {
    log(`The pull request's review does not approve wave ${k}: ${decision.review.reason}`);
  }
  const hook = await runGateHooks(ctx, decision, recordPath);
  if (decision.status === "waiting" && decision.heldOn?.spentForRerun) {
    // #4994: the approval is spent for the held hook's re-run; nobody needs to approve anything more.
    log(`Nothing in wave ${k} or after it ran. The approval of ${decision.heldOn.op} / ${decision.heldOn.gate} by ${decision.heldOn.spentForRerun.approvedBy} is spent for ${decision.heldOn.hook} to run again; run the wave again from its plan job`);
    return { ...result, exitCode: CHANT_EXIT.waiting };
  }
  if (decision.status === "waiting") {
    log(`Nothing in wave ${k} or after it ran. ${decision.heldOn ? `It waits on ${decision.heldOn.op} / ${decision.heldOn.gate}.` : "Read the plans, then"} approve: ${decision.approve} (with --resume, the approval also starts this job again)`);
    return { ...result, exitCode: CHANT_EXIT.waiting };
  }
  if (decision.status === "refused" && decision.refused?.reason === "point") {
    log(`Nothing in wave ${k} (${wave.name}) or after it ran: ${decision.refused.message}`);
    return { ...result, exitCode: CHANT_EXIT.declined };
  }
  if (decision.status === "refused" && decision.refused?.reason === "moved") {
    log(`Nothing in wave ${k} (${wave.name}) or after it ran: ${decision.refused.message}`);
    return { ...result, moved: [...decision.refused.runs], exitCode: CHANT_EXIT.moved };
  }
  if (decision.status === "refused") {
    log(`Nothing in wave ${k} (${wave.name}) or after it ran: the policy denied ${decision.refused?.runs.join(", ")}, and no override counts for ${decision.refused?.runs.length === 1 ? "it" : "them"}.`);
    return { ...result, exitCode: CHANT_EXIT.denied };
  }
  if (hook.failed) return failed(ctx, `wave ${k} (${wave.name}): ${hook.failed}, so nothing in it was applied`);
  return result;
}

/** A hold on another gate that waits makes the wave wait on it (#3821). */
function markHeldOn(decision: OpWaveDecision, heldOn: OpWaveHeldOn): void {
  decision.heldOn = heldOn;
  decision.status = "waiting";
  decision.approve = heldOn.approve;
  if (heldOn.waitingSince) decision.waitingSince = heldOn.waitingSince;
  if (heldOn.recorded !== undefined) decision.recorded = heldOn.recorded;
}

/** A share job held on another gate that waits (#3821). */
async function waitOnOther(ctx: WaveContext, decision: OpWaveDecision, heldOn: OpWaveHeldOn): Promise<RunOpWaveResult> {
  markHeldOn(decision, heldOn);
  ctx.log(`${shareLabel(ctx.options)} of wave ${ctx.k} (${ctx.wave.name}) waits on ${heldOn.op} / ${heldOn.gate}; nothing in it applied. Approve: ${heldOn.approve}`);
  return { ...ctx.result, decision, exitCode: CHANT_EXIT.waiting };
}

/**
 * Run the `after-gate` hooks (#3821) once the gate decided. Their
 * environment carries the decision: `CHANT_GATE_STATUS` (`approved`,
 * `not-required`, `waiting` or `refused`), `CHANT_GATE_OP`, `CHANT_GATE`,
 * `CHANT_GATE_DIGEST`, `CHANT_DECISION` (the decision record, with the
 * standing pending fact, the approval of another digest and the denials),
 * and when set `CHANT_GATE_APPROVE`, `CHANT_GATE_WAITING_SINCE` and
 * `CHANT_GATE_RECORDED` (`true` when this run recorded the pending fact).
 */
async function runGateHooks(ctx: WaveContext, decision: OpWaveDecision, recordPath: string): Promise<HooksOutcome> {
  const list = decision.hooks?.["after-gate"];
  if (!list?.length) return { holds: [] };
  const on = decision.heldOn;
  const env: Record<string, string> = {
    CHANT_GATE_STATUS: decision.status,
    CHANT_GATE_OP: on?.op ?? decision.op,
    CHANT_GATE: on?.gate ?? decision.gate,
    CHANT_GATE_DIGEST: on?.digest ?? decision.digest,
    CHANT_DECISION: relativeTo(ctx.cwd, recordPath),
    ...(decision.approve ? { CHANT_GATE_APPROVE: decision.approve } : {}),
    ...(decision.waitingSince ? { CHANT_GATE_WAITING_SINCE: decision.waitingSince } : {}),
    ...(decision.recorded !== undefined ? { CHANT_GATE_RECORDED: String(decision.recorded) } : {}),
  };
  const planned = new Map(decision.members.map((m) => [m.member, m]));
  const out = await runHooks(ctx, "after-gate", list, ctx.wave.runs, planned.size > 0 ? planned : undefined, decision.digest || undefined, env);
  writeRecord(recordPath, decision, ctx.result);
  if (out.failed && decision.status !== "approved" && decision.status !== "not-required") ctx.log(`${out.failed}; the wave is ${decision.status} whatever the hook came to`);
  return out;
}

function relativeTo(cwd: string, path: string): string {
  return path.startsWith(cwd + "/") ? path.slice(cwd.length + 1) : path;
}

/**
 * Decide each run the product's policy denied (#3821) against the override
 * ledger, `_gates/policy-override.jsonl`, as `@intentius/chant/override-gate`
 * decides: an override counts when a listed overrider wrote it for this run,
 * its plan digest and its rules, gave a reason, and (under `sealed`) sealed
 * it. Overridden runs carry their override; with any run still denied the
 * decision is `refused`, and each such run gets a pending fact on the
 * override ledger unless one stands.
 */
async function settleDenials(ctx: WaveContext, decision: OpWaveDecision, listed: string[] | undefined, source?: string): Promise<void> {
  const { spec, k, wave, cwd, log, options } = ctx;
  const og = await import("../override-gate");
  const port = options.gates ?? gitGateLedgerPort({ cwd });
  const path = spec.override?.overriders ?? og.OVERRIDERS_PATH;
  const overriders = listed ?? og.overridersAt(cwd, decision.base, path).principals;
  const sealed = decision.approval === "sealed";
  const signers = sealed ? (options.signers ?? (await import("../gate-decision")).gateSignersAt.bind(null, cwd))(decision.base) : undefined;
  const ledger = await port.read(og.OVERRIDE_OP);
  const applied = ((await port.readApplied?.(og.OVERRIDE_OP)) ?? []) as unknown as import("../override-gate").AppliedOverrideRecord[];
  const now = options.now ?? new Date().toISOString();
  const still: string[] = [];
  let moved = false;
  for (const m of decision.members) {
    if (!m.denied || m.override) continue;
    // #4842: a run's own overriders, from an after-plan hook, count for it in place of the wave's.
    const mayOverride = m.overriders ?? overriders;
    const verdict = og.decideOverride({
      ledger,
      applied,
      subject: m.member,
      planDigest: m.planDigest,
      rules: m.denied.rules,
      overriders: mayOverride,
      overridersPath: m.overriders ? (source ?? `the overriders an after-plan hook names for ${m.member}`) : listed ? (source ?? "the overriders the plans file names") : path,
      mode: sealed ? "sealed" : "ledger",
      ...(signers ? { signers } : {}),
      now,
    });
    if (verdict.status === "overridden") {
      const o = verdict.override;
      m.override = { by: o.by, at: o.at, digest: o.digest, reason: o.reason };
      log(`${m.member}: the policy denial (${o.rules.join(", ")}) is overridden by ${o.by} at ${o.at}${o.sealed ? ", sealed" : ""}: ${o.reason}`);
      continue;
    }
    still.push(m.member);
    for (const why of verdict.refusals) log(`${m.member}: an override does not count: ${why}`);
    if (verdict.status === "moved") {
      moved = true;
      log(`${m.member}: ${verdict.by} overrode an earlier plan or other rules (${verdict.was ?? "no digest"}); this plan and its rules give ${verdict.digest}, so that override counts for nothing`);
    }
    if (!verdict.standing) {
      const { version: _v, kind: _k, ...fact } = og.overridePending({
        subject: m.member,
        planDigest: m.planDigest,
        rules: m.denied.rules,
        timestamp: now,
        expiresAt: new Date(new Date(now).getTime() + 48 * 3600 * 1000).toISOString(),
        description: m.denied.reason ?? `wave ${k} (${wave.name}) of ${spec.name}: ${m.member}: plan ${m.planDigest} denied by ${og.sortedRules(m.denied.rules).join(", ")}`,
      });
      try {
        await port.appendPending({ ...fact, members: [{ member: m.member, planDigest: m.planDigest }], wave: { number: k, name: wave.name, op: spec.name } } as typeof fact);
      } catch (err) {
        log(`${m.member}: the denial was not recorded for an override: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    log(`${m.member}: ${mayOverride.length ? `${mayOverride.join(", ")} may` : "nobody listed may"} override it with: ${og.overrideCommand(m.member, m.denied.rules, sealed)}`);
  }
  if (still.length > 0) {
    decision.status = "refused";
    decision.refused = { reason: moved ? "override-moved" : "policy", runs: still.sort(), ...(listed && source ? { overridersSource: source } : {}) };
  }
}

/**
 * Throws unless a spend's record reached the remote the next run reads
 * (#3985). Without that, the next run reads the approval or override as
 * unspent. A ledger with no remote is the whole ledger, so a line recorded
 * there is spent.
 */
function requireSpendPushed(result: { pushed: boolean; pushWarning?: string }): void {
  if (result.pushed || isLifecycleLocalNote(result.pushWarning)) return;
  throw new Error(`the record did not reach the remote the next run reads: ${result.pushWarning ?? "the push did not land"}`);
}

/**
 * Record each override the wave is about to apply under (#3821), in
 * `_gates/policy-override/applied.jsonl`, which spends it: written before
 * anything applies, once. False when the lines could not be written or did
 * not reach the remote (#3985): the wave then fails and applies nothing.
 */
async function spendOverrides(ctx: WaveContext, decision: OpWaveDecision): Promise<boolean> {
  const used = decision.members.filter((m) => m.override);
  if (used.length === 0 || decision.overridesSpentAt) return true;
  const { k, wave, cwd, log, options } = ctx;
  const og = await import("../override-gate");
  const port = options.gates ?? gitGateLedgerPort({ cwd });
  const now = options.now ?? new Date().toISOString();
  try {
    if (!port.appendApplied) throw new Error("this gate ledger cannot record an applied override");
    for (const m of used) {
      const record = og.appliedOverride({ subject: m.member, digest: m.override!.digest, at: m.override!.at, by: m.override!.by }, { timestamp: now });
      requireSpendPushed(await port.appendApplied(record as unknown as AppliedGateRecord));
    }
  } catch (err) {
    failed(ctx, `wave ${k} (${wave.name}) could not record the overrides it applies under, so nothing applied: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
  decision.overridesSpentAt = now;
  log(`wave ${k} (${wave.name}) applies ${used.map((m) => m.member).join(", ")} under their overrides, which are now spent`);
  return true;
}

/** The exit code of a refused wave: 8 when its decision point refused it (#3836), 7 when the product's policy did (#3821). */
function refusedExit(decision: OpWaveDecision): number {
  return decision.refused?.reason === "point" ? CHANT_EXIT.declined : decision.refused?.reason === "moved" ? CHANT_EXIT.moved : CHANT_EXIT.denied;
}

function failed(ctx: WaveContext, line: string): RunOpWaveResult {
  ctx.log(line);
  ctx.result.exitCode = 1;
  return ctx.result;
}

/**
 * Decide whether an approval of the decision's digest stands, whatever its
 * policy: sets its status to `approved` or `waiting`. Called when the policy
 * asks for one, or when a hook holds the wave (#3762).
 */
async function settleGate(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision): Promise<void> {
  if (decision.point) return settlePointGate(options, ctx, decision, decision.point);
  if (decision.quorum?.length) return settleQuorumGate(options, ctx, decision, decision.quorum);
  // terragucci issue 1303: with no rule, `approvals.involved.exclude` and a review ledger still judge each approval, as one approver's rule does.
  if (decision.involved?.exclude || decision.reviewLedger) return settleQuorumGate(options, ctx, decision, [{ count: 1 }], true);
  const { spec, k, wave, cwd } = ctx;
  const { gate, digest, approval, base, policy, members } = decision;
  // #4574: the run target a product's approve line names.
  const target = waveApproveTarget(wave.name, members.map((m) => m.member));
  const { ledger, port } = await gatePort(options, cwd, gate, approval, base);
  await logRuleNotice(port, ctx.log, `wave ${k} (${wave.name})`, gate);
  const now = options.now ?? new Date().toISOString();
  // #3784: under the spend rule at base, an approval a wave already applied under counts for nothing.
  const spent: AppliedGateRecord[] | undefined = decision.spend === "base" ? ((await ledger.readApplied?.(spec.name)) ?? []).filter((a) => a.gate === gate) : undefined;
  const held = decision.heldBy?.length ? `, held by ${decision.heldBy.join(", ")}` : "";
  // Under the pull request's approval the pending fact waits for the coverage check: a wave the
  // pull request's approval covers applies with no pending line at its own gate (#4588).
  let deferred: PendingGateInput | undefined;
  const deciding: typeof port = approval !== "pull-request" ? port : {
    ...port,
    async appendPending(input) {
      deferred = input;
      return { record: { version: 1, kind: "pending", ...input } as PendingGateRecord, pushed: false };
    },
  };
  const check = await decideWaveGate(deciding, {
    op: spec.name,
    gate,
    digest,
    description: (typeof decision.pending?.description === "string" ? decision.pending.description : undefined) ?? `wave ${k} (${wave.name}): ${members.length} run${members.length === 1 ? "" : "s"}, gate ${policy}, approval ${approval}${held}`,
    now,
    ...(spent ? { spent } : {}),
    // #3861: the approval mode the wave asked under, for readers deciding which approvals count.
    fields: { ...decision.pending, ...(decision.changeSet ? { changeSet: decision.changeSet } : {}), approvalMode: approval, wave: pendingWaveOf(spec, k, wave) },
    ...(decision.neverOverMcp ? { neverOverMcp: true } : {}),
  });
  if (check.satisfied) {
    decision.status = "approved";
    decision.via = "ledger";
    decision.approvedBy = check.resolution.resolvedBy;
    decision.approvedAt = check.resolution.timestamp;
    return;
  }
  logRefused(ctx.log, `wave ${k} (${wave.name})`, check);
  // #3821: what the wait is, for the after-gate hooks and the record.
  decision.pendingFact = check.pending;
  decision.recorded = check.recorded;
  decision.waitingSince = check.pending.timestamp;
  if (check.mismatch) decision.mismatch = check.mismatch;
  const used = spent?.filter((a) => isApprovalSpent([a], { gate, planDigest: digest, timestamp: a.approvedAt })).pop();
  if (used) {
    ctx.log(`wave ${k} (${wave.name}): the approval of ${digest} by ${used.approvedBy} at ${used.approvedAt} is spent: a wave applied under it at ${used.timestamp}. Applying it again needs a new approval`);
  }
  if (approval === "pull-request") {
    const covered = await approveByPullRequest(options, ctx, decision, ledger);
    decision.coveredBy = covered.digest ? { digest: covered.digest } : { reason: covered.reason, ...(covered.approved ? { approved: covered.approved } : {}) };
    if (covered.digest) {
      for (const key of ["pendingFact", "recorded", "waitingSince", "mismatch"] as const) delete decision[key];
      decision.status = "approved";
      decision.via = "pull-request";
      decision.approvedBy = covered.approvedBy;
      decision.approvedAt = covered.approvedAt;
      ctx.log(`wave ${k} (${wave.name}) applies under the pull request's approval of ${covered.digest} at ${decision.pullRequestGate}, which covers its plans`);
      return;
    }
    if (deferred) {
      const written = await port.appendPending(deferred);
      decision.pendingFact = written.record;
      decision.waitingSince = written.record.timestamp;
    }
    ctx.log(`wave ${k} (${wave.name}): the pull request's approval does not cover it (${covered.reason}), so it waits at its own gate ${gate}`);
    decision.status = "waiting";
    decision.approve = approveCommand(spec.name, gate, undefined, digest, false, target);
    return;
  }
  if (approval === "pr-review") {
    const byReview = await approveByReview(options, { op: spec.name, gate, k, digest, cwd, now, port: ledger, ...(spent ? { spent } : {}) });
    decision.review = byReview.review;
    if (byReview.merged) decision.mergedReview = byReview.merged;
    if (byReview.approved) {
      for (const key of ["pendingFact", "recorded", "waitingSince", "mismatch"] as const) delete decision[key];
      decision.status = "approved";
      decision.via = "pr-review";
      decision.approvedBy = byReview.review.approvers!.join(", ");
      decision.approvedAt = now;
      return;
    }
    decision.status = "waiting";
    decision.approve = approveCommand(spec.name, gate, undefined, digest, false, target);
    return;
  }
  decision.status = "waiting";
  decision.approve = approveCommand(spec.name, gate, undefined, digest, approval === "sealed", target);
}

/**
 * Under `approval: "pull-request"` (#4550, ruling B): find an approval of the
 * pull request's gate, under the spec's op, whose change set covers every
 * member of this wave's plans (`planCoveredBy`, as a resume checks a wave
 * against the pull request's approval). The newest such approval wins. A
 * spent one counts for nothing under the spend rule. Needs the plans file's
 * change set; without one the wave waits at its own gate.
 */
async function approveByPullRequest(
  options: RunOpWaveOptions,
  ctx: WaveContext,
  decision: OpWaveDecision,
  ledger: GateLedgerPort,
): Promise<{ digest?: string; approvedBy?: string; approvedAt?: string; reason: string; approved?: string }> {
  const { covering, reason, approved } = await pullRequestApprovals(options, ctx, decision, ledger, true);
  const first = covering[0];
  if (first) return { digest: first.digest, approvedBy: first.record.resolvedBy, approvedAt: first.record.timestamp, reason: "" };
  return { reason, ...(approved ? { approved } : {}) };
}

/**
 * The approvals at the pull request's gate whose change set covers this
 * wave's plans, newest first (the newest alone with `one`), and with none,
 * why. {@link settleQuorumGate} judges each by the rules at base.
 */
async function pullRequestApprovals(
  options: RunOpWaveOptions,
  ctx: WaveContext,
  decision: OpWaveDecision,
  ledger: GateLedgerPort,
  one = false,
): Promise<{ covering: { digest: string; record: GateResolutionRecord }[]; reason: string; approved?: string }> {
  const covering: { digest: string; record: GateResolutionRecord }[] = [];
  const prGate = decision.pullRequestGate;
  if (!prGate) return { covering, reason: "the spec at base names no approvals.pullRequest.gate" };
  if (ctx.covering) {
    // The decision names the change sets that cover its plans; the approvals of them are read from the ledger again.
    const named = new Set(ctx.covering);
    const lines = (await Promise.all([...new Set([ctx.spec.name, ...(options.pullRequestOps ?? [])])].map((op) => ledger.read(op)))).flatMap((l) => l.resolutions);
    for (const r of lines) {
      const digest = r.changeSet ?? r.planDigest;
      if (r.gate === prGate && digest !== undefined && named.has(digest)) covering.push({ digest, record: r });
    }
    covering.sort((a, b) => (a.record.timestamp < b.record.timestamp ? 1 : -1));
    return { covering, reason: `no approval of ${ctx.covering.join(", ")} stands at ${prGate}` };
  }
  const fresh = ctx.changeSetDoc;
  if (!fresh) return { covering, reason: "the plans file carries no change set to check the approval against" };
  const { planCoveredBy } = await import("../components/pr-run");
  const read = options.changeSets ?? (async (d: string) => {
    const { readStoredChangeSet } = await import("../lifecycle/change-set-store");
    const got = await readStoredChangeSet(d, { cwd: ctx.cwd });
    return got.status === "found" ? got.document : undefined;
  });
  const ops = [...new Set([ctx.spec.name, ...(options.pullRequestOps ?? [])])];
  const resolutions = (await Promise.all(ops.map((op) => ledger.read(op)))).flatMap((l) => l.resolutions);
  const spent = decision.spend === "base" ? ((await ledger.readApplied?.(ctx.spec.name)) ?? []).filter((a) => a.gate === prGate) : [];
  let stale: string | undefined;
  const approvals = resolutions.filter((r) => r.gate === prGate && (r.changeSet ?? r.planDigest)).sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));
  if (approvals.length === 0) return { covering, reason: `no approval stands at ${prGate}` };
  let reason = `no approval at ${prGate} covers it`;
  for (const r of approvals) {
    const digest = (r.changeSet ?? r.planDigest)!;
    if (spent.some((a) => a.planDigest === digest && a.approvedAt === r.timestamp)) {
      reason = `the approval of ${digest} at ${prGate} is spent`;
      continue;
    }
    const approved = await read(digest).catch(() => undefined);
    if (!approved) {
      reason = `the change set ${digest} the approval names is not stored`;
      continue;
    }
    const why = fresh.members.map((m) => planCoveredBy(approved, fresh, m.member)).find((w) => w !== undefined);
    if (why === undefined) {
      covering.push({ digest, record: r });
      if (one) break;
      continue;
    }
    reason = why;
    if (fresh.members.some((m) => approved.members.some((a) => a.member === m.member))) stale ??= digest;
  }
  return { covering, reason, ...(stale ? { approved: stale } : {}) };
}

/** The commits after `base` up to `head`, merge commits left out, for the `Requested-by:` trailers on them (#4333). */
export const gitCommitsBetween = (cwd: string) => (base: string, head: string): { sha: string; message: string }[] => {
  try {
    const out = execFileSync("git", ["log", "--no-merges", "--format=%H%x00%B%x01", `${base}..${head}`], { cwd, encoding: "utf-8" });
    return out.split("\x01").map((c) => c.replace(/^\n/, "")).filter((c) => c.includes("\x00")).map((c) => ({ sha: c.slice(0, c.indexOf("\x00")), message: c.slice(c.indexOf("\x00") + 1) }));
  } catch {
    return [];
  }
};

/**
 * Decide a gate under approval rules (#4290): the rules at base the wave's
 * targets take, each met by distinct human approvers of the digest. Roles
 * come from `.chant/trust.json` at base, for an approver a seal proves, or
 * under `pr-review` the merged pull request's review read from the forge in
 * this run. That review is written to the ledger once per approving
 * reviewer, so each counts on their own. `notAuthor` reads the author from
 * the same pull request; with none, no approver can show they are someone
 * else and the rule waits.
 */
async function settleQuorumGate(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, nodes: GateQuorumNode[], oneApprover = false): Promise<void> {
  const { spec, k, wave, cwd, log } = ctx;
  // #5354: every rule, inside `all` and `any` groups too, for what any of them needs.
  const rules = quorumRules(nodes);
  const { gate, digest, approval, base, policy, members } = decision;
  const { ledger, port } = await gatePort(options, cwd, gate, approval, base);
  await logRuleNotice(port, log, `wave ${k} (${wave.name})`, gate);
  const now = options.now ?? new Date().toISOString();
  const spent: AppliedGateRecord[] | undefined = decision.spend === "base" ? ((await ledger.readApplied?.(spec.name)) ?? []).filter((a) => a.gate === gate) : undefined;
  const review = await import("./gate-review");
  const trust = (options.trust ?? ((b) => review.trustPolicyAt(cwd, b)))(base);
  const label = `wave ${k} (${wave.name})`;

  // The merged pull request: its author for notAuthor, and its review under pr-review.
  let merged: MergedReview | null = null;
  let unknown: string | undefined;
  const asks = approval === "pr-review" || rules.some((r) => r.notAuthor) || decision.involved !== undefined;
  const head = asks ? (options.head ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8" }).trim()) : "";
  if (asks) {
    try {
      merged = await (options.reviews ?? review.reviewSourceFromEnv()).mergedReview(head);
      if (merged) decision.mergedReview = merged;
      else unknown = `no merged pull request produced ${head.slice(0, 12)}`;
    } catch (err) {
      unknown = `the forge's review could not be read: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  if (unknown && rules.some((r) => r.notAuthor)) log(`${label}: ${unknown}, so the change's author is not known`);
  if (approval === "pr-review" && unknown) decision.review = { reason: unknown };

  let reviewed: { head: string; approvers: string[] } | undefined;
  if (approval === "pr-review" && merged) {
    const plans = merged.approvers.length === 0 ? null : await (options.headPlans ?? ((name, h) => readHeadPlans(name, h, cwd)))(spec.name, merged.head);
    const { reviewApproval } = await import("../gate-decision");
    const outcome = reviewApproval(merged, plans?.waves.find((w) => w.wave === k)?.digest, digest);
    decision.review = outcome.review;
    const reviewSpent = spent !== undefined && isApprovalSpent(spent, { gate, planDigest: digest, review: { head: merged.head } });
    if (reviewSpent) decision.review = { ...outcome.review, reason: `a wave already applied ${digest} under the review of #${merged.pr} at ${merged.head.slice(0, 12)}, so the review is spent` };
    if (outcome.approved && !reviewSpent) {
      reviewed = { head: merged.head, approvers: merged.approvers };
      // Each approving reviewer once, so the rules count them one by one.
      const had = (await ledger.read(spec.name)).resolutions.filter((r) => r.gate === gate && r.review?.head === merged!.head && samePlanDigest(r.planDigest, digest));
      const note = `approved by the review of #${merged.pr} at ${merged.head.slice(0, 12)}: ${merged.approvers.join(", ")}`;
      for (const who of merged.approvers) {
        if (had.some((r) => samePrincipal(r.resolvedBy, who))) continue;
        await ledger.appendResolution?.({
          op: spec.name,
          gate,
          resolvedBy: who,
          timestamp: now,
          planDigest: digest,
          approver: { kind: "human" },
          gitSha: head,
          ...(ciRunIdFromEnv() ? { runId: ciRunIdFromEnv()! } : {}),
          note,
          ...(merged.url ? { url: merged.url } : {}),
          review: { pr: merged.pr, head: merged.head, approvers: merged.approvers },
        });
      }
    }
  }

  // #4333: reviews a product recorded itself, on the ledger the spec at base names. The ledger is
  // the lifecycle branch's, never the change's, and proves a reviewer only under `pr-review`.
  const principal = review.forgePrincipalFromEnv();
  let recorded: { head: string; approvers: string[] }[] = [];
  if (decision.reviewLedger && approval === "pr-review") {
    const lines = (await ledger.read(decision.reviewLedger)).resolutions.filter((r) => r.gate === gate && samePlanDigest(r.planDigest, digest));
    const read = recordedReviewApprovals(lines, principal);
    recorded = read.reviews.filter((x) => !(spent !== undefined && isApprovalSpent(spent, { gate, planDigest: digest, review: { head: x.head } })));
    const had = (await ledger.read(spec.name)).resolutions.filter((r) => r.gate === gate && samePlanDigest(r.planDigest, digest));
    for (const rec of read.records) {
      if (!rec.review || !recorded.some((x) => x.head === rec.review!.head) || had.some((r) => r.review?.head === rec.review!.head && samePrincipal(r.resolvedBy, rec.resolvedBy))) continue;
      await ledger.appendResolution?.({
        ...rec,
        op: spec.name,
        gate,
        timestamp: now,
        planDigest: digest,
        note: `approved by a review ${decision.reviewLedger} recorded for ${rec.review.head.slice(0, 12)}: ${rec.review.approvers.join(", ")}`,
      });
    }
    if (recorded.length > 0) log(`${label}: ${decision.reviewLedger} recorded a review of ${digest} by ${[...new Set(recorded.flatMap((x) => x.approvers))].join(", ")}`);
  }

  // #4333: everyone involved in the change, from the commits after base and the agents' accounts at base.
  const involved = decision.involved || merged ? changeInvolvement({
    ...(merged ? { author: merged.author } : {}),
    commits: decision.involved ? (options.commits ?? gitCommitsBetween(cwd))(base, head) : [],
    ...(decision.involved?.agents ? { agents: decision.involved.agents.map(principal) } : {}),
    principal,
  }) : [];
  const said = new Set<string>();
  const sayExcluded = (j: QuorumJudgement): QuorumJudgement => {
    if (j.excluded !== undefined && !said.has(j.excluded)) {
      said.add(j.excluded);
      log(`${label}: ${j.excluded}`);
    }
    return j;
  };
  const judgeBase = trustQuorumJudge({
    signers: trust,
    roles: trust.roles,
    ...(merged ? { authors: [merged.author] } : {}),
    ...(involved.length > 0 ? { involved } : {}),
    ...(decision.involved?.exclude ? { excludeInvolved: true } : {}),
    ...(reviewed ? { review: reviewed } : {}),
    ...(recorded.length > 0 ? { recorded } : {}),
  });
  // terragucci issue 1303: on the spec's own ledger a product's review line names every reviewer in one approver, and each reviewer counts on their own line.
  const judge: GateQuorumJudge = (r) =>
    decision.reviewLedger === spec.name && recordedReviewOf(r) !== null
      ? { proven: false, roles: [], excluded: `the review line by ${r.resolvedBy} counts each of its reviewers on their own` }
      : sayExcluded(judgeBase(r));
  // Under the pull request's approval the same people are judged at the pull request's gate. Unmet there, the wave waits at its own gate under the same rules.
  if (approval === "pull-request") {
    const found = await pullRequestApprovals(options, ctx, decision, ledger);
    const tally = tallyGateApprovals(found.covering.map((c) => c.record), decision.pullRequestGate ?? "", new Date(0).toISOString(), undefined, { quorum: nodes, mode: "log-only" }, undefined, judge);
    // With the author not known, an approval by the author would count, so none does here.
    const noAuthor = decision.involved?.exclude === true && merged === null;
    if (tally.met && !noAuthor) {
      const newest = tally.counted[tally.counted.length - 1]!;
      const by = tally.counted.map((r) => r.resolvedBy).join(", ");
      const covered = found.covering.find((c) => c.record === newest)!.digest;
      const digests = [...new Set(found.covering.map((c) => c.digest))];
      decision.coveredBy = { digest: covered, ...(digests.length > 1 ? { digests } : {}) };
      decision.status = "approved";
      decision.via = "pull-request";
      decision.approvedBy = by;
      decision.approvedAt = newest.timestamp;
      log(`${label} applies under the pull request's approval of ${covered} at ${decision.pullRequestGate} by ${by}, which covers its plans`);
      return;
    }
    const why = found.covering.length === 0
      ? found.reason
      : noAuthor
      ? `the change's author is not known (${unknown ?? "no merged pull request"}), and approvals.involved.exclude leaves the author out`
      : oneApprover
        ? `no approval at ${decision.pullRequestGate} counts once the people behind the change are left out`
        : `the approval rules at ${base.slice(0, 12)} are not met at ${decision.pullRequestGate} (${quorumWaiting(tally.rules ?? [])})`;
    decision.coveredBy = { reason: why, ...(found.approved ? { approved: found.approved } : {}) };
    log(`${label}: the pull request's approval does not cover it (${why}), so it waits at its own gate ${gate}`);
  }
  const held = decision.heldBy?.length ? `, held by ${decision.heldBy.join(", ")}` : "";
  const check = await decideWaveGate(port, {
    op: spec.name,
    gate,
    digest,
    description: (typeof decision.pending?.description === "string" ? decision.pending.description : undefined) ?? `wave ${k} (${wave.name}): ${members.length} run${members.length === 1 ? "" : "s"}, gate ${policy}, approval ${approval}${held}`,
    now,
    ...(spent ? { spent } : {}),
    fields: { ...decision.pending, ...(decision.changeSet ? { changeSet: decision.changeSet } : {}), approvalMode: approval, wave: pendingWaveOf(spec, k, wave) },
    ...(decision.neverOverMcp ? { neverOverMcp: true } : {}),
    approval: { quorum: nodes, mode: "log-only" },
    judge,
  });
  if (check.satisfied) {
    const by = (check.approvals ?? [check.resolution]).map((r) => r.resolvedBy);
    decision.status = "approved";
    decision.via = reviewed && check.resolution.review?.head === reviewed.head ? "pr-review" : "ledger";
    decision.approvedBy = by.join(", ");
    decision.approvedAt = check.resolution.timestamp;
    log(oneApprover ? `${label}: approved by ${by.join(", ")}, who had no hand in the change` : `${label}: the approval rules at ${base.slice(0, 12)} are met by ${by.join(", ")}`);
    return;
  }
  logRefused(log, label, check);
  decision.pendingFact = check.pending;
  decision.recorded = check.recorded;
  decision.waitingSince = check.pending.timestamp;
  if (check.mismatch) decision.mismatch = check.mismatch;
  if (oneApprover) log(`${label}: no approval of ${digest} counts once the people behind the change are left out, so it waits for one`);
  else if (check.quorum?.rules) {
    decision.quorumProgress = check.quorum.rules;
    for (const p of check.quorum.rules) log(`${label}: approval rule ${quorumRuleLine(p)}`);
    for (const line of quorumGroupLines(check.quorum.groups)) log(`${label}: approval group ${line}`);
    log(`${label}: the approval rules at ${base.slice(0, 12)} are not met (${quorumWaiting(check.quorum.rules)}), so it waits for more approvals of ${digest}`);
  }
  decision.status = "waiting";
  decision.approve = approveCommand(spec.name, gate, undefined, digest, approval === "sealed" || rules.some(ruleNeedsProof), waveApproveTarget(wave.name, members.map((m) => m.member)));
}

/**
 * Decide a gate that asks a decision point (#3836), as an Op gate with a
 * `point` is decided (#3170): ask it with `gate.planDigest` set to the set
 * digest, then wait on an open question, pass on an answer the gate passes
 * on, or refuse the wave on any other. The wave's `approval` mode and spent
 * approvals do not apply: the point's deciders and quorum decide, and a
 * `chant approve` of the digest does not pass it.
 */
async function settlePointGate(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, point: NonNullable<OpWaveDecision["point"]>): Promise<void> {
  const { spec, k, wave, cwd, log } = ctx;
  const { gate, digest, policy, members } = decision;
  if (decision.approval !== "ledger") log(`wave ${k} (${wave.name}): its gate asks decision point ${point.name}, so its approval mode (${decision.approval}) does not apply`);
  const { evaluatePointGate } = await import("../point-decision");
  const asker = options.points ?? (await import("./gate-point-run")).workspaceGatePointAsker(cwd);
  const held = decision.heldBy?.length ? `, held by ${decision.heldBy.join(", ")}` : "";
  const check = await evaluatePointGate(options.gates ?? gitGateLedgerPort({ cwd }), asker, {
    op: spec.name,
    gate,
    point: { name: point.name, ...(point.pass ? { pass: point.pass } : {}), ...(point.store ? { store: point.store } : {}) },
    ...(point.inputs ? { inputs: point.inputs } : {}),
    description: (typeof decision.pending?.description === "string" ? decision.pending.description : undefined) ?? `wave ${k} (${wave.name}): ${members.length} run${members.length === 1 ? "" : "s"}, gate ${policy}, decision point ${point.name}${held}`,
    ...(point.timeout ? { timeout: point.timeout } : {}),
    planDigest: digest,
    ...(options.now ? { now: options.now } : {}),
    // #3863: the plans file's pending fields and the spec's neverOverMcp, as settleGate passes them.
    fields: { ...decision.pending, ...(decision.changeSet ? { changeSet: decision.changeSet } : {}), approvalMode: decision.approval, wave: pendingWaveOf(spec, k, wave) },
    ...(decision.neverOverMcp ? { neverOverMcp: true } : {}),
  });
  if (check.satisfied) {
    decision.status = "approved";
    decision.via = "point";
    decision.approvedBy = check.resolution.resolvedBy;
    decision.approvedAt = check.resolution.timestamp;
    point.answer = check.answer;
    return;
  }
  if ("refused" in check) {
    decision.status = "refused";
    decision.refused = { reason: "point", runs: members.map((m) => m.member), message: check.refused };
    point.answer = check.answer;
    return;
  }
  decision.status = "waiting";
  decision.pendingFact = check.pending;
  decision.recorded = check.recorded;
  decision.waitingSince = check.pending.timestamp;
  point.question = check.waiting;
  decision.approve = `chant workspace points answer ${check.waiting.id} --answer <answer> --by <your name>`;
  log(`wave ${k} (${wave.name}) asks decision point ${point.name} about ${digest}: question ${check.waiting.id} is ${check.waiting.state}`);
}

/** Write the decision record, with every hook's outcome so far (#3804). */
function writeRecord(recordPath: string, decision: OpWaveDecision, result: RunOpWaveResult): void {
  if (result.hooks.length > 0) decision.outcomes = [...result.hooks];
  writeWaveRecordFile(recordPath, decision);
}

/**
 * A hold waits only when nobody approved the decided digest: settle the gate
 * once for `holds`. False when the wave now waits (exit 3).
 */
async function settleHolds(
  options: RunOpWaveOptions,
  ctx: WaveContext,
  decision: OpWaveDecision,
  holds: readonly string[],
  recordPath?: string,
): Promise<boolean> {
  const { k, wave, log, result } = ctx;
  if (holds.length === 0 || decision.status === "approved") return true;
  decision.heldBy = [...(decision.heldBy ?? []), ...holds];
  await settleGate(options, ctx, decision);
  if (recordPath) writeRecord(recordPath, decision, result);
  if (decision.status === "refused") {
    // #3836: the gate's decision point refused the held wave.
    if (recordPath) await runGateHooks(ctx, decision, recordPath);
    log(`wave ${k} (${wave.name}) is held by ${holds.join(", ")}; nothing applied: ${decision.refused?.message ?? "refused"}`);
    result.exitCode = refusedExit(decision);
    return false;
  }
  if (decision.status === "waiting") {
    // #3821: the gate decided again, and the wave now waits: the after-gate hooks hear so.
    if (recordPath) await runGateHooks(ctx, decision, recordPath);
    log(`wave ${k} (${wave.name}) is held by ${holds.join(", ")}, and nobody approved ${decision.digest}; nothing applied. Approve: ${decision.approve}`);
    result.exitCode = CHANT_EXIT.waiting;
    return false;
  }
  log(`wave ${k} (${wave.name}) is held by ${holds.join(", ")}, and ${decision.approvedBy} approved its digest`);
  return true;
}

/** How one apply call came out. `applied` with a `problem`: the runs applied, and the wave still fails. `applied-nothing`: the apply said why (#3821). */
type ApplyCall =
  | { outcome: "applied"; problem?: string }
  | { outcome: "failed"; applied?: string[] }
  | { outcome: "waiting" }
  | { outcome: "applied-nothing"; said: OpWaveApplyOutcome };

/**
 * The runs a failed `applyWave` call says it applied (#4291 on op waves):
 * `{ "applied": [<target>...] }` at `CHANT_APPLY_RUNS_RESULT`. Absent or
 * unreadable, none did, as before.
 */
function readAppliedRuns(path: string, label: string, log: (line: string) => void): string[] | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const got = JSON.parse(readFileSync(path, "utf-8")) as { applied?: unknown };
    if (Array.isArray(got?.applied) && got.applied.every((t) => typeof t === "string")) return got.applied as string[];
  } catch {
    // Read as absent below.
  }
  log(`${label}: CHANT_APPLY_RUNS_RESULT is not { "applied": [<target>...] }, so no run counts as applied`);
  return undefined;
}

/** Read what an apply wrote to `CHANT_APPLY_OUTCOME` (#3821), or undefined when it wrote nothing. A file that says something else is logged and ignored. */
function readApplyOutcome(path: string, label: string, log: (line: string) => void): OpWaveApplyOutcome | undefined {
  if (!existsSync(path)) return undefined;
  try {
    const o = JSON.parse(readFileSync(path, "utf-8")) as Partial<OpWaveApplyOutcome>;
    if (!OP_WAVE_APPLY_OUTCOMES.includes(o.outcome as "held")) throw new Error(`outcome ${JSON.stringify(o.outcome)} is none of ${OP_WAVE_APPLY_OUTCOMES.join(", ")}`);
    if (o.reason !== undefined && typeof o.reason !== "string") throw new Error("its reason is not text");
    const holder = o.holder && typeof o.holder === "object" && typeof o.holder.run === "string" ? { run: o.holder.run, ...(typeof o.holder.url === "string" ? { url: o.holder.url } : {}) } : undefined;
    return { outcome: o.outcome as OpWaveApplyOutcome["outcome"], ...(o.reason ? { reason: o.reason } : {}), ...(holder ? { holder } : {}) };
  } catch (err) {
    log(`${label}: the apply wrote an outcome that cannot be read (${err instanceof Error ? err.message : String(err)}), so its exit code decides`);
    return undefined;
  }
}

/**
 * Call one apply command (#3804) with `CHANT_HOOKS` and `CHANT_HOOKS_RESULT`.
 * When the apply runs the apply-stage hooks, read their outcomes back: a hold
 * with no approval standing settles the gate and, once approved, calls the
 * apply again; an `after-apply` failure means the runs applied and the wave
 * fails; an apply that exited 0 without running its hooks fails the wave.
 */
async function callApply(
  options: RunOpWaveOptions,
  ctx: WaveContext,
  decision: OpWaveDecision,
  runs: readonly OpWaveRun[],
  planned: ReadonlyMap<string, OpWaveMember>,
  argv: string[],
  call: { label: string; key: string; runsPath: string; wave?: boolean },
  recordPath?: string,
): Promise<ApplyCall> {
  const { spec, k, wave, cwd, exec, log, result } = ctx;
  const byApply = decision.applyHooksRunBy === "apply";
  const dir = `.chant/op-waves/${spec.name}/wave-${k}`;
  const filePath = `${dir}/${call.key}.json`;
  const resultPath = `${dir}/${call.key}-result.json`;
  const outcomePath = `${dir}/${call.key}-outcome.json`;
  const appliedRunsPath = `${dir}/${call.key}-runs-result.json`;
  const handed: Partial<Record<OpWaveHookMoment, OpWaveHook[]>> = {};
  if (byApply) {
    for (const m of ["before-apply", "after-apply"] as const) if (decision.hooks?.[m]?.length) handed[m] = decision.hooks[m];
  }
  for (let pass = 0; pass < 2; pass++) {
    const approved = decision.status === "approved";
    const file: OpWaveHooksFile = {
      version: 1,
      opWaves: spec.name,
      op: spec.op,
      wave: wave.name,
      number: k,
      base: decision.base,
      digest: decision.digest,
      approved,
      ...(decision.heldBy?.length ? { heldBy: decision.heldBy } : {}),
      runBy: byApply ? "apply" : "chant",
      runs: hookRuns(ctx, runs, planned),
      runsFile: call.runsPath,
      hooks: handed,
      outcomes: [...result.hooks],
      ...(byApply ? { result: resultPath } : {}),
    };
    mkdirSync(join(cwd, dir), { recursive: true });
    writeFileSync(join(cwd, filePath), JSON.stringify(file, null, 2) + "\n");
    rmSync(join(cwd, resultPath), { force: true });
    rmSync(join(cwd, outcomePath), { force: true });
    if (call.wave) rmSync(join(cwd, appliedRunsPath), { force: true });
    let code: number;
    try {
      const env = { CHANT_HOOKS: filePath, CHANT_APPLY_OUTCOME: outcomePath, ...(call.wave ? { CHANT_APPLY_RUNS_RESULT: appliedRunsPath } : {}), ...(byApply ? { CHANT_HOOKS_RESULT: resultPath } : {}) };
      // #4588: an applyWave its caller runs in process.
      code = call.wave && options.waveExec ? await options.waveExec(argv, cwd, env) : exec(argv, cwd, env);
    } catch (err) {
      log(`${call.label}: the apply did not run: ${err instanceof Error ? err.message : String(err)}`);
      code = 127;
    }
    // #3821: an apply that applied nothing, and says why, is not a failure.
    const said = readApplyOutcome(join(cwd, outcomePath), call.label, log);
    if (said) {
      if (byApply) {
        try {
          const back = JSON.parse(readFileSync(join(cwd, resultPath), "utf-8")) as OpWaveHooksResult;
          if (Array.isArray(back?.outcomes)) result.hooks.push(...back.outcomes);
        } catch {
          // No hooks ran.
        }
      }
      log(`${call.label}: the apply applied nothing: ${said.outcome}${said.reason ? ` (${said.reason})` : ""}${said.holder ? `, held by run ${said.holder.run}` : ""}`);
      return { outcome: "applied-nothing", said };
    }
    // #4291: a failed applyWave that says which runs applied fails only the others.
    const failedCall = (): ApplyCall => {
      const applied = call.wave ? readAppliedRuns(join(cwd, appliedRunsPath), call.label, log) : undefined;
      return { outcome: "failed", ...(applied?.length ? { applied } : {}) };
    };
    if (!byApply) return code === 0 ? { outcome: "applied" } : failedCall();
    let back: OpWaveHooksResult | null = null;
    try {
      back = JSON.parse(readFileSync(join(cwd, resultPath), "utf-8")) as OpWaveHooksResult;
    } catch {
      back = null;
    }
    const outcomes = Array.isArray(back?.outcomes) ? back!.outcomes : [];
    const moments = Array.isArray(back?.moments) ? back!.moments : [];
    result.hooks.push(...outcomes);
    const holds = outcomes.filter((o) => o.moment === "before-apply" && o.outcome === "held").map((o) => `${o.moment} hook ${o.name}${o.target ? ` (${o.target})` : ""}`);
    if (holds.length > 0 && !approved) {
      if (code === 0) {
        log(`${call.label}: the apply exited 0 although ${holds.join(", ")} held it and no approval stood; an apply applies nothing on a hold`);
        return { outcome: "failed" };
      }
      if (pass > 0 || !(await settleHolds(options, ctx, decision, holds, recordPath))) return { outcome: "waiting" };
      if (!(await spendApproval(options, ctx, decision))) return { outcome: "failed" };
      if (recordPath && decision.spentAt) writeRecord(recordPath, decision, result);
      continue;
    }
    const afterFailed = outcomes.find((o) => o.moment === "after-apply" && o.outcome === "failed");
    if (afterFailed) return { outcome: "applied", problem: `${call.label} applied, and then the after-apply hook ${afterFailed.name} failed` };
    if (code !== 0) return failedCall();
    const skipped = (["before-apply", "after-apply"] as const).filter((m) => handed[m] && !moments.includes(m));
    if (skipped.length > 0) {
      return { outcome: "applied", problem: `${call.label}: the apply exited 0 without running its ${skipped.join(" and ")} hooks (runOpWaveApplyHooks with CHANT_HOOKS), which the spec at base hands it` };
    }
    return { outcome: "applied" };
  }
  return { outcome: "failed" };
}

/**
 * Apply `runs` of a decided wave: the before-apply hooks, the apply (one call
 * per run, or one `applyWave` call for the set), then the after-apply hooks.
 * A hook that holds the wave here, or held a share job's plan, makes it wait
 * for an approval of the decided digest unless one already stands. Under
 * `hooks.apply.runBy: "apply"` the apply call runs the apply-stage hooks
 * itself, under its lock (#3804).
 */
async function applyStage(
  options: RunOpWaveOptions,
  ctx: WaveContext,
  decision: OpWaveDecision,
  runs: readonly OpWaveRun[],
  planned: ReadonlyMap<string, OpWaveMember>,
  earlierHolds: readonly string[],
  recordPath?: string,
): Promise<void> {
  const { spec, k, wave, log, result } = ctx;
  if (runs.length === 0) return;
  const byApply = decision.applyHooksRunBy === "apply";
  const holds = [...earlierHolds];
  if (!byApply) {
    const before = await runHooks(ctx, "before-apply", decision.hooks?.["before-apply"], runs, planned, decision.digest);
    if (before.failed) {
      failed(ctx, `a hook before the apply failed, so nothing in wave ${k} was applied`);
      return;
    }
    if (before.waitingOn) {
      markHeldOn(decision, before.waitingOn);
      // #4992: an applying job's hold goes to its record job, which records the other gate's pending fact.
      if (before.waitingOn.deferred) result.handoff = { ...result.handoff, heldOn: before.waitingOn };
      if (recordPath) {
        writeRecord(recordPath, decision, result);
        await runGateHooks(ctx, decision, recordPath);
      }
      result.decision = decision;
      result.exitCode = CHANT_EXIT.waiting;
      return;
    }
    holds.push(...before.holds);
  }
  if (!(await settleHolds(options, ctx, decision, holds, recordPath))) return;
  // #4552: on the resource grain the wave holds the rows its runs change, before its approval is spent.
  // #4992: a split wave's gate job holds them for its applying jobs, which hold no write token.
  const lease = spec.step && options.phase !== "apply" ? await leaseWaveRows(options, ctx, runs) : undefined;
  if (lease && "failed" in lease) {
    failed(ctx, lease.failed);
    return;
  }
  if (lease && "outcome" in lease) {
    log(`wave ${k} (${wave.name}): applied nothing: ${lease.reason}`);
    result.outcome = lease;
    result.exitCode = CHANT_EXIT.held;
    if (recordPath) writeRecord(recordPath, decision, result);
    return;
  }
  try {
    // #4581: under the lease the grain took, a newer commit that applies the same targets makes this apply stand down.
    if (await standDownForNewer(options, ctx, decision, runs, recordPath)) return;
    await applyLeased(options, ctx, decision, runs, planned, byApply, recordPath);
  } finally {
    if (lease && !(await lease.release())) log(`wave ${k} (${wave.name}): could not let go of the rows it held; the next apply takes them over once this run is gone`);
  }
}

/**
 * Stand down for a newer commit (#4581), when the spec's `standDown` (or
 * the job's option) asks: a newer commit on the branch whose spec at the
 * tip applies every one of `runs` in this wave makes the wave apply
 * nothing, with the `stood-down` outcome and exit 6. The approval is left
 * unspent. True when it stood down.
 */
async function standDownForNewer(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, runs: readonly OpWaveRun[], recordPath?: string): Promise<boolean> {
  const { spec, k, wave, cwd, log, result } = ctx;
  if (!(options.standDown ?? spec.standDown === true)) return false;
  const newer = await (options.newerCommit ?? gitOpWaveNewerCommit)(cwd, options.head);
  if (!newer) return false;
  const targets = runs.map((r) => r.target);
  let atTip: OpWavesSpec | null;
  try {
    const { text } = (options.show ?? gitShowAtBase)(newer.tip, options.specFile.replace(/^\.\//, "").split("\\").join(posix.sep), cwd);
    atTip = text === null ? null : parseOpWavesSpec(text, `${options.specFile} at ${newer.tip.slice(0, 12)}`);
  } catch (err) {
    log(`wave ${k} (${wave.name}): ${newer.branch} has a newer commit ${newer.tip.slice(0, 12)}, and its spec cannot be read (${err instanceof Error ? err.message : String(err)}), so this job applies`);
    return false;
  }
  if (!tipAppliesTargets(atTip, newer.branch, wave.name, targets, options.defaultBranch ?? opWaveDefaultBranch())) {
    log(`wave ${k} (${wave.name}): ${newer.branch} has a newer commit ${newer.tip.slice(0, 12)}, and its wave does not apply every target of this job, so this job applies`);
    return false;
  }
  const reason = opWaveStandDownReason(newer, targets);
  log(`wave ${k} (${wave.name}): standing down, nothing applied: ${reason}`);
  result.outcome = { outcome: "stood-down", reason };
  result.supersededBy = { branch: newer.branch, commit: newer.tip };
  result.exitCode = CHANT_EXIT.superseded;
  if (recordPath) writeRecord(recordPath, decision, result);
  return true;
}

/** {@link applyStage} once its holds are settled and, on the resource grain, its rows held. */
async function applyLeased(
  options: RunOpWaveOptions,
  ctx: WaveContext,
  decision: OpWaveDecision,
  runs: readonly OpWaveRun[],
  planned: ReadonlyMap<string, OpWaveMember>,
  byApply: boolean,
  recordPath?: string,
): Promise<void> {
  const { spec, k, wave, log, result } = ctx;
  if (!(await spendApproval(options, ctx, decision))) return;
  if (!(await spendOverrides(ctx, decision))) return;
  if (recordPath && (decision.spentAt || decision.overridesSpentAt)) writeRecord(recordPath, decision, result);
  const problems: string[] = [];
  let waiting = false;
  let nothing: OpWaveApplyOutcome | undefined;
  if (spec.applyWave) {
    const runsPath = writeRunsFile(ctx, runs, planned, decision.digest);
    const argv = opWaveArgv(spec.applyWave, { op: spec.op, wave: wave.name, runs: runsPath, plans: opWavePlansPath(spec, k) });
    // #4555: one call applies every run, so each run's step spans that call.
    const startedMs = runs.map((r) => targetStarted(options, k, r.target))[0] ?? Date.now();
    const got = await callApply(options, ctx, decision, runs, planned, argv, { label: `wave ${k} (${wave.name})`, key: "hooks", runsPath, wave: true }, recordPath);
    const said = new Set(got.outcome === "failed" ? (got.applied ?? []) : []);
    const settle = (target: string): "ok" | "failed" | "skipped" => (got.outcome === "applied" || said.has(target) ? "ok" : got.outcome === "failed" ? "failed" : "skipped");
    for (const r of runs) targetSettled(options, result, k, r.target, startedMs, settle(r.target));
    if (got.outcome === "applied-nothing") nothing = got.said;
    else if (got.outcome === "applied") {
      result.applied.push(...runs.map((r) => r.target));
      if (got.problem) problems.push(got.problem);
    } else if (got.outcome === "waiting") waiting = true;
    else if (said.size > 0) {
      // #4291: the apply said which runs applied, so a failure blocks only what depends on the others.
      const applied = runs.filter((r) => said.has(r.target)).map((r) => r.target);
      const failedRuns = runs.filter((r) => !said.has(r.target)).map((r) => r.target);
      log(`wave ${k} (${wave.name}): apply failed for ${failedRuns.join(", ")}; ${applied.join(", ")} applied`);
      result.applied.push(...applied);
      result.failed.push(...failedRuns);
    } else {
      log(`wave ${k} (${wave.name}): apply failed, so none of ${runs.map((r) => r.target).join(", ")} counts as applied`);
      result.failed.push(...runs.map((r) => r.target));
    }
  } else if (spec.step && wave.together) {
    // #4842: the wave's runs apply in one call of the step's capability.
    await applyStepRunsTogether(options, ctx, runs);
  } else if (spec.step && (wave.parallelism ?? spec.parallelism ?? 1) > 1) {
    // #4625: the step's runs apply several at once.
    await applyStepRunsAtOnce(options, ctx, runs, wave.parallelism ?? spec.parallelism!);
  } else {
    const order = new Map(runs.map((r, i) => [r.target, i]));
    for (const [i, run] of runs.entries()) {
      // #4322: a run listed before this one that failed, or was blocked, blocks it.
      const dep = (run.dependsOn ?? []).filter((d) => (order.get(d) ?? Infinity) < i && (result.failed.includes(d) || result.blocked?.[d] !== undefined)).sort()[0];
      if (dep !== undefined) {
        const by = result.blocked?.[dep] ?? dep;
        result.blocked = { ...result.blocked, [run.target]: by };
        log(`${run.target}: blocked by ${by}, so not applied`);
        continue;
      }
      if (spec.step) {
        // #4545: the run applies through its step, with the plan the gate decided.
        const plan = ctx.steps?.get(run.target);
        if (!plan) {
          log(`${run.target}: this job holds no plan of it to apply`);
          result.failed.push(run.target);
          continue;
        }
        const registry = await opWaveRegistry(options, ctx.cwd, options.capabilities);
        const startedMs = targetStarted(options, k, run.target);
        const got = await applyStepRun(ctx, registry, run, plan);
        targetSettled(options, result, k, run.target, startedMs, got.outcome === "applied" ? "ok" : got.outcome === "moved" ? "skipped" : "failed", {
          ...(got.outcome !== "applied" ? { error: got.reason } : {}),
          ...(got.facts ? { facts: got.facts } : {}),
          ...(got.files ? { files: got.files } : {}),
        });
        if (got.outcome === "applied") result.applied.push(run.target);
        else if (got.outcome === "moved") {
          log(`${run.target}: its plan moved since wave ${k} was decided, so it was not applied: ${got.reason}`);
          result.moved.push(run.target);
        } else {
          log(`${run.target}: apply failed: ${got.reason}`);
          result.failed.push(run.target);
        }
        continue;
      }
      const key = run.target.replace(/[^A-Za-z0-9._-]/g, "_");
      // Under runBy "apply" each run's apply runs its own apply-stage hooks, over a runs file of that run alone.
      const runsPath = byApply ? writeRunsFile(ctx, [run], planned, decision.digest, `.chant/op-waves/${spec.name}/wave-${k}/${key}.runs.json`) : opWaveRunsPath(spec, k);
      const argv = opWaveArgv(spec.apply ?? OP_WAVE_DEFAULT_APPLY, { op: run.op ?? spec.op, target: run.target, wave: wave.name, plan: opWavePlanPath(spec, k, run.target) });
      const startedMs = targetStarted(options, k, run.target);
      const got = await callApply(options, ctx, decision, [run], planned, argv, { label: run.target, key: `${key}.hooks`, runsPath }, recordPath);
      targetSettled(options, result, k, run.target, startedMs, got.outcome === "applied" ? "ok" : got.outcome === "failed" ? "failed" : "skipped");
      if (got.outcome === "applied-nothing") {
        nothing = got.said;
        break;
      }
      if (got.outcome === "waiting") {
        waiting = true;
        break;
      }
      if (got.outcome === "applied") {
        result.applied.push(run.target);
        if (got.problem) problems.push(got.problem);
      } else {
        log(`${run.target}: apply failed`);
        result.failed.push(run.target);
      }
    }
  }
  if (spec.step) await recordStepReleases(options, ctx, decision, runs);
  // #5345: a split wave's applying job holds no write token; its record job plans the dependents.
  if (options.phase !== "apply") await replanAfterWave(options, { cwd: ctx.cwd, log: ctx.log, env: spec.labels?.Env ?? wave.name, k }, decision.replanDependents, ctx.result.applied);
  if (recordPath && byApply) writeRecord(recordPath, decision, result);
  if (nothing) {
    // #3821: no run counts as failed; the wave stops here, or plans again.
    if (nothing.outcome === "replan") {
      result.replan = { ...(nothing.reason ? { reason: nothing.reason } : {}) };
      return;
    }
    result.outcome = nothing;
    result.exitCode = nothing.outcome === "stood-down" ? CHANT_EXIT.superseded : CHANT_EXIT.held;
    if (recordPath) writeRecord(recordPath, decision, result);
    return;
  }
  if (waiting) {
    result.exitCode = decision.status === "refused" ? refusedExit(decision) : CHANT_EXIT.waiting;
    return;
  }
  if (result.failed.length > 0) {
    // #5324: within the tolerance read at base, the failed runs stay failed and the wave counts as applied.
    const tolerated = opWaveToleratedFailures(decision.failureTolerance, runs.length);
    if (result.failed.length > tolerated) {
      result.exitCode = 1;
      return;
    }
    log(`wave ${k} (${wave.name}): ${result.failed.length} run${result.failed.length === 1 ? "" : "s"} failed (${result.failed.join(", ")}), within its failure tolerance of ${tolerated}, so the wave goes on`);
  }
  // #4545: a run its step refused as moved applied nothing, so the wave exits moved and its after-apply hooks do not run.
  if (spec.step && result.moved.length > 0) {
    result.exitCode = CHANT_EXIT.moved;
    return;
  }
  if (problems.length > 0) {
    for (const p of problems) log(p);
    result.exitCode = 1;
    return;
  }
  if (!byApply) {
    const after = await runHooks(ctx, "after-apply", decision.hooks?.["after-apply"], runs, planned, decision.digest);
    if (after.failed) failed(ctx, `wave ${k} (${wave.name}) applied, and then a hook after the apply failed`);
  }
  if (recordPath && result.hooks.length > 0) writeRecord(recordPath, decision, result);
}

/**
 * A `together` wave's runs applied in one `runGroup` call (#4842), with the
 * run hooks around it: each run's `beforeApply` first, and any that stops
 * one fails every run with nothing applied, since the one call applies them
 * all; then the call, each run with its own environment; then each run's
 * `afterApply`, whose files go on the run and whose failure fails a run that
 * applied. The outcomes land in the result in the wave's order.
 */
async function applyStepRunsTogether(options: RunOpWaveOptions, ctx: WaveContext, runs: readonly OpWaveRun[]): Promise<void> {
  const { spec, k, wave, log, result } = ctx;
  const missing = runs.filter((r) => !ctx.steps?.get(r.target)).map((r) => r.target);
  if (missing.length > 0) {
    log(`wave ${k} (${wave.name}): this job holds no plan of ${missing.join(", ")}, so none of its runs applied`);
    result.failed.push(...runs.map((r) => r.target));
    return;
  }
  const registry = await opWaveRegistry(options, ctx.cwd, options.capabilities);
  const hooks = opWaveRunHookList(options.runHooks);
  const planned = runs.map((run) => {
    const plan = ctx.steps!.get(run.target)!;
    return { run, plan, hook: { ...runHookRun(ctx, run), planDigest: plan.planDigest, plan: opWavePlanPath(spec, k, run.target), ...(plan.artifact !== undefined ? { artifact: plan.artifact } : {}) } };
  });
  const startedMs = new Map(runs.map((r) => [r.target, targetStarted(options, k, r.target)]));
  for (const p of hooks.length > 0 ? planned : []) {
    const stop = await runOpWaveBeforeApply(hooks, p.hook);
    if (stop === undefined) continue;
    log(`${p.run.target}: ${stop}, so none of wave ${k}'s runs applied`);
    for (const r of runs) targetSettled(options, result, k, r.target, startedMs.get(r.target)!, "failed", { error: r.target === p.run.target ? stop : `not applied: ${p.run.target}: ${stop}` });
    result.failed.push(...runs.map((r) => r.target));
    return;
  }
  const got = await applyOpWaveStepGroup({ spec, wave, registry, cwd: ctx.cwd, runEnv: (target) => ctx.runEnv?.get(target) }, planned);
  for (const [i, p] of planned.entries()) {
    let outcome = got[i]!;
    let files: string[] | undefined;
    if (hooks.length > 0) {
      const after = await runOpWaveAfterApply(hooks, { ...p.hook, outcome: outcome.outcome, ...(outcome.outcome === "applied" ? { output: outcome.output } : { reason: outcome.reason }) });
      if (after.files.length > 0) files = after.files;
      if (after.failed && outcome.outcome === "applied") outcome = { outcome: "failed", reason: `applied, and then ${after.failed}`, ...(outcome.facts ? { facts: outcome.facts } : {}) };
      else if (after.failed) log(`${p.run.target}: ${after.failed}`);
    }
    const target = p.run.target;
    targetSettled(options, result, k, target, startedMs.get(target)!, outcome.outcome === "applied" ? "ok" : outcome.outcome === "moved" ? "skipped" : "failed", {
      ...(outcome.outcome !== "applied" ? { error: outcome.reason } : {}),
      ...(outcome.facts ? { facts: outcome.facts } : {}),
      ...(files ? { files } : {}),
    });
    if (outcome.outcome === "applied") result.applied.push(target);
    else if (outcome.outcome === "moved") {
      log(`${target}: its plan moved since wave ${k} was decided, so it was not applied: ${outcome.reason}`);
      result.moved.push(target);
    } else {
      log(`${target}: apply failed: ${outcome.reason}`);
      result.failed.push(target);
    }
  }
}

/**
 * A wave's step runs applied at most `limit` at once (#4625). A run waits
 * for each run the wave lists before it that it depends on, and is blocked,
 * as one at a time, when that one failed or was blocked. The outcomes land
 * in the result in the wave's order.
 */
async function applyStepRunsAtOnce(options: RunOpWaveOptions, ctx: WaveContext, runs: readonly OpWaveRun[], limit: number): Promise<void> {
  const { spec, k, wave, log, result } = ctx;
  type Outcome = { applied: true } | { failed: true } | { moved: true } | { blockedBy: string };
  const order = new Map(runs.map((r, i) => [r.target, i]));
  const registry = await opWaveRegistry(options, ctx.cwd, options.capabilities);
  // #4864: the section the wave's plans took turns in, so an apply that inits again waits its turn too.
  const serial = runs.length > 1 ? (ctx.serial ??= keyedSerial()) : undefined;
  const settled = new Map<string, Promise<Outcome>>();
  const outcomes = await mapLimited(runs, limit, (run, i) => {
    const going = (async (): Promise<Outcome> => {
      const earlier = (run.dependsOn ?? []).filter((d) => (order.get(d) ?? Infinity) < i).sort();
      for (const dep of earlier) {
        const got = await settled.get(dep)!;
        if ("failed" in got || "blockedBy" in got) {
          const by = "blockedBy" in got ? got.blockedBy : dep;
          log(`${run.target}: blocked by ${by}, so not applied`);
          return { blockedBy: by };
        }
      }
      const plan = ctx.steps?.get(run.target);
      if (!plan) {
        log(`${run.target}: this job holds no plan of it to apply`);
        return { failed: true };
      }
      const startedMs = targetStarted(options, k, run.target);
      const got = await applyStepRun(ctx, registry, run, plan, serial);
      targetSettled(options, result, k, run.target, startedMs, got.outcome === "applied" ? "ok" : got.outcome === "moved" ? "skipped" : "failed", {
        ...(got.outcome !== "applied" ? { error: got.reason } : {}),
        ...(got.facts ? { facts: got.facts } : {}),
        ...(got.files ? { files: got.files } : {}),
      });
      if (got.outcome === "applied") return { applied: true };
      if (got.outcome === "moved") {
        log(`${run.target}: its plan moved since wave ${k} was decided, so it was not applied: ${got.reason}`);
        return { moved: true };
      }
      log(`${run.target}: apply failed: ${got.reason}`);
      return { failed: true };
    })();
    settled.set(run.target, going);
    return going;
  });
  for (const [i, got] of outcomes.entries()) {
    const target = runs[i]!.target;
    if ("applied" in got) result.applied.push(target);
    else if ("moved" in got) result.moved.push(target);
    else if ("failed" in got) result.failed.push(target);
    else result.blocked = { ...result.blocked, [target]: got.blockedBy };
  }
}

/**
 * The replan step (#5345): once a wave applied, when `replanDependents` at
 * base names one of the runs it applied, `chant components replan` runs in
 * the job for the applied runs (`../components/upstream-replan.ts`). It only
 * plans, and the plan waits at its gate. Whatever it finds is a line in the
 * log: it never changes the wave's exit code, since the wave applied.
 * Without `replanDependents` at base nothing runs.
 */
async function replanAfterWave(
  options: RunOpWaveOptions,
  at: { cwd: string; log: (line: string) => void; env: string; k: number },
  replanDependents: readonly string[] | undefined,
  applied: readonly string[],
): Promise<void> {
  if (!replanDependents || replanDependents.length === 0 || applied.length === 0) return;
  if (!applied.some((target) => replanDependents.some((p) => opWaveRunMatches(p, target)))) return;
  const step = options.replan ?? (async (input) => (await import("../cli/handlers/replan")).replanStep(input));
  try {
    const line = await step({ cwd: at.cwd, env: at.env, components: [...applied].sort(), replanDependents: [...replanDependents] });
    at.log(`wave ${at.k}: ${line}`);
  } catch (err) {
    at.log(`wave ${at.k}: the dependents of the applied runs were not planned again: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * The release records of the runs this wave applied through its step
 * (#4615), one per run, on the environment ledger each names. A record that
 * is not written is a line in the log and the job's exit code stays, except
 * one written whose push never landed after its replays (plywood#22 finding
 * 9), which fails the wave by name.
 */
async function recordStepReleases(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, runs: readonly OpWaveRun[]): Promise<void> {
  if (options.releases === false) return;
  // #4992: a split wave's applying job holds no write token; its record job writes the releases.
  if (options.phase === "apply") {
    const requests = stepReleaseRequests(options, ctx, decision, runs);
    if (requests.length > 0) ctx.result.handoff = { ...ctx.result.handoff, releases: requests };
    return;
  }
  const port = options.releases ?? (options.gates ? undefined : gitOpWaveReleasePort({ cwd: ctx.cwd }));
  if (!port) return;
  await writeStepReleases(port, ctx, stepReleaseRequests(options, ctx, decision, runs));
}

/** The release requests of the runs this wave applied through its step (#4615). */
function stepReleaseRequests(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, runs: readonly OpWaveRun[]): OpWaveReleaseRequest[] {
  const { spec, wave, result } = ctx;
  const applied = new Set(result.applied);
  let gitSha = options.head;
  const requests: OpWaveReleaseRequest[] = [];
  for (const run of runs) {
    if (!applied.has(run.target)) continue;
    const names = opWaveReleaseNames(spec, wave, run);
    const plan = ctx.steps?.get(run.target);
    if (!names || !plan) continue;
    if (gitSha === undefined) {
      try {
        gitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ctx.cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      } catch {
        gitSha = "";
      }
    }
    // #5387: the wave's change risk rides with its release records, for the cut to bind.
    const risk = decision.risk ? { risk: { op: spec.name, wave: ctx.k, name: wave.name, digest: decision.digest, risk: decision.risk } } : {};
    requests.push({ ...names, target: run.target, planDigest: plan.planDigest, ...(gitSha ? { gitSha } : {}), ...(decision.approvedBy ? { approver: decision.approvedBy } : {}), ...risk });
  }
  return requests;
}

/** Write release requests (#4615), failing the wave through `ctx` when one never reached the remote. */
async function writeStepReleases(port: OpWaveReleasePort, ctx: WaveContext, requests: readonly OpWaveReleaseRequest[]): Promise<void> {
  for (const lost of await submitStepReleases(port, requests, `wave ${ctx.k} (${ctx.wave.name})`, ctx.log)) failed(ctx, lost);
}

/**
 * Write release requests on their release ledgers (#4615): a line per run
 * recorded or not. Returns a failure for each one written that never
 * reached the remote (plywood#22 finding 9), which fails the wave.
 */
async function submitStepReleases(port: OpWaveReleasePort, requests: readonly OpWaveReleaseRequest[], label: string, log: (line: string) => void): Promise<string[]> {
  if (requests.length === 0) return [];
  // #5387: the change risk first, so the release records' push carries it. One that is not written fails the wave:
  // a later stage would read the release as carrying no score and ask for fewer approvals than the score would.
  const lost: string[] = [];
  if (port.recordRisk && requests.some((r) => r.risk)) {
    try {
      await port.recordRisk([...requests]);
    } catch (err) {
      lost.push(`${label}: applied, and the change risk was not written beside its release records, so the wave fails rather than leave a release that carries no score: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  let outcomes: OpWaveReleaseOutcome[];
  try {
    outcomes = await port.record([...requests]);
  } catch (err) {
    log(`${label}: applied, and no release record was written: ${err instanceof Error ? err.message : String(err)}`);
    return lost;
  }
  for (const [i, req] of requests.entries()) {
    const got = outcomes[i];
    if (got?.recorded) log(`${req.target}: recorded on the "${got.env}" release ledger as ${got.component} ${got.digest}${got.releaseDigest ? ` under release ${got.releaseDigest}` : ""}`);
    else if (got && !got.recorded && got.lost) lost.push(`${req.target}: applied, and LifecyclePushLostError: the release record for ${req.component} in "${req.env}" was written and never reached the remote, so the wave fails: ${got.reason}`);
    else log(`${req.target}: applied, and no release record was written for ${req.component} in "${req.env}": ${got?.reason ?? "the port gave no answer"}`);
  }
  return lost;
}

/**
 * Record that the wave applies under its approval (#3784), which spends it:
 * one line in `_gates/<name>/applied.jsonl`, before anything applies, as
 * terragucci's wave gate writes it. Only an approved wave under the spend
 * rule records, and only once. False when the line could not be written, or
 * was written but did not reach the remote the next run reads (#3985): the
 * wave then fails and applies nothing, since an apply the record misses
 * would leave its approval standing. A ledger with no remote is the whole
 * ledger, so a line recorded there is spent.
 */
async function spendApproval(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision): Promise<boolean> {
  // #5047: an approval of these very plans left standing while the gate let them through is spent as they apply.
  if (decision.spendStanding && decision.spend === "base" && decision.status === "not-required" && !decision.spentAt && options.phase !== "apply") {
    await spendStanding(options, ctx, decision);
    return true;
  }
  if (!decision.spend || decision.status !== "approved" || decision.spentAt || !decision.approvedAt) return true;
  const { spec, k, wave, cwd, log } = ctx;
  const port = options.gates ?? gitGateLedgerPort({ cwd });
  const now = options.now ?? new Date().toISOString();
  const record: AppliedGateRecord = {
    ...(decision.remainder && decision.changes ? remainderFields(options, ctx, decision, decision.changes) : {}),
    version: 1,
    kind: "applied",
    op: spec.name,
    gate: decision.gate,
    planDigest: decision.digest,
    approvedAt: decision.approvedAt,
    approvedBy: decision.approvedBy ?? "",
    timestamp: now,
    wave: { number: k, name: wave.name },
    ...(decision.via === "pr-review" && decision.review ? { review: { ...(decision.review.pr !== undefined ? { pr: decision.review.pr } : {}), ...(decision.review.head ? { head: decision.review.head } : {}) } } : {}),
  };
  try {
    if (!port.appendApplied) throw new Error("this gate ledger cannot record an applied approval");
    const pushed = await port.appendApplied(record);
    requireSpendPushed(pushed);
    if (!pushed.pushed && pushed.pushWarning) log(`wave ${k} (${wave.name}): ${pushed.pushWarning}`);
  } catch (err) {
    failed(ctx, `wave ${k} (${wave.name}) could not record that it applies under the approval by ${record.approvedBy}, so nothing applied: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
  decision.spentAt = now;
  log(`wave ${k} (${wave.name}) applies under the approval by ${record.approvedBy} at ${record.approvedAt}, which is now spent`);
  if (record.changes) log(`wave ${k} (${wave.name}): ${record.changes.length} change${record.changes.length === 1 ? "" : "s"} recorded on the applied line, so an apply that stops applies the rest under this approval`);
  return true;
}

/**
 * What an applied line carries under `approvals.remainder` (#5047): the
 * changes, the digest members that are no run, the commit, the run, and
 * where the run is, so `chant run resume` starts it again once it is gone.
 * A split wave's gate job writes the line and its applying job is the one
 * that may stop: GitHub re-runs a run's failed jobs, so the gate job's run
 * resumes the applying job. GitLab retries one job by its id and Forgejo
 * starts a new run of the branch, so there the gate job's locator carries
 * what the generator told it (#5052): the applying and record jobs' names,
 * or the run's dispatch inputs. A gate job told neither names no run.
 */
function remainderFields(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, changes: AppliedGateChange[]): Partial<AppliedGateRecord> {
  const commit = waveHeadOf(options, ctx.cwd);
  const runId = ciRunIdFromEnv();
  const locator = resolveGateRunLocator();
  const resume = options.phase === "gate" ? opWaveSplitResumeLocator(locator) : locator;
  return {
    changes,
    ...(decision.extras?.length ? { extras: decision.extras.map((e) => ({ member: e.member, planDigest: e.planDigest })) } : {}),
    ...(commit ? { commit } : {}),
    ...(runId ? { runId } : {}),
    ...(resume ? { resume } : {}),
  };
}

/**
 * Under `approvals.remainder` (#5047), in a job with the token that decides
 * a whole wave (its own job, or a split wave's gate job): the changes the
 * plans make, kept on the decision for the applied line and the applying
 * job; with plans that change nothing, the close of a stopped apply; else
 * the stopped apply at this commit whose rest these plans are, which the
 * decision then `resumes`. A ledger that cannot be read resumes nothing.
 */
async function remainderOf(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision, members: readonly OpWaveMember[], extras: readonly WaveMember[] | undefined): Promise<void> {
  const { spec, k, wave, cwd, log } = ctx;
  const label = `wave ${k} (${wave.name})`;
  // Only a wave one job applies says how its apply ended.
  if ((wave.shares ?? 1) > 1 || wave.jobs !== undefined) return;
  const changes = opWaveApprovedChanges(members, ctx.steps);
  if (changes) decision.changes = changes;
  const changing = members.some((m) => m.empty !== true) || (extras?.length ?? 0) > 0;
  if (changing && !changes) log(`${label}: a run that changes something plans on no resource grain, or gave no resource digests, so an apply of it that stops cannot apply the rest under its approval`);
  const port = options.gates ?? gitGateLedgerPort({ cwd });
  if (!port.readApplied || !port.readFinished) return;
  let applied: AppliedGateRecord[];
  let finished: FinishedGateRecord[];
  try {
    applied = await port.readApplied(spec.name);
    finished = await port.readFinished(spec.name);
  } catch (err) {
    log(`${label}: the applied lines could not be read (${err instanceof Error ? err.message : String(err)}), so no stopped apply is taken up`);
    return;
  }
  if (!changing) {
    // Nothing is left to change: something applied the rest of a stopped apply, which is closed as applied.
    const open = opWaveUnfinishedApply(applied, finished, decision.gate);
    if (open) await writeApplyFinished(options, ctx, { gate: open.gate, planDigest: open.planDigest, applied: open.timestamp }, "applied", `the apply of ${open.planDigest} stopped before it finished, and nothing of it is left to apply`);
    return;
  }
  const stopped = opWaveStoppedApply(applied, finished, decision.gate, waveHeadOf(options, cwd));
  if (!stopped?.changes) return;
  const cover = opWaveCoverRemainder(stopped.changes, changes, { now: extras, approved: stopped.extras });
  if (!cover.covered) {
    log(`${label}: the apply of ${stopped.planDigest}, approved by ${stopped.approvedBy}, stopped before it finished, but ${cover.why}, so these plans need an approval of their own`);
    return;
  }
  decision.resumes = { planDigest: stopped.planDigest, appliedAt: stopped.timestamp, approvedAt: stopped.approvedAt, approvedBy: stopped.approvedBy };
  log(
    `${label}: the apply of ${stopped.planDigest}, approved by ${stopped.approvedBy}, stopped before it finished; ${cover.done.length} of its ${stopped.changes.length} change${stopped.changes.length === 1 ? "" : "s"} ` +
      `are done, and these plans make the other ${cover.remaining.length}, so that approval covers them`,
  );
}

/**
 * Write how an apply under an approval ended (#5047): the finished line
 * that names the applied line. Never fails the wave; a line that cannot be
 * written is logged, and a resume may apply what is left again, each change
 * of which the approval covered.
 */
async function writeApplyFinished(options: RunOpWaveOptions, ctx: { spec: Pick<OpWavesSpec, "name">; k: number; wave: { name: string }; cwd: string; log: (line: string) => void }, line: { gate: string; planDigest: string; applied: string }, result: FinishedGateRecord["result"], why?: string): Promise<void> {
  const { spec, k, cwd, log } = ctx;
  const label = `wave ${k} (${ctx.wave.name})`;
  const port = options.gates ?? gitGateLedgerPort({ cwd });
  try {
    if (!port.appendFinished) throw new Error("this gate ledger keeps no finished lines");
    const pushed = await port.appendFinished({ version: 1, kind: "finished", op: spec.name, gate: line.gate, planDigest: line.planDigest, applied: line.applied, result, timestamp: options.now ?? new Date().toISOString() });
    if (!pushed.pushed && pushed.pushWarning && !isLifecycleLocalNote(pushed.pushWarning)) log(`${label}: the finished line of its apply was written and not pushed: ${pushed.pushWarning}`);
    log(`${label}: ${why ?? `its apply under the approval ${result === "applied" ? "applied" : "failed"}`}; recorded on the finished line`);
  } catch (err) {
    log(`${label}: how its apply ended was not recorded (${err instanceof Error ? err.message : String(err)}); a resume may apply what is left again, and each change it makes is one the approval covered`);
  }
}

/** The applied line a decision's apply wrote or took up (#5047), when it names changes; what its finished line names. */
function remainderLine(decision: Pick<OpWaveDecision, "remainder" | "changes" | "resumes" | "spentAt" | "gate" | "digest">): { gate: string; planDigest: string; applied: string } | undefined {
  if (!decision.remainder || !decision.spentAt) return undefined;
  if (decision.resumes) return { gate: decision.gate, planDigest: decision.resumes.planDigest, applied: decision.resumes.appliedAt };
  return decision.changes ? { gate: decision.gate, planDigest: decision.digest, applied: decision.spentAt } : undefined;
}

/**
 * Under `approvals.spendStanding` (#5047): the wave's gate let its plans
 * through, and an approval of their digest that no wave applied under
 * stands. It is spent now, as they apply, so it does not stand for the next
 * plans. Never fails the wave.
 */
async function spendStanding(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision): Promise<void> {
  const { spec, k, wave, cwd, log } = ctx;
  if (!decision.digest) return;
  const port = options.gates ?? gitGateLedgerPort({ cwd });
  if (!port.appendApplied || !port.readApplied) return;
  const label = `wave ${k} (${wave.name})`;
  try {
    const applied = (await port.readApplied(spec.name)).filter((a) => a.gate === decision.gate);
    const { resolutions } = await port.read(spec.name);
    const standing = resolutions
      .filter((r) => r.gate === decision.gate && samePlanDigest(r.planDigest, decision.digest) && !isApprovalSpent(applied, { gate: decision.gate, planDigest: decision.digest, timestamp: r.timestamp }))
      .reduce<(typeof resolutions)[number] | undefined>((n, r) => (!n || new Date(r.timestamp).getTime() >= new Date(n.timestamp).getTime() ? r : n), undefined);
    if (!standing) return;
    const now = options.now ?? new Date().toISOString();
    const pushed = await port.appendApplied({ version: 1, kind: "applied", op: spec.name, gate: decision.gate, planDigest: decision.digest, approvedAt: standing.timestamp, approvedBy: standing.resolvedBy, timestamp: now, wave: { number: k, name: wave.name } });
    if (!pushed.pushed && pushed.pushWarning && !isLifecycleLocalNote(pushed.pushWarning)) log(`${label}: ${pushed.pushWarning}`);
    log(`${label}: its gate let these plans through, and the approval of ${decision.digest} by ${standing.resolvedBy} at ${standing.timestamp} stood; it is now spent, so it does not stand for the next plans`);
  } catch (err) {
    log(`${label}: the approval of these plans that stands was not spent: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** What {@link approveByReview} found. */
type ReviewOutcome = ReviewApproval & { merged?: MergedReview };

/**
 * Under `pr-review` (#3684): the merged pull request's review approves the
 * wave when a writer other than the author approved its head, and the head
 * planned this wave's digest. The approval is then written to the ledger as a
 * resolution that names the review, so the record says how the wave passed.
 */
async function approveByReview(
  options: RunOpWaveOptions,
  at: { op: string; gate: string; k: number; digest: string; cwd: string; now: string; port: GateLedgerPort; spent?: readonly AppliedGateRecord[] },
): Promise<ReviewOutcome> {
  const review = await import("./gate-review");
  const head = options.head ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd: at.cwd, encoding: "utf-8" }).trim();
  let merged: MergedReview | null;
  try {
    merged = await (options.reviews ?? review.reviewSourceFromEnv()).mergedReview(head);
  } catch (err) {
    return { approved: false, review: { reason: `the forge's review could not be read: ${err instanceof Error ? err.message : String(err)}` } };
  }
  if (!merged) return { approved: false, review: { reason: `no merged pull request produced ${head.slice(0, 12)}` } };
  // The head's plans are read only when a writer approved it.
  const plans = merged.approvers.length === 0 ? null : await (options.headPlans ?? ((name, h) => readHeadPlans(name, h, at.cwd)))(options.spec.name, merged.head);
  const { reviewApproval } = await import("../gate-decision");
  const outcome = reviewApproval(merged, plans?.waves.find((w) => w.wave === at.k)?.digest, at.digest);
  if (!outcome.approved) return outcome;
  // #3784: a review a wave already applied this digest under is spent, so it is not recorded again.
  if (at.spent && isApprovalSpent(at.spent, { gate: at.gate, planDigest: at.digest, review: { head: merged.head } })) {
    return {
      approved: false,
      review: { ...outcome.review, reason: `a wave already applied ${at.digest} under the review of #${merged.pr} at ${merged.head.slice(0, 12)}, so the review is spent` },
    };
  }
  const note = `approved by the review of #${merged.pr} at ${merged.head.slice(0, 12)}: ${merged.approvers.join(", ")}`;
  await at.port.appendResolution?.({
    op: at.op,
    gate: at.gate,
    resolvedBy: merged.approvers[0]!,
    timestamp: at.now,
    planDigest: at.digest,
    approver: { kind: "human" },
    // #4020: the commit the wave applies, and the CI run applying it.
    gitSha: head,
    ...(ciRunIdFromEnv() ? { runId: ciRunIdFromEnv()! } : {}),
    note,
    ...(merged.url ? { url: merged.url } : {}),
    review: { pr: merged.pr, head: merged.head, approvers: merged.approvers },
  });
  return { ...outcome, merged };
}

async function readHeadPlans(name: string, head: string, cwd: string): Promise<HeadPlans | null> {
  const { gitLedgerReadPort, requireLifecycleLedger } = await import("../lifecycle/git");
  const { readHeadPlans: read } = await import("../lifecycle/wave-plans");
  await requireLifecycleLedger({ cwd });
  return read(gitLedgerReadPort({ cwd }), name, head);
}

export interface RecordHeadPlansOptions {
  spec: OpWavesSpec;
  cwd?: string;
  exec?: OpWaveExec;
  /** The commit the plans are for. Default: the pull request's head from the CI job's environment, else `git rev-parse HEAD`. */
  head?: string;
  now?: string;
  /** Write the record. Default: append to `chant/lifecycle` and push. */
  write?: (plans: HeadPlans) => Promise<void>;
  /** Store a wave's change set at the head (#4630). Default: `_change-sets/` on `chant/lifecycle`, pushed with the record. */
  storeChangeSet?: (doc: ChangeSetDocument) => Promise<void>;
  /** The capabilities a spec's `step` plans through (#4545). Default: the project's at `cwd`. */
  capabilities?: CapabilityRegistry;
  /** How a cost hold's estimator runs (#4545). */
  holdExec?: GatePolicyExec;
}

/**
 * `chant run wave --spec <file> --record-plans` (#3684): plan every wave at a
 * pull request's head and record each wave's digest on `chant/lifecycle`,
 * `_wave-plans/<name>/<head>.json`. A `pr-review` wave reads it after the
 * merge: the review of that head approves the digests it planned, and only
 * those. A wave whose plans file gives a change set records its digest and
 * stores it (#4630), for the approval status of a `pull-request` wave.
 */
export async function recordOpWaveHeadPlans(options: RecordHeadPlansOptions): Promise<HeadPlans> {
  const { spec } = options;
  assertOpWavesSpec(spec);
  const cwd = options.cwd ?? process.cwd();
  const exec = options.exec ?? spawnExec;
  const review = await import("./gate-review");
  const head = options.head ?? review.pullRequestHeadFromEnv() ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf-8" }).trim();
  const plans: HeadPlans = {
    version: 1,
    name: spec.name,
    head,
    timestamp: options.now ?? new Date().toISOString(),
    waves: [],
  };
  const changeSets: ChangeSetDocument[] = [];
  // A `rest` wave (#3821) goes on through the waves the plan command found.
  const last = spec.waves[spec.waves.length - 1]!;
  for (let k = 1; ; k++) {
    const wave = spec.waves[k - 1] ?? last;
    const steps = new Map<string, OpWaveStepPlan>();
    // #5433: each run's environment from the run hooks, which the cost hold redacts as the wave job's does.
    const runEnv = new Map<string, Record<string, string>>();
    const { members, extras: planExtras, waves: found, changeSet } = await planWaveRuns({ spec, k, wave, cwd, exec, options, steps, runEnv }, wave.runs, wave.discover === true);
    // #4545: a cost hold's member is in the digest the merged wave decides, so the head's digest carries it too.
    const cost = spec.holds?.cost ? costVerdictOf(spec.holds.cost, spec, k, members, steps, cwd, options.holdExec, runEnv).member : undefined;
    const extras = cost ? [...(planExtras ?? []), cost] : planExtras;
    // #4630: the facts a gate policy reads, so the approval status before merge says which waves will wait.
    plans.waves.push({
      wave: k,
      name: wave.name,
      digest: opWaveSetDigest(spec, members, extras),
      changes: !members.every((m) => m.empty === true),
      destructive: members.some((m) => m.destructive === true),
      // plywood#55: each run's resources, which a merged wave under `approvals.preview` compares with its own.
      members: members.map((m) => ({ member: m.member, planDigest: m.planDigest, ...(m.resources ? { resources: m.resources } : {}), ...(m.empty ? { empty: true as const } : {}) })),
      // #4630: a pull-request wave's change set, which the pull request's own approval must cover.
      ...(changeSet ? { changeSet: changeSet.digest } : {}),
    });
    if (changeSet) changeSets.push(changeSet);
    if (k >= spec.waves.length && !(last.rest && found !== undefined && k < found)) break;
  }
  // The change sets go on the ledger first, so the record's push carries them.
  for (const doc of changeSets) await (options.storeChangeSet ?? ((d) => storeHeadChangeSet(d, cwd)))(doc);
  await (options.write ?? ((p) => writeHeadPlans(p, cwd)))(plans);
  return plans;
}

/** The change sets beside {@link HEAD_PLANS_FILE}, one array. */
const HEAD_CHANGE_SETS_FILE = "change-sets.json";

/**
 * `chant run wave --spec <file> --record-plans --output <dir>`: plan every
 * wave at the head as {@link recordOpWaveHeadPlans} does, and write the
 * record and its change sets to files in place of the ledger. The job that
 * runs a pull request's code needs no write token this way.
 */
export async function writeOpWaveHeadPlansFiles(options: Omit<RecordHeadPlansOptions, "write" | "storeChangeSet">, dir: string): Promise<HeadPlans> {
  const changeSets: ChangeSetDocument[] = [];
  return recordOpWaveHeadPlans({
    ...options,
    storeChangeSet: async (doc) => void changeSets.push(doc),
    write: async (plans) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, HEAD_PLANS_FILE), `${JSON.stringify(plans, null, 2)}\n`);
      writeFileSync(join(dir, HEAD_CHANGE_SETS_FILE), `${JSON.stringify(changeSets, sortedJsonReplacer)}\n`);
    },
  });
}

export interface KeepHeadPlansOptions extends Pick<RecordHeadPlansOptions, "cwd" | "write" | "storeChangeSet"> {
  /** The spec's name, as the job's own command gives it. */
  name: string;
  /** The directory `--output` wrote. */
  dir: string;
  /** The pull request's head. Default: the CI job's environment, and there is no other default. */
  head?: string;
}

/**
 * `chant run wave --op <name> --record-plans --from <dir>`: record on
 * `chant/lifecycle` the plans a job without a write token made. The files
 * come from the pull request's code, so they are read as data: the record
 * must be this spec's, at the head the CI event names, and a change set is
 * stored only when the record names its digest and its content hashes to it.
 */
export async function keepOpWaveHeadPlans(options: KeepHeadPlansOptions): Promise<{ plans: HeadPlans; warnings: string[] }> {
  const cwd = options.cwd ?? process.cwd();
  const head = options.head ?? (await import("./gate-review")).pullRequestHeadFromEnv();
  if (!head) throw new Error("--record-plans --from records a pull request's plans: this job's event names no pull request head");
  const read = (file: string): string | null => {
    const path = join(options.dir, file);
    return existsSync(path) ? readFileSync(path, "utf-8") : null;
  };
  const text = read(HEAD_PLANS_FILE);
  if (text === null) throw new Error(`${options.dir} has no ${HEAD_PLANS_FILE}: the job that planned the waves handed on no plans`);
  const { parseHeadPlans } = await import("../lifecycle/wave-plans");
  const plans = parseHeadPlans(text);
  if (!plans) throw new Error(`${join(options.dir, HEAD_PLANS_FILE)} is not a plans record`);
  if (plans.name !== options.name) throw new Error(`the plans are for ${JSON.stringify(plans.name)}, and this job records ${JSON.stringify(options.name)}`);
  if (plans.head !== head) throw new Error(`the plans are for the commit ${JSON.stringify(plans.head.slice(0, 40))}, and the pull request's head is ${head}`);
  const { parseStoredChangeSet } = await import("../lifecycle/change-set-store");
  const handed = new Map<string, ChangeSetDocument>();
  let docs: unknown;
  try {
    docs = JSON.parse(read(HEAD_CHANGE_SETS_FILE) ?? "[]");
  } catch {
    docs = [];
  }
  for (const doc of Array.isArray(docs) ? docs : []) {
    const digest = (doc as { digest?: unknown } | null)?.digest;
    if (typeof digest !== "string") continue;
    const got = parseStoredChangeSet(JSON.stringify(doc), digest);
    if (got.status === "found") handed.set(digest, got.document);
  }
  const warnings: string[] = [];
  for (const wave of plans.waves) {
    if (wave.changeSet === undefined) continue;
    const doc = handed.get(wave.changeSet);
    if (doc) await (options.storeChangeSet ?? ((d) => storeHeadChangeSet(d, cwd)))(doc);
    else warnings.push(`wave ${wave.wave} (${wave.name}) names the change set ${JSON.stringify(wave.changeSet.slice(0, 80))}, which the planning job did not hand on, so its approval status stays pending`);
  }
  await (options.write ?? ((p) => writeHeadPlans(p, cwd)))(plans);
  return { plans, warnings };
}

async function storeHeadChangeSet(doc: ChangeSetDocument, cwd: string): Promise<void> {
  const { requireLifecycleLedger } = await import("../lifecycle/git");
  const { persistChangeSet } = await import("../lifecycle/change-set-store");
  await requireLifecycleLedger({ cwd });
  await persistChangeSet(doc, { cwd });
}

async function writeHeadPlans(plans: HeadPlans, cwd: string): Promise<void> {
  const { pushLifecycleRebasing, requireLifecycleLedger, writeBlobToPath } = await import("../lifecycle/git");
  const { headPlansPath } = await import("./gate-review");
  await requireLifecycleLedger({ cwd });
  const { dir, file } = headPlansPath(plans.name, plans.head);
  await writeBlobToPath(dir, file, JSON.stringify(plans, null, 2) + "\n", `Op waves plans of ${plans.name} at ${plans.head.slice(0, 12)}`, { cwd });
  // The preview, its note and the approval status write the ledger at the same head, so a lost race replays rather than fails the job a pull request's checks wait on.
  const pushed = await pushLifecycleRebasing({ cwd });
  if (!pushed.pushed) throw new Error(`the plans were recorded locally only: ${pushed.pushWarning ?? "chant/lifecycle has no remote to push to"}`);
}

/**
 * Whether a wave no approval rule covers is still judged approver by
 * approver (terragucci issue 1303): `approvals.involved.exclude`, or a
 * review ledger under `pr-review`, at base. Under `pull-request` the
 * approvals judged are the pull request's gate's.
 */
function opWaveOneApprover(approval: GateApprovalSource, rules: Pick<OpWaveBaseRules, "involved" | "reviewLedger">): boolean {
  return rules.involved?.exclude === true || (rules.reviewLedger !== undefined && approval === "pr-review");
}

/**
 * Record the approvals the after-plan hooks settled before the gate
 * (terragucci issue 1303) at the wave's gate, for the digest it decides, on
 * the spec's op. An approval already recorded for the digest by the same
 * approver with the same note is not written again. A gate that asks a
 * decision point records none: only its answer passes the wave.
 */
async function recordAnswerApprovals(options: RunOpWaveOptions, ctx: WaveContext, decision: OpWaveDecision): Promise<void> {
  const { spec, k, wave, cwd, log } = ctx;
  const label = `wave ${k} (${wave.name})`;
  const approvals = ctx.answerApprovals ?? [];
  if (decision.point) {
    log(`${label}: the gate asks a decision point, so the ${approvals.length} approval${approvals.length === 1 ? "" : "s"} the after-plan hooks gave ${approvals.length === 1 ? "is" : "are"} not recorded`);
    return;
  }
  const ledger = options.gates ?? gitGateLedgerPort({ cwd });
  if (!ledger.appendResolution) {
    log(`${label}: the gate ledger takes no approvals, so the ones the after-plan hooks gave are not recorded`);
    return;
  }
  const now = options.now ?? new Date().toISOString();
  const had = (await ledger.read(spec.name)).resolutions.filter((r) => r.gate === decision.gate && samePlanDigest(r.planDigest, decision.digest));
  for (const a of approvals) {
    if (had.some((r) => r.resolvedBy === a.resolvedBy && r.note === a.note)) continue;
    const review = a.review ? { via: "pr-review", pr: a.review.pr, head: a.review.head, reviewers: a.review.reviewers } : {};
    await ledger.appendResolution({
      op: spec.name,
      gate: decision.gate,
      resolvedBy: a.resolvedBy,
      timestamp: now,
      planDigest: decision.digest,
      note: a.note,
      ...(a.url ? { url: a.url } : {}),
      ...(review as object),
    } as Parameters<NonNullable<GateLedgerPort["appendResolution"]>>[0]);
    log(`${label}: ${a.resolvedBy}'s approval recorded for ${decision.digest}: ${a.note}`);
  }
}
