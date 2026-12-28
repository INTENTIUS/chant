/**
 * `chant components pr-apply --before-merge --phase <phase>`: an apply before
 * merge in five jobs, so the jobs that run the pull request's code hold no
 * forge token that writes, and only one of them, after the approval of that
 * commit and plan, holds the identity that applies.
 *
 * | phase | code | forge token | cloud identity |
 * |---|---|---|---|
 * | `check` | target branch | yes | none |
 * | `plan` | pull request | none | plan |
 * | `gate` | target branch | yes | none (the plan's, with `--report-url`) |
 * | `apply` | pull request | none | apply |
 * | `record` | target branch | yes | none (the plan's, with `--report-url`) |
 *
 * `check` asks the forge the requires checks and names the head. `plan` plans
 * that head and hands its plans' change set on as data. `gate` asks the
 * checks again, judges the policy, the locks, the approval and the reviews,
 * leases the rows and hands on its decision. `apply` plans again and applies
 * only the digest the gate decided: another one exits 4, and no decision
 * exits 3. `record` checks that hand-over against the decision, then writes
 * the ledger, the report, the note and the status, lets go of the rows and,
 * with `--merge auto`, merges.
 *
 * With `--phase apply --on <lexicon>` the job runs none of the pull request's
 * code: it stays at the target branch's commit and starts a machine. The
 * machine first checks the decision it is handed with the target branch's
 * chant, against the `chant/lifecycle` branch it fetched itself
 * (`./pr-apply-check.ts`). Then it checks out the head and runs `--phase
 * apply` with the identity its profile gives it. The machine gets no forge
 * token and hands its outcome back as its run's record.
 *
 * Everything the phases do is `./pr.ts`'s own: `decideApply`, `applyDecided`
 * and `recordApplied` are the ones the whole run calls in turn. A phase reads
 * what an earlier one handed on from `.chant/pr-apply/<phase>/`. What comes
 * from a job that ran the pull request's code is data, checked here.
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { verifyChangeSetDigest, type ChangeSetDocument } from "../../change-set";
import { activeProductWords } from "../../ci-product-words";
import { CapabilityRegistry } from "../../components/capability";
import type { DriverComponentResult, DriverStepRecord } from "../../components/driver";
import type { ComponentChangeSignal, FanOutPlan } from "../../components/fan-out";
import { componentInputDigests } from "../../components/fan-out-inputs";
import { readFanOutAttempt } from "../../components/fan-out-record";
import { extractRunDigest, type AppliedDigest } from "../../components/auto-release";
import { extractRunManifest } from "../../components/manifest-persistence";
import { estimatePrSet } from "../../components/pr-cost";
import { PR_APPLY_APPROVED_VAR, PR_APPLY_HEAD_VAR, PR_APPLY_PHASES, prApplyMachineOp, prApplyPhaseDir, pullRequestHeadRef, type PrApplyPhase } from "../../components/pr-pipeline";
import { approvalOf, crossStackReadsOf, decidePrGate, prReport, readOnlyLedger, waveNotCovered, type PrPlanSet } from "../../components/pr-run";
import { loadChantConfig, type ChantConfig } from "../../config";
import type { CostEstimate } from "../../cost-estimate";
import { CHANT_EXIT } from "../../exit-codes";
import { leaseRowsOf as leaseRowsOfLocks, queueRowsOfLocks } from "../../lifecycle/lock-rows";
import { evaluateGate, gitGateLedgerPort, type GateCheck, type GateLedgerPort } from "../../op/gate";
import { HOSTED_RUN_ID_ENV, shellQuote } from "../../op/host/scripts";
import { machineBinArgv, machineBins, type OpWaveHost } from "../../op/op-waves-host";
import { HOSTED_CHECK_ENV, hostedOpWaveCheckFromEnv } from "../../op/op-waves-machine-check";
import type { OpRunRecord } from "../../op/runtime";
import { forgeFromJobEnv } from "../../pr-forge-job";
import type { ForgeKind, PrForge } from "../../pr-forge";
import { PR_APPLY_GATE, prOp, type PrApproval, type PrBeforeMerge, type PrHookOutcome, type PrPolicyReport, type PrRefusal, type PrReport, type PrRound } from "../../pr-loop";
import { gitTop } from "../../workspace/tree";
import { formatInfo, formatWarning } from "../format";
import { openCliRunEvents } from "../run-events";
import { withComponentEndpoint } from "../component-endpoint";
import type { CommandContext } from "../registry";
import { prApplyDecisionProblem, recordPrApplyDecision } from "./pr-apply-check";
import {
  applyDecided,
  applyLog,
  applyRulesAt,
  beforeMergeBranch,
  beforeMergeChecks,
  checkMember,
  decideApply,
  fail,
  graphArgsOf,
  heldLocksOf,
  openUpload,
  placeHooks,
  planAll,
  prAppliedDigests,
  prepare,
  recordApplied,
  reviewFor,
  roundDescription,
  roundLedger,
  settleOf,
  stageSettingsAt,
  stopper,
  storeChangeSetForGate,
  tryResume,
  type ApplyAt,
  type ApplyEnd,
  type Prepared,
  type StageEvents,
} from "./pr";
import { autoReleaseRun } from "./run";

/** The plan job's hand-over: everything the gate and the report read, with no saved plan and no output value in it. */
export interface PrApplyPlanned {
  version: 1;
  base: string;
  head: string;
  plan: FanOutPlan;
  signal: ComponentChangeSignal;
  set: PrPlanSet;
  routedAway?: string;
  costEstimate?: CostEstimate;
  hookOutcomes: PrHookOutcome[];
  hookFailed?: string;
  /** An earlier attempt's progress (`--resume`): `set` is then the approved set, and `fresh` the plan of what is left. */
  resumed?: { completed: string[]; fresh: ChangeSetDocument; locks?: PrPlanSet["locks"] };
}

/** What the gate job lets the apply job do. A machine gets this file and no other. */
export interface PrApplyDecision {
  version: 1;
  pr: number;
  op: string;
  gate: string;
  env: string;
  /** The target branch's commit the change is measured from, and the pull request's head. */
  target: string;
  base: string;
  head: string;
  /** The change-set digest that may apply, under `approval`. */
  digest: string;
  approval: PrApproval;
  /** The approvals that stand for later rounds, which the gate job read and judged. */
  rounds: Array<{ gate: string; digest: string; approval: PrApproval }>;
  /** The rows the gate job leased, which no round may go beyond. */
  rows: string[];
  /** The gate's answer for an earlier attempt's digest, with `--resume`. */
  check?: GateCheck;
}

/** What the gate job keeps for the record job. */
interface PrApplyDecided {
  version: 1;
  planned: PrApplyPlanned;
  via: "merges" | "gate";
  beforeMerge: PrBeforeMerge;
  run: string;
  policyReport?: PrPolicyReport;
  riskRecord?: Prepared["riskRecord"];
  costEstimate?: CostEstimate;
  hookOutcomes: PrHookOutcome[];
}

/** How the apply job, or the machine it started, ended. */
export interface PrApplyOutcome {
  version: 1;
  digest: string;
  head: string;
  /** Set when nothing was applied, and why. */
  stopped?: { status: "refused" | "plan-failed" | "failed"; refusal?: PrRefusal; message: string; exit: number };
  end?: ApplyEnd;
  /** What each component that published nothing applied. */
  applied?: Record<string, AppliedDigest>;
  hookOutcomes?: PrHookOutcome[];
  hookFailed?: string;
  /** The run's event lines, for the record job's `--report-url`. */
  events?: string[];
}

/** Resolves the runtime `--on` names. A test gives one in memory. */
export interface PrApplyPhaseSeams {
  host?: (on: string, profile: string | undefined, signal: AbortSignal) => Promise<OpWaveHost>;
}

const PLANNED = "planned.json";
const DECISION = "decision.json";
const DECIDED = "decided.json";
const OUTCOME = "outcome.json";
const VARS = "vars.env";

/** The most characters of event lines an apply hands on. */
const EVENTS_LIMIT = 256 * 1024;

function hand(phase: PrApplyPhase, file: string, body: unknown): void {
  const path = resolve(prApplyPhaseDir(phase), file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof body === "string" ? body : `${JSON.stringify(body)}\n`);
}

/** A handed file, or undefined when it is missing or is no version 1 object. */
function handed<T extends { version: 1 }>(phase: PrApplyPhase, file: string): T | undefined {
  const path = resolve(prApplyPhaseDir(phase), file);
  if (!existsSync(path)) return undefined;
  try {
    const read = JSON.parse(readFileSync(path, "utf-8")) as T | null;
    return read && typeof read === "object" && read.version === 1 ? read : undefined;
  } catch {
    return undefined;
  }
}

/** Run one job of a split apply before merge. */
export async function runPrApplyPhase(ctx: CommandContext, stage: StageEvents, seams: PrApplyPhaseSeams = {}): Promise<number> {
  const { args } = ctx;
  const phase = args.phase as PrApplyPhase;
  if (!(PR_APPLY_PHASES as readonly string[]).includes(phase)) return fail(`--phase takes ${PR_APPLY_PHASES.join(", ")}, not ${args.phase}`);
  if (args.pr === undefined) return fail("--before-merge applies an open pull request, so it needs --pr <n>");
  if (!args.base) return fail("pr-apply needs the commit the change is measured from: --base <ref>", "Before merge, the target branch's commit.");
  if (args.green || args.waveGate) return fail("--phase is one job of an apply before merge, which takes no --green and no --wave-gate");
  if (args.on !== undefined && phase !== "apply") return fail(`--on starts the apply job on a runtime; the ${phase} job runs here`);
  const check = hostedOpWaveCheckFromEnv();
  if (check) {
    delete process.env[HOSTED_CHECK_ENV];
    if (phase !== "apply" || args.on !== undefined) return fail(`a machine checks the decision of an apply job, and this is ${args.on !== undefined ? "the job that starts one" : `the ${phase} job`}`);
    return checkOnMachine(ctx, check);
  }
  switch (phase) {
    case "check":
      return checkPhase(ctx);
    case "plan":
      return withComponentEndpoint(ctx, () => planPhase(ctx));
    case "gate":
      return gatePhase(ctx, stage);
    case "apply":
      return args.on !== undefined ? applyOnRuntime(ctx, args.on, seams) : withComponentEndpoint(ctx, () => applyPhase(ctx, stage));
    case "record":
      return recordPhase(ctx, stage);
  }
}

/** Ask the requires checks at `--head`, and name that commit for the jobs after. */
async function checkPhase(ctx: CommandContext): Promise<number> {
  const checked = await beforeMergeChecks(ctx);
  if (typeof checked === "number") return checked;
  const { resolveCommit } = await import("../../components/changed-files");
  const head = await resolveCommit(resolve("."), ctx.args.head ?? "HEAD");
  hand("check", VARS, `${PR_APPLY_HEAD_VAR}=${head}\n`);
  console.error(formatInfo(`pull request ${ctx.args.pr} is ready at ${head.slice(0, 12)}`));
  return CHANT_EXIT.done;
}

/** Prepare the head this job checked out, with no forge and nothing written to the ledger. */
async function prepareChange(ctx: CommandContext): Promise<Prepared | number> {
  const { forge: _forge, reportUrl: _url, ...args } = ctx.args;
  const p = await prepare({ ...ctx, args: args as CommandContext["args"] }, "apply");
  if (typeof p === "number") return p;
  p.readOnly = true;
  return p;
}

/** The earlier attempt the `--resume` record names, read as a finished one is. */
async function resumeOf(ctx: CommandContext, p: Prepared, op: string, decide?: (digest: string) => Promise<GateCheck>) {
  const file = ctx.args.resume;
  if (!file) return { inputsNow: {} };
  const inputsNow = componentInputDigests(p.components, { projectRoot: resolve("."), env: p.env });
  let attempt: ReturnType<typeof readFanOutAttempt>;
  try {
    attempt = readFanOutAttempt(resolve(file));
  } catch (err) {
    console.error(formatWarning({ message: `--resume: could not read "${file}", so every member is planned: ${err instanceof Error ? err.message : String(err)}` }));
    return { inputsNow };
  }
  const resumed = attempt && p.plan.order.length > 0 ? await tryResume(p, attempt, file, op, inputsNow, decide) : undefined;
  return { inputsNow, ...(resumed ? { resumed } : {}) };
}

/** A set as data: no saved plan, no output value and no group's run. */
function setAsData(set: PrPlanSet): PrPlanSet {
  const { plans, outputs: _outputs, groups, ...rest } = set;
  const stubs: PrPlanSet["plans"] = {};
  for (const { member, stack, lastUpdate } of crossStackReadsOf(plans)) {
    const component = set.members.find((m) => m.member === member)?.component ?? member;
    const stub = ((stubs[component] ??= {})[member] ??= { stackReferences: { outside: [], ...(lastUpdate ? { lastUpdate } : {}) } }) as { stackReferences: { outside: Array<{ name: string }> } };
    stub.stackReferences.outside.push({ name: stack });
  }
  return { ...rest, plans: stubs, outputs: {}, ...(groups ? { groups: groups.map(({ run: _run, ...g }) => g) } : {}) };
}

/** Plan the head and hand its change set on. A member that failed to plan is the gate job's to report, so it exits 0. */
async function planPhase(ctx: CommandContext): Promise<number> {
  const p = await prepareChange(ctx);
  if (typeof p === "number") return p;
  const op = prOp(ctx.args.pr!, p.member);
  placeHooks(ctx, p, "apply", op);
  const { resumed } = await resumeOf(ctx, p, op);
  const set = resumed?.set ?? (await planAll(p));
  const costEstimate = set.failed ? undefined : estimatePrSet(p.cost, set, resolve("."));
  const planned: PrApplyPlanned = {
    version: 1,
    base: p.base,
    head: p.head,
    plan: p.plan,
    signal: p.signal,
    set: setAsData(set),
    ...(p.routedAway ? { routedAway: p.routedAway } : {}),
    ...(costEstimate ? { costEstimate } : {}),
    hookOutcomes: p.hookOutcomes,
    ...(p.hookFailed ? { hookFailed: p.hookFailed } : {}),
    ...(resumed ? { resumed: { completed: resumed.completed, fresh: resumed.fresh.doc, ...(resumed.fresh.locks ? { locks: resumed.fresh.locks } : {}) } } : {}),
  };
  hand("plan", PLANNED, planned);
  console.error(formatInfo(`planned ${p.plan.order.join(", ") || "nothing"} at ${p.head.slice(0, 12)}: ${set.doc.digest}`));
  return CHANT_EXIT.done;
}

/** Why the plan job's hand-over is not a plan of this pull request's head, or undefined. */
function plannedProblem(planned: PrApplyPlanned, at: { base: string; head: string }): string | undefined {
  if (planned.head !== at.head) return `it plans ${String(planned.head).slice(0, 12)}, and the pull request is at ${at.head.slice(0, 12)}`;
  if (planned.base !== at.base) return `it measures the change from ${String(planned.base).slice(0, 12)}, not ${at.base.slice(0, 12)}`;
  const { set, plan, signal } = planned;
  if (!set || !Array.isArray(set.members) || !Array.isArray(set.doc?.members) || !Array.isArray(plan?.order) || !Array.isArray(plan.waves) || !Array.isArray(signal?.changed)) return "it is not a plan";
  if (!verifyChangeSetDigest(set.doc)) return `its change set is not the one its digest ${set.doc.digest} names`;
  const digests = new Map(set.doc.members.map((m) => [m.member, m.planDigest]));
  const odd = set.members.find((m) => !digests.has(m.member) || digests.get(m.member) !== m.planDigest || !plan.order.includes(m.component));
  if (odd) return `its member ${odd.member} is not in its change set as planned`;
  if (planned.resumed && (!Array.isArray(planned.resumed.completed) || !verifyChangeSetDigest(planned.resumed.fresh))) return "its earlier attempt is not one";
  return undefined;
}

/** What a job at the target branch's commit knows of the pull request, from what the plan job handed on. */
async function preparedAtTarget(ctx: CommandContext, planned: Pick<PrApplyPlanned, "plan" | "signal" | "costEstimate" | "routedAway">, at: { base: string; head: string; target: string; forge?: PrForge }): Promise<Prepared | number> {
  const { args } = ctx;
  const cwd = resolve(".");
  let member: string | undefined;
  if (args.members?.length) {
    const checked = await checkMember(cwd, args.members);
    if (typeof checked !== "string") return fail(checked.error, checked.hint);
    member = checked;
  }
  const settings = stageSettingsAt(cwd, at.base);
  if (typeof settings === "number") return settings;
  const { config } = await loadChantConfig(cwd).catch(() => ({ config: {} as ChantConfig }));
  return {
    config,
    env: args.env ?? "local",
    ...(member ? { member } : {}),
    base: at.base,
    head: at.head,
    gate: args.gate ?? PR_APPLY_GATE,
    ...(at.forge ? { forge: at.forge } : {}),
    components: [],
    plan: planned.plan,
    signal: planned.signal,
    registry: new CapabilityRegistry(),
    seededOutputs: {},
    ...settings,
    hookOutcomes: [],
    ...(planned.routedAway ? { routedAway: planned.routedAway } : {}),
    graphArgs: graphArgsOf(args),
    atBase: { commit: at.target, ...(planned.costEstimate ? { costEstimate: planned.costEstimate } : {}) },
  };
}

/** The commits a job at the target branch's commit measures from: the head it was told, and the merge base. */
async function commitsOf(ctx: CommandContext): Promise<{ target: string; base: string; head: string; forge: PrForge } | number> {
  const { args } = ctx;
  if (!args.head) return fail(`--phase ${args.phase} runs at the target branch's commit, so it needs the pull request's: --head <sha>`);
  if (!args.forge) return fail(`--phase ${args.phase} reads and writes the pull request, so it needs --forge github|gitlab|forgejo`);
  const { resolveCommit, resolveMergeBase } = await import("../../components/changed-files");
  const cwd = resolve(".");
  try {
    const target = await resolveCommit(cwd, args.base!);
    const head = await resolveCommit(cwd, args.head);
    return { target, head, base: await resolveMergeBase(cwd, target, head), forge: forgeFromJobEnv(args.forge as ForgeKind) };
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err));
  }
}

const EMPTY_PLAN: Pick<PrApplyPlanned, "plan" | "signal"> = {
  plan: { order: [], waves: [], skipped: [], seeds: [], indeterminate: [], digest: "" },
  signal: { changed: [], indeterminate: [], unclaimed: [] } as unknown as ComponentChangeSignal,
};

async function emptySet(): Promise<PrPlanSet> {
  const { composeChangeSet } = await import("../../change-set");
  return { doc: composeChangeSet([]), members: [], plans: {}, outputs: {}, failed: false };
}

/** The gate: every check of the whole run between its plan and its apply, at the target branch's commit. */
async function gatePhase(given: CommandContext, stage: StageEvents): Promise<number> {
  const rules = await applyRulesAt(given);
  if (typeof rules === "number") return rules;
  const { ctx, locks } = rules;
  const pr = ctx.args.pr!;
  const at = await commitsOf(ctx);
  if (typeof at === "number") return at;
  // Asked again here: the plan took time, and this is the job whose answer lets the apply run.
  const beforeMerge = await beforeMergeChecks(ctx);
  if (typeof beforeMerge === "number") return beforeMerge;
  const planned = handed<PrApplyPlanned>("plan", PLANNED);
  const problem = planned ? plannedProblem(planned, at) : "the plan job left none";
  const usable = planned && !problem ? planned : undefined;
  const p = await preparedAtTarget(ctx, usable ?? EMPTY_PLAN, at);
  if (typeof p === "number") return p;
  p.beforeMerge = beforeMerge;
  const op = prOp(pr, p.member);
  placeHooks(ctx, p, "apply", op);
  const set = usable?.set ?? (await emptySet());
  const base = { stage: "apply" as const, pr, env: p.env, ...(p.member ? { member: p.member } : {}), base: p.base, head: p.head, op, gate: p.gate, plan: p.plan, signal: p.signal, set };
  const stop = stopper(ctx, p, undefined, openUpload(stage, "apply", pr, p));
  const pending: PrApproval = { status: "pending" };
  if (!usable) return stop(prReport({ ...base, approval: pending, status: "plan-failed", message: `The plan of ${p.head.slice(0, 12)} cannot be used: ${problem}. Nothing was applied.` }), CHANT_EXIT.failed);
  if (Array.isArray(usable.hookOutcomes)) p.hookOutcomes.push(...usable.hookOutcomes);
  if (usable.hookFailed) p.hookFailed = String(usable.hookFailed);

  if (p.plan.order.length === 0) return stop(prReport({ ...base, approval: pending, status: "nothing" }), CHANT_EXIT.done);
  if (locks) {
    const held = await heldLocksOf(p, pr);
    if (typeof held === "number") return held;
    if (held) return stop(prReport({ ...base, approval: pending, status: "refused", refusal: "locked", message: held }), CHANT_EXIT.held);
  }
  if (set.failed) {
    const message = set.policyDenied ? "The policy denied a member's plan, so nothing was applied." : "A member failed to plan, so there is no plan to compare with the approved one. Nothing was applied.";
    return stop(prReport({ ...base, approval: pending, status: "plan-failed", message }), set.policyDenied ? CHANT_EXIT.denied : CHANT_EXIT.failed);
  }

  let check: GateCheck | undefined;
  if (usable.resumed) {
    check = await decidePrGate(readOnlyLedger(gitGateLedgerPort()), { op, gate: p.gate, digest: set.doc.digest });
    const uncovered = waveNotCovered(set.doc, usable.resumed.fresh, set.members);
    if (!check.satisfied || uncovered.length > 0) {
      const why = check.satisfied ? uncovered.join("; ") : `no approval stands for ${set.doc.digest} any more`;
      return stop(prReport({ ...base, approval: approvalOf(check), status: "refused", refusal: "not-approved", message: `What an earlier attempt left is not what was approved: ${why}. Nothing was applied.` }), CHANT_EXIT.waiting);
    }
  }
  const resumed = usable.resumed && check ? { plan: p.plan, approval: approvalOf(check), completed: usable.resumed.completed, outputs: {} } : undefined;
  const applyAt: ApplyAt = { ctx, p, pr, op, beforeMerge, locks, set, base, stop, ...(resumed ? { resumed } : {}) };
  const decided = await decideApply(applyAt, { noBeat: true, ...(usable.resumed?.locks ? { leaseLocks: usable.resumed.locks } : {}) });
  if (typeof decided === "number") return decided;

  let rounds: PrApplyDecision["rounds"];
  try {
    rounds = await standingRounds(ctx, p, pr, op);
  } catch (err) {
    await decided.lease.release();
    return fail(`could not read the approvals of later rounds, so nothing was applied: ${err instanceof Error ? err.message : String(err)}`);
  }
  const { lockRowHolder } = await import("../../lifecycle/resource-lock");
  const decision: PrApplyDecision = {
    version: 1,
    pr,
    op,
    gate: p.gate,
    env: p.env,
    target: at.target,
    base: p.base,
    head: p.head,
    digest: set.doc.digest,
    approval: decided.approval,
    rounds,
    rows: decided.lease.keys,
    ...(check ? { check } : {}),
  };
  const kept: PrApplyDecided = {
    version: 1,
    planned: usable,
    via: decided.via,
    beforeMerge,
    run: lockRowHolder(process.env).run,
    ...(p.policyReport ? { policyReport: p.policyReport } : {}),
    ...(p.riskRecord ? { riskRecord: p.riskRecord } : {}),
    ...(p.costEstimate ? { costEstimate: p.costEstimate } : {}),
    hookOutcomes: p.hookOutcomes,
  };
  // A machine takes this decision only when it finds it recorded here, by a job that holds the ledger's token.
  try {
    const { pushWarning } = await recordPrApplyDecision(decision);
    if (pushWarning) console.error(formatWarning({ message: `${pushWarning}. An apply on a runtime finds no record of this decision and applies nothing.` }));
  } catch (err) {
    await decided.lease.release();
    return fail(`the decision could not be recorded on chant/lifecycle, so nothing was applied: ${err instanceof Error ? err.message : String(err)}`);
  }
  hand("gate", DECISION, decision);
  hand("gate", DECIDED, kept);
  hand("gate", VARS, `${PR_APPLY_APPROVED_VAR}=true\n`);
  console.error(formatInfo(`${set.doc.digest} at ${p.head.slice(0, 12)} may apply, approved by ${(decided.approval.approvedBy ?? []).join(", ")}`));
  return CHANT_EXIT.done;
}

/** The approvals that stand for the gates of later rounds: an earlier attempt asked for them, and each is judged as the first gate's is. */
async function standingRounds(ctx: CommandContext, p: Prepared, pr: number, op: string): Promise<PrApplyDecision["rounds"]> {
  const { resolutions } = await gitGateLedgerPort().read(op);
  const asked = new Map(resolutions.flatMap((r) => (r.planDigest && r.gate.startsWith(`${p.gate}-round-`) ? [[`${r.gate} ${r.planDigest}`, { gate: r.gate, digest: r.planDigest }] as const] : [])));
  const reviewOf = reviewFor(ctx.args, p, pr, undefined);
  const out: PrApplyDecision["rounds"] = [];
  for (const { gate, digest } of asked.values()) {
    const check = await decidePrGate(readOnlyLedger(roundLedger(p, gate)), { op, gate, digest });
    if (!check.satisfied) continue;
    const approval = approvalOf(check);
    const refused = await reviewOf(approval.approvedBy ?? [], `${gate}'s plan`);
    if (refused) console.error(formatInfo("error" in refused ? refused.error : refused.message));
    else out.push({ gate, digest, approval });
  }
  return out;
}

/** The gate's decision, when it is one for this pull request and environment. */
function decisionFor(ctx: CommandContext): PrApplyDecision | undefined {
  const d = handed<PrApplyDecision>("gate", DECISION);
  if (!d || d.pr !== ctx.args.pr || d.env !== (ctx.args.env ?? "local") || d.gate !== (ctx.args.gate ?? PR_APPLY_GATE) || d.approval?.status !== "approved" || !d.digest) return undefined;
  return d;
}

const notDecided = (ctx: CommandContext): number => {
  console.error(formatWarning({ message: `the gate decided nothing for pull request ${ctx.args.pr} on ${ctx.args.env ?? "local"}, so nothing is applied` }));
  return CHANT_EXIT.waiting;
};

/**
 * On a machine, in the target branch's checkout, before it has an identity or
 * any of the pull request's code: check the decision it was handed. A refusal
 * is printed as the run's record, with exit 3 or 4, for the job waiting for it.
 */
async function checkOnMachine(ctx: CommandContext, at: { runId: string; commit: string }): Promise<number> {
  const { args } = ctx;
  const started = new Date().toISOString();
  const d = decisionFor(ctx);
  if (!d || !Array.isArray(d.rounds)) return notDecided(ctx);
  const cwd = resolve(".");
  const refused = await prApplyDecisionProblem(d, { commit: at.commit, op: prOp(args.pr!, args.members?.[0]), cwd, ledgerFor: (gate) => roundLedger({ gate: d.gate }, gate) });
  if (!refused) {
    console.error(formatInfo(`the decision for ${d.digest} at ${d.head.slice(0, 12)} is the one the gate job recorded, approved by ${(d.approval.approvedBy ?? []).join(", ")}`));
    return CHANT_EXIT.done;
  }
  const { exitCode: exit, reason } = refused;
  const message = `This machine applies nothing: ${reason}.`;
  console.error(formatWarning({ message }));
  const outcome: PrApplyOutcome = { version: 1, digest: d.digest, head: d.head, stopped: { status: "refused", message, exit, refusal: exit === CHANT_EXIT.moved ? "plan-changed" : "not-approved" } };
  process.stdout.write(`${JSON.stringify(hostedRecord(d, at.runId, started, outcome, exit))}\n`);
  return exit;
}

/** Under `--require-runner-start`, or the isolated-runners group at base, the statement that this runner was started for this job. */
async function runnerStartProblem(ctx: CommandContext, d: PrApplyDecision): Promise<string | undefined> {
  const cwd = resolve(".");
  const { securityGroupsAt } = await import("../../workspace/security");
  if (!ctx.args.requireRunnerStart && !securityGroupsAt(cwd, d.base).has("isolated-runners")) return undefined;
  const { requireRunnerStart } = await import("../../workspace/ci-runner-start");
  const top = gitTop(cwd);
  if (!top) return "--require-runner-start reads .chant/trust.json from a git checkout, and this is none";
  try {
    console.error(formatInfo(requireRunnerStart({ top, base: d.target, commit: d.head, env: process.env }).reason));
    return undefined;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/** Plan the approved head again and apply it when its digest is the decided one. */
async function applyPhase(ctx: CommandContext, stage: StageEvents): Promise<number> {
  // Taken out of the environment first: a command of the apply that runs chant again starts a run of its own.
  const hosted = process.env[HOSTED_RUN_ID_ENV];
  delete process.env[HOSTED_RUN_ID_ENV];
  const started = new Date().toISOString();
  const d = decisionFor(ctx);
  if (!d) return notDecided(ctx);
  const end = (outcome: Omit<PrApplyOutcome, "version" | "digest" | "head">, exit: number): number => {
    const whole: PrApplyOutcome = { version: 1, digest: d.digest, head: d.head, ...outcome };
    hand("apply", OUTCOME, whole);
    if (hosted) process.stdout.write(`${JSON.stringify(hostedRecord(d, hosted, started, whole, exit))}\n`);
    return exit;
  };
  const stopped = (status: "refused" | "plan-failed" | "failed", message: string, exit: number, refusal?: PrRefusal, more: Partial<PrApplyOutcome> = {}): number => {
    console.error(formatWarning({ message }));
    return end({ ...more, stopped: { status, message, exit, ...(refusal ? { refusal } : {}) } }, exit);
  };
  const runner = hosted ? undefined : await runnerStartProblem(ctx, d);
  if (runner) return stopped("failed", `${runner}. Nothing was applied.`, CHANT_EXIT.failed);

  const p = await prepareChange(ctx);
  if (typeof p === "number") return stopped("plan-failed", "The approved commit could not be planned again, so nothing was applied. The apply job's log says why.", CHANT_EXIT.failed);
  if (p.head !== d.head || p.base !== d.base) return stopped("refused", `This checkout is ${p.head.slice(0, 12)}, and the gate decided ${d.head.slice(0, 12)}. Nothing was applied.`, CHANT_EXIT.moved, "plan-changed");
  placeHooks(ctx, p, "apply", d.op);
  const { resumed, inputsNow } = await resumeOf(ctx, p, d.op, (digest) =>
    Promise.resolve(d.check?.satisfied && digest === d.digest ? d.check : ({ satisfied: false } as GateCheck)),
  );
  const lines: string[] = [];
  let kept = 0;
  const events = await openCliRunEvents(ctx.args, { kind: "component", name: `pr-apply ${d.op}`, runId: autoReleaseRun(`${d.op}-${Date.now()}`).runId, cwd: resolve(".") }, (line) => {
    kept += line.length;
    if (kept <= EVENTS_LIMIT) lines.push(line);
  });
  stage.stream = events;
  events?.emit({ type: "run-start", waves: p.plan.waves });
  const set = resumed?.set ?? (await planAll(p, events?.emit));
  const facts = (): Partial<PrApplyOutcome> => ({
    hookOutcomes: p.hookOutcomes,
    ...(p.hookFailed ? { hookFailed: p.hookFailed } : {}),
    ...(events && kept <= EVENTS_LIMIT ? { events: lines } : {}),
  });
  if (set.failed) {
    events?.settle("failed", "a member failed to plan");
    return stopped("plan-failed", "A member of the approved commit failed to plan again, so nothing was applied.", set.policyDenied ? CHANT_EXIT.denied : CHANT_EXIT.failed, undefined, facts());
  }
  if (set.doc.digest !== d.digest) {
    events?.settle("gated");
    return stopped("refused", `The plan moved since the gate decided it: ${d.digest} was approved, and the plan is now ${set.doc.digest}. Nothing was applied. Run the apply again to decide the new plan.`, CHANT_EXIT.moved, "plan-changed", facts());
  }

  const rows = new Set(d.rows);
  const out = await applyDecided({ p, op: d.op, set, ...(resumed ? { resumed } : {}), ...(events ? { events } : {}) }, d.approval, {
    log: applyLog(),
    inputsNow,
    ...(ctx.args.resume ? { resumePath: resolve(ctx.args.resume) } : {}),
    // A round's plan is known only here, and the ledger is written only by the record job: an approval the gate job
    // read counts, and any other round waits.
    decideRound: async ({ round, gate, set: next }) => {
      console.error(formatInfo(`round ${round}: ${next.members.map((m) => m.component).join(", ")} planned again after an upstream applied, ${next.doc.digest}`));
      const stands = d.rounds.find((r) => r.gate === gate && r.digest === next.doc.digest);
      return stands ? { satisfied: true, approval: stands.approval } : { satisfied: false, approval: { status: "pending" } };
    },
    leaseRound: async ({ round, set: next }) => {
      const more = [...leaseRowsOfLocks(next.locks), ...queueRowsOfLocks(next.locks)].map((r) => r.key).filter((key) => !rows.has(key));
      return more.length > 0
        ? { held: `round ${round} changes ${more.join(", ")}, which the gate job did not lease, so it did not apply; run the apply again, which leases ${more.length === 1 ? "it" : "them"} first` }
        : { release: () => Promise.resolve(true) };
    },
  });
  events?.settle(out.gated ? "gated" : settleOf(out.status), out.status === "failed" ? out.message : undefined);
  const digestOf = prAppliedDigests(p, out.members ?? []);
  const applied = Object.fromEntries(out.results.flatMap((r) => {
    if (!r.ok || extractRunDigest(r.records) !== undefined) return [];
    const digest = digestOf(r.component);
    return digest ? [[r.component, digest]] : [];
  }));
  return end({ end: { ...out, results: out.results.map(resultAsData) }, applied, ...facts() }, out.exit);
}

/** A component's result with only what its records are made from: a step's output may hold a secret. */
function resultAsData(r: DriverComponentResult): DriverComponentResult {
  const digest = extractRunDigest(r.records);
  const manifest = extractRunManifest(r.records);
  const slim = ({ component, phase, kind, status, durationMs, approval, gateSkipped }: DriverStepRecord): DriverStepRecord => ({ component, phase, kind, status, durationMs, ...(approval ? { approval } : {}), ...(gateSkipped ? { gateSkipped } : {}) });
  const records = r.records.filter((s) => s.approval || s.gateSkipped).map(slim);
  const made = (kind: string, output: unknown): DriverStepRecord => ({ component: r.component, phase: "apply", kind, status: "ok", durationMs: 0, output });
  if (digest !== undefined) records.push(made("published", { uri: r.component, digest }));
  if (manifest !== undefined) records.push(made("manifest", { manifest }));
  return { component: r.component, ok: r.ok, status: r.status, records, ...(r.gate ? { gate: r.gate } : {}) };
}

/** The record a machine prints: the outcome, under the run the forge job started. */
function hostedRecord(d: PrApplyDecision, id: string, started: string, outcome: PrApplyOutcome, exit: number): OpRunRecord {
  const op = prApplyMachineOp(d.env);
  return { version: 1, id, op, env: d.env, started, ended: new Date().toISOString(), status: exit === CHANT_EXIT.done ? "ok" : exit === CHANT_EXIT.waiting ? "gated" : "fail", labels: { Env: d.env }, outcomes: { prApply: outcome }, phases: [], gitSha: d.head };
}

/** Start the apply on a machine, wait for it and hand its outcome on. This job runs at the target branch's commit. */
async function applyOnRuntime(ctx: CommandContext, on: string, seams: PrApplyPhaseSeams): Promise<number> {
  const { args } = ctx;
  const d = decisionFor(ctx);
  if (!d) return notDecided(ctx);
  const end = (outcome: PrApplyOutcome, exit: number): number => {
    hand("apply", OUTCOME, outcome);
    return exit;
  };
  const failed = (message: string): number => {
    console.error(formatWarning({ message }));
    return end({ version: 1, digest: d.digest, head: d.head, stopped: { status: "failed", message, exit: CHANT_EXIT.failed } }, CHANT_EXIT.failed);
  };
  const top = gitTop(resolve("."));
  if (top === undefined || realpathSync(top) !== realpathSync(resolve("."))) return failed("A machine runs the project at the root of its clone, and this one is in a directory of its repository, so its apply before merge runs in the forge's job: drop --on. Nothing was applied.");
  const runner = await runnerStartProblem(ctx, d);
  if (runner) return failed(`${runner}. Nothing was applied.`);

  const stop = new AbortController();
  const onStop = () => stop.abort();
  process.on("SIGINT", onStop);
  process.on("SIGTERM", onStop);
  try {
    const host = seams.host
      ? await seams.host(on, args.profile, stop.signal)
      : await (await import("./wave-host")).opWaveHostOn({ on, ...(args.profile !== undefined ? { profile: args.profile } : {}), plugins: ctx.plugins, signal: stop.signal });
    const env = Object.entries(host.env ?? {}).map(([name, value]) => `${name}=${value}`);
    const bin = host.bin ?? activeProductWords().bin;
    const target = beforeMergeBranch(args.branch);
    const line = [
      ...(env.length > 0 ? ["env", ...env] : []),
      ...machineBinArgv(bin),
      "components", "pr-apply", "--before-merge", "--phase", "apply", "--base", d.target, "--pr", String(d.pr), "--env", d.env, "--gate", d.gate,
      ...(args.members ?? []).flatMap((m) => ["--member", m]),
      ...graphArgsOf(args),
    ].map(shellQuote).join(" ");
    const op = prApplyMachineOp(d.env);
    let record: OpRunRecord | undefined;
    const run = await host.provider.start(
      { name: op, overview: `Apply before merge on ${d.env}`, phases: [] },
      {
        ...(host.profile !== undefined ? { profile: host.profile } : {}),
        signal: stop.signal,
        command: {
          unit: "apply",
          line,
          files: { ...host.files, [join(prApplyPhaseDir("gate"), DECISION)]: `${JSON.stringify(d)}\n` },
          change: { commit: d.head, ...(args.forge ? { ref: pullRequestHeadRef(args.forge as ForgeKind, d.pr) } : {}) },
          check: { ...(target !== undefined ? { target } : {}), bins: machineBins(bin) },
          record: (r) => void (record = r),
        },
      },
    );
    console.error(formatInfo(`${d.digest} applies on the ${on} runtime, run ${run.runId}`));
    const status = await run.result();
    if (!record && status.failure?.exitCode === CHANT_EXIT.moved) {
      // The entrypoint found the decided head gone from the pull request's ref, before it had any code to run.
      const message = `Pull request ${d.pr} no longer has ${d.head.slice(0, 12)}, the commit that was approved. Nothing was applied. Run the apply again to decide the new head.`;
      console.error(formatWarning({ message }));
      return end({ version: 1, digest: d.digest, head: d.head, stopped: { status: "refused", refusal: "plan-changed", message, exit: CHANT_EXIT.moved } }, CHANT_EXIT.moved);
    }
    if (!record) {
      const why = status.failure ? `${status.failure.code}: ${status.failure.reason}` : `the run is ${status.state}`;
      return failed(`Run ${run.runId} on the ${on} runtime left no record of the apply (${why}). It may have applied part of the plan; run the apply again to plan what is left.`);
    }
    const outcome = record.outcomes?.prApply as PrApplyOutcome | undefined;
    if (record.id !== run.runId || record.op !== op || record.gitSha !== d.head || !outcome) return failed(`The record of run ${run.runId} on the ${on} runtime is refused: it is not this apply's. It may have applied part of the plan; run the apply again to plan what is left.`);
    const exit = outcome.stopped?.exit ?? outcome.end?.exit;
    return end(outcome, Number.isInteger(exit) && exit! >= 0 && exit! < 256 ? exit! : CHANT_EXIT.failed);
  } catch (err) {
    return failed(`The ${on} runtime did not run the apply: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
  }
}

/** Why the apply job's hand-over is not one of the decided apply, or undefined. It was written where the pull request's code ran. */
function outcomeProblem(o: PrApplyOutcome, d: PrApplyDecision, planned: PrApplyPlanned): string | undefined {
  if (o.digest !== d.digest || o.head !== d.head) return "it is for another plan or commit";
  if (o.stopped) return typeof o.stopped.message === "string" && ["refused", "plan-failed", "failed"].includes(o.stopped.status) && o.stopped.exit > 0 ? undefined : "it does not say how the apply stopped";
  const { end } = o;
  if (!end || !Array.isArray(end.results) || !Number.isInteger(end.exit) || !["applied", "failed", "waiting"].includes(end.status)) return "it does not say how the apply ended";
  if ((end.exit === 0) !== (end.status === "applied")) return `it says ${end.status} and exits ${end.exit}`;
  const order = new Set(planned.plan.order);
  const members = new Set(planned.set.members.map((m) => m.member));
  const other = end.results.find((r) => !order.has(r.component) || !Array.isArray(r.records))?.component ?? end.members?.find((m) => !members.has(m.member))?.member;
  if (other !== undefined) return `it names ${other}, which the approved plan does not`;
  const round = end.rounds?.find((r) => !r.gate.startsWith(`${d.gate}-round-`) || r.changeSet.digest !== r.digest || !verifyChangeSetDigest(r.changeSet));
  return round ? `round ${round.round}'s change set is not the one its digest names` : undefined;
}

/** The results with each gate approval that the ledger does not hold taken off. */
async function approvalsInLedger(results: readonly DriverComponentResult[], port: Pick<GateLedgerPort, "read">): Promise<DriverComponentResult[]> {
  const read = new Map<string, Promise<Awaited<ReturnType<GateLedgerPort["read"]>>>>();
  const stands = async (component: string, a: NonNullable<DriverStepRecord["approval"]>): Promise<boolean> => {
    const op = a.op ?? component;
    if (!read.has(op)) read.set(op, port.read(op));
    return (await read.get(op)!).resolutions.some((r) => r.gate === a.gate && r.resolvedBy === a.resolvedBy && r.timestamp === a.timestamp);
  };
  return Promise.all(results.map(async (r) => ({
    ...r,
    records: await Promise.all(r.records.map(async (s) => {
      if (!s.approval || (await stands(r.component, s.approval))) return s;
      console.error(formatWarning({ message: `${r.component}: the ledger holds no approval of ${s.approval.gate} by ${s.approval.resolvedBy}, so its record names none` }));
      const { approval: _approval, ...rest } = s;
      return rest;
    })),
  })));
}

/** Write what the apply did: the ledger, the report, the note and the status, and the merge. */
async function recordPhase(given: CommandContext, stage: StageEvents): Promise<number> {
  const rules = await applyRulesAt(given);
  if (typeof rules === "number") return rules;
  const { ctx, locks } = rules;
  const pr = ctx.args.pr!;
  const at = await commitsOf(ctx);
  if (typeof at === "number") return at;
  const d = decisionFor(ctx);
  const kept = handed<PrApplyDecided>("gate", DECIDED);
  if (!d || !kept || d.head !== at.head || d.base !== at.base) return notDecided(ctx);
  const { planned } = kept;
  const p = await preparedAtTarget(ctx, planned, at);
  if (typeof p === "number") return p;
  p.beforeMerge = kept.beforeMerge;
  p.hookOutcomes.push(...kept.hookOutcomes);
  if (kept.policyReport) p.policyReport = kept.policyReport;
  if (kept.riskRecord) p.riskRecord = kept.riskRecord;
  if (kept.costEstimate) p.costEstimate = kept.costEstimate;

  const { op } = d;
  const { set } = planned;
  const base = { stage: "apply" as const, pr, env: p.env, ...(p.member ? { member: p.member } : {}), base: p.base, head: p.head, op, gate: p.gate, plan: p.plan, signal: p.signal, set };
  const upload = openUpload(stage, "apply", pr, p);
  const stop = stopper(ctx, p, undefined, upload);
  const handedOutcome = handed<PrApplyOutcome>("apply", OUTCOME);
  const problem = handedOutcome ? safely(() => outcomeProblem(handedOutcome, d, planned)) : "the apply job left none";
  const o = handedOutcome && !problem ? handedOutcome : undefined;
  if (upload && Array.isArray(o?.events)) for (const line of o.events) upload.line(line);
  if (Array.isArray(o?.hookOutcomes)) p.hookOutcomes.push(...o.hookOutcomes);
  if (o?.hookFailed) p.hookFailed = String(o.hookFailed);

  try {
    const stopWith = (s: NonNullable<PrApplyOutcome["stopped"]>): Promise<number> =>
      stop(prReport({ ...base, approval: d.approval, status: s.status, ...(s.refusal === "plan-changed" || s.refusal === "not-approved" ? { refusal: s.refusal } : {}), message: s.message } as Parameters<typeof prReport>[0]), s.exit);
    if (!o) return await stopWith({ status: "failed", message: `There is no usable record of the apply: ${problem}. It may have applied part of the plan; run the apply again to plan what is left.`, exit: CHANT_EXIT.failed });
    if (o.stopped) return await stopWith(o.stopped);
    const end = { ...o.end!, results: await approvalsInLedger(o.end!.results, gitGateLedgerPort()) };
    if (end.rounds) end.rounds = await recordRounds(ctx, p, op, pr, end.rounds);
    await recordComponentGates(end.results);
    const resumed = planned.resumed ? { plan: p.plan, approval: d.approval, completed: planned.resumed.completed, outputs: {} } : undefined;
    const applyAt: ApplyAt = { ctx, p, pr, op, beforeMerge: kept.beforeMerge, locks, set, base, stop, ...(resumed ? { resumed } : {}) };
    return await recordApplied(applyAt, { approval: d.approval, via: kept.via }, end, {
      release: autoReleaseRun(`${op}-${Date.now()}`),
      applied: (component) => o.applied?.[component] ?? null,
      gitSha: d.head,
    });
  } finally {
    if (d.rows.length > 0) {
      const { releaseLockRows } = await import("../../lifecycle/resource-lock");
      const released = await releaseLockRows(p.gate, d.rows, kept.run).catch(() => false);
      if (!released) console.error(formatWarning({ message: `the rows of ${p.gate} this apply held were not let go; they are freed once its run reads as ended` }));
    }
  }
}

/** A check of handed data that may not have the shape it claims. */
function safely(check: () => string | undefined): string | undefined {
  try {
    return check();
  } catch {
    return "it does not read as one";
  }
}

/** Ask, in the ledger, for the approval each waiting round needs, with its change set beside it. */
async function recordRounds(ctx: CommandContext, p: Prepared, op: string, pr: number, rounds: readonly PrRound[]): Promise<PrRound[]> {
  const out: PrRound[] = [];
  for (const r of rounds) {
    if (r.status !== "waiting") {
      out.push(r);
      continue;
    }
    await storeChangeSetForGate(ctx, p, r.changeSet);
    const check = await decidePrGate(roundLedger(p, r.gate), { op, gate: r.gate, digest: r.digest, description: roundDescription(pr, undefined, r.round) });
    out.push({ ...r, approval: approvalOf(check) });
  }
  return out;
}

/** Record the gate a component stopped at, which its apply job could only read. */
async function recordComponentGates(results: readonly DriverComponentResult[]): Promise<void> {
  for (const r of results) {
    const g = r.status === "gated" ? r.gate : undefined;
    if (!g || g.op !== r.component) continue;
    await evaluateGate(gitGateLedgerPort(), {
      op: g.op,
      gate: g.gate,
      ...(g.environment !== undefined ? { environment: g.environment } : {}),
      ...(g.planDigest !== undefined ? { planDigest: g.planDigest } : {}),
      ...(g.description ? { description: g.description } : {}),
    });
  }
}

export type { PrReport };
