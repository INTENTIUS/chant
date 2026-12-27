/**
 * After-plan hooks in the wave job's process (#4614). A product that runs
 * chant in process (`runOpWave`, or a bin built on `runChantInProcess`)
 * passes `afterPlan` to build what it builds from each run's plan: its wave
 * report, its own policy rows, the plan files its other jobs read. Each hook
 * is called once per planned run, in the order the wave lists its runs,
 * after chant's wave holds ran and before the set digest and the gate. It
 * gets the run's plan digest, its `{plan}` file and, when the plan names
 * one, the engine's plan document (`{planJson}`), with the rows chant's
 * `holds.policy` gave the run.
 *
 * A hook may answer with policy rows and files. A `denied` row denies the
 * run as a policy denial does (an override of its rules then counts), a
 * `held` row holds the wave for a person, and every row and file goes on the
 * job's run record (`wave.plans`). A hook that throws follows its
 * `onFailure`: `fail` (the default) fails the wave before the gate, so
 * nothing is approved or applied; `approve` holds the wave for an approval
 * of its set digest, as a command hook's does.
 *
 * The spec's command hooks at `hooks.after.plan` keep running where they
 * ran: after the set digest, before the gate settles. A `perRun` one gets
 * `{planJson}`, `CHANT_PLAN_DIGEST` and `CHANT_PLAN_JSON` the same way.
 *
 * ## The wave answer (#4842)
 *
 * A hook's `wave`, when it has one, is called once per job after its `run`
 * was called for each of its runs, with all of them. It answers for the wave
 * as a whole, as a plans file does for a wave-level plan command:
 *
 * - `pending`: fields for the pending fact (a `description`, the commit it
 *   planned), under the plans file's rules (`pendingFields`).
 * - `members`: digest members that are no run, such as the wave's monthly
 *   cost from the product's own estimator.
 * - `holds`: reasons the wave waits for a person whatever its gate, one line
 *   each, as a held hook's.
 * - `overriders` and `overridersSource`: who may override a denial, in place
 *   of the overriders file at base. A run's own answer can name its own
 *   `overriders`, which count for that run in place of the wave's.
 * - `report`: the product's report of these plans. When the wave waits,
 *   chant stores it beside the pending fact, at
 *   `_gates/<op>/<gate>/<digest>.json`, once. When the plans moved after an
 *   approval, chant writes it and the report stored for the approved plans
 *   to `.chant/op-waves/<name>/wave-<k>/report/` (`current.json`,
 *   `approved.json`) and names them on the decision, for the job that
 *   explains the refusal.
 *
 * A `wave` that throws follows the hook's `onFailure`, as `run` does.
 */

import { isAbsolute } from "node:path";
import type { ChangeSetPart } from "../change-set";
import type { ChangeRisk } from "../change-risk";
import { NEXT_RELEASE } from "../release-floors";
import type { OpRunPolicyRow } from "./runtime";
import type { WaveMember } from "../wave-engine";
import { OP_WAVE_HOOK_FAILURES, opWaveHookRuns, type OpWaveHookFailure } from "./op-waves";
import { OP_WAVE_PENDING_RESERVED, type OpWaveHookOutcome } from "./stage-hooks";

/** The first chant whose after-plan hooks answer for the wave as a whole (`wave`), take a run's own `overriders`, and whose wave keeps the hook's report beside its pending fact (#4842). */
export const OP_WAVE_AFTER_PLAN_WAVE_FLOOR = "0.124.79";

/** The first chant whose wave answer takes `approvals`, recorded at the wave's gate before chant decides it (terragucci issue 1303). */
export const OP_WAVE_ANSWER_APPROVALS_FLOOR = "0.124.80";

/**
 * An approval a product settled before the gate (terragucci issue 1303),
 * which chant records at the wave's gate for the digest it decides: a
 * covered round's (the approval of the plans these are covered by), the
 * rest of a stopped apply's (the approval the stopped apply ran under), or
 * a review the product read itself. It counts as any approval does, under
 * the wave's approval mode, `approvals.involved` and `approvals.quorum`.
 */
export interface OpWaveAnswerApproval {
  /** Who approved, as the ledger names an approver. */
  resolvedBy: string;
  /** Why this approval stands for these plans, for the ledger and the log. */
  note: string;
  /** Where it was approved, an http or https URL. */
  url?: string;
  /**
   * A review the product read (`approvals.reviewLedger` names the spec's op):
   * written as the product's own review line, `via: "pr-review"` with the
   * pull request, its head and its reviewers, which proves each reviewer
   * under `pr-review`.
   */
  review?: { pr: number; head: string; reviewers: string[] };
}

/**
 * The first chant whose after-plan hooks get the wave's change risk (#5422):
 * `risk` on `OpWaveAfterPlanRun` and `OpWaveAfterPlanWave`, the record
 * `input.risk` has in `holds.policy`, present when the wave's `holds.risk`
 * scored it. A product feature-detects it on this name.
 *
 * The record is read-only context. A hook's answer has no field that changes
 * it, and it keeps #5325's rules on this path: it adds approval requirements
 * and never lets a plan apply without an approval.
 */
export const OP_WAVE_AFTER_PLAN_RISK_FLOOR = NEXT_RELEASE;

/** One planned run, as an after-plan hook in the job's process sees it (#4614). */
export interface OpWaveAfterPlanRun {
  /** The spec's name and `op`. */
  spec: string;
  op: string;
  /** The wave, 1-based, and its name. */
  wave: number;
  waveName: string;
  /** The job planning it: `wave` for a whole wave, `decide` for a wide wave's deciding job, `share` or `group` for its apply jobs. */
  job: "wave" | "decide" | "share" | "group";
  target: string;
  /** The run's own op. */
  runOp: string;
  planDigest: string;
  /** The run's plan file, relative to the job's directory: `{plan}`. */
  plan: string;
  /** The engine's plan document, when the plan names one (`artifact.planJson`): `{planJson}`. */
  planJson?: string;
  /** The capability's artifact, for a run planned through a `step`. */
  artifact?: unknown;
  /** The run's change-set part, when its plan gave one. */
  changeSet?: ChangeSetPart;
  empty: boolean;
  destructive: boolean;
  /** The rows chant's `holds.policy` gave the run (source `ci.policy`), empty when no policy ran. */
  policy: OpRunPolicyRow[];
  /**
   * The wave's change risk (#5422), as `input.risk` gives it to `holds.policy`
   * (#5325): the score, its level, each reason with its weight, and whether a
   * threshold is crossed. Present when the wave's `holds.risk` scored it, the
   * same record for every run of the wave. A product puts it on its plan
   * report's `risk`, which the plan note's risk table reads. A copy: changing
   * it changes nothing in the wave.
   */
  risk?: ChangeRisk;
  /** The job's directory. */
  cwd: string;
}

/** What an after-plan hook adds to its run (#4614). */
export interface OpWaveAfterPlanResult {
  /** The product's own policy rows. `denied` denies the run and `held` holds the wave. */
  policy?: OpRunPolicyRow[];
  /** Files the hook wrote for the run, relative to the job's directory. */
  files?: string[];
  /** Who may override this run's denial (#4842), in place of the wave's overriders. */
  overriders?: string[];
}

/** A job's planned runs, as a hook's wave answer sees them (#4842). */
export interface OpWaveAfterPlanWave {
  spec: string;
  op: string;
  wave: number;
  waveName: string;
  job: OpWaveAfterPlanRun["job"];
  /** The runs the hook is for, in the wave's order, as its `run` saw each. */
  runs: OpWaveAfterPlanRun[];
  /** The wave's change risk (#5422), as on each of its runs: for the wave's own report. A copy. */
  risk?: ChangeRisk;
  cwd: string;
}

/** What a hook adds to the wave as a whole (#4842). */
export interface OpWaveAfterPlanWaveResult {
  /** Fields for the wave's pending fact, as a plans file's `pending`. */
  pending?: Record<string, unknown>;
  /** Digest members that are no run, such as the wave's cost. */
  members?: WaveMember[];
  /** Why the wave waits for a person whatever its gate, a line each. */
  holds?: string[];
  /** Who may override a denial, in place of the overriders file at base. */
  overriders?: string[];
  /** Where those overriders come from, for a refusal: "policy.override in terragucci.yml". */
  overridersSource?: string;
  /** The product's report of these plans: stored beside the pending fact, and written for the respond job after the plans moved. */
  report?: string;
  /** Approvals the product settled before the gate (terragucci issue 1303), recorded at the gate for the wave's digest before it is decided. */
  approvals?: OpWaveAnswerApproval[];
}

/** An after-plan hook in the wave job's process (#4614). */
export interface OpWaveAfterPlanHook {
  /** The hook's name in the log, the result's hooks and the run record. */
  name: string;
  /** Default `fail`. */
  onFailure?: OpWaveHookFailure;
  /** The runs it is for, as a command hook's `targets`. Default: every run. */
  targets?: string[];
  run(planned: OpWaveAfterPlanRun): OpWaveAfterPlanResult | void | Promise<OpWaveAfterPlanResult | void>;
  /** Called once per job after `run` for each of its runs (#4842): what the hook adds to the wave. */
  wave?(planned: OpWaveAfterPlanWave): OpWaveAfterPlanWaveResult | void | Promise<OpWaveAfterPlanWaveResult | void>;
}

const ROW_RESULTS: ReadonlyArray<OpRunPolicyRow["result"]> = ["passed", "warned", "denied", "held"];

/** What is wrong with `afterPlan`, empty when nothing is. */
export function opWaveAfterPlanProblems(hooks: unknown): string[] {
  if (hooks === undefined) return [];
  const list = Array.isArray(hooks) ? hooks : [hooks];
  const problems: string[] = [];
  list.forEach((h: unknown, i) => {
    const at = `afterPlan[${i}]`;
    const hook = h as Partial<OpWaveAfterPlanHook> | null;
    if (!hook || typeof hook !== "object") return void problems.push(`${at} must be { name, run, onFailure?, targets? }`);
    if (typeof hook.name !== "string" || hook.name.trim() === "") problems.push(`${at} needs a name`);
    if (typeof hook.run !== "function") problems.push(`${at} needs a run function`);
    if (hook.wave !== undefined && typeof hook.wave !== "function") problems.push(`${at}.wave must be a function`);
    if (hook.onFailure !== undefined && !OP_WAVE_HOOK_FAILURES.includes(hook.onFailure)) problems.push(`${at} has onFailure "${String(hook.onFailure)}"; use ${OP_WAVE_HOOK_FAILURES.join(" or ")}`);
    if (hook.targets !== undefined && (!Array.isArray(hook.targets) || hook.targets.length === 0 || !hook.targets.every((t) => typeof t === "string" && t !== ""))) problems.push(`${at}.targets must be a non-empty list of targets or patterns`);
  });
  return problems;
}

/** What is wrong with one answer of a hook, empty when nothing is. */
export function opWaveAfterPlanResultProblems(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (typeof value !== "object" || Array.isArray(value)) return ["the answer must be { policy?, files?, overriders? }"];
  const r = value as { policy?: unknown; files?: unknown; overriders?: unknown };
  const problems: string[] = [];
  if (r.policy !== undefined) {
    if (!Array.isArray(r.policy)) problems.push("`policy` must be a list of rows");
    else r.policy.forEach((row: unknown, i) => {
      const x = row as Partial<OpRunPolicyRow> | null;
      if (!x || typeof x !== "object") return void problems.push(`policy[${i}] must be { source, result, rules, reason? }`);
      if (typeof x.source !== "string" || x.source === "") problems.push(`policy[${i}] needs a source`);
      if (!ROW_RESULTS.includes(x.result as OpRunPolicyRow["result"])) problems.push(`policy[${i}] has result ${JSON.stringify(x.result)}; use ${ROW_RESULTS.join(", ")}`);
      if (!Array.isArray(x.rules) || !x.rules.every((t) => typeof t === "string" && t.trim() !== "")) problems.push(`policy[${i}].rules must be a list of rule ids`);
      else if ((x.result === "denied" || x.result === "held") && x.rules.length === 0) problems.push(`policy[${i}] is ${x.result} and names no rule, which an override or an approval would have to name`);
      if (x.reason !== undefined && typeof x.reason !== "string") problems.push(`policy[${i}].reason must be a string`);
    });
  }
  if (r.files !== undefined && (!Array.isArray(r.files) || !r.files.every((f) => typeof f === "string" && f !== "" && !isAbsolute(f) && !f.split("/").includes("..")))) {
    problems.push("`files` must be paths inside the job's directory, relative to it");
  }
  if (r.overriders !== undefined && !principals(r.overriders)) problems.push("`overriders` must be a list of principals");
  return problems;
}

const principals = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === "string" && p.trim() !== "");

/** What is wrong with one wave answer (#4842), empty when nothing is. `targets` are the wave's runs, which no digest member may be named. */
export function opWaveAfterPlanWaveResultProblems(value: unknown, targets: readonly string[]): string[] {
  if (value === undefined || value === null) return [];
  if (typeof value !== "object" || Array.isArray(value)) return ["the wave answer must be { pending?, members?, holds?, overriders?, overridersSource?, report?, approvals? }"];
  const r = value as Record<string, unknown>;
  const problems: string[] = [];
  if (r.pending !== undefined) {
    const p = r.pending;
    if (p === null || typeof p !== "object" || Array.isArray(p)) problems.push("`pending` must be an object of fields for the pending fact");
    else {
      const reserved = Object.keys(p).filter((key) => (OP_WAVE_PENDING_RESERVED as readonly string[]).includes(key));
      if (reserved.length > 0) problems.push(`\`pending\` cannot set ${reserved.join(", ")}, which chant writes`);
      if ("description" in p && typeof (p as { description?: unknown }).description !== "string") problems.push("`pending.description` must be a string");
    }
  }
  if (r.overriders !== undefined && !principals(r.overriders)) problems.push("`overriders` must be a list of principals");
  if (r.overridersSource !== undefined && (typeof r.overridersSource !== "string" || r.overridersSource.trim() === "")) problems.push("`overridersSource` must say where the overriders come from");
  if (r.members !== undefined) {
    if (!Array.isArray(r.members)) problems.push("`members` must be a list of { member, planDigest }");
    else {
      const seen = new Set<string>();
      for (const m of r.members as Array<Partial<WaveMember> | null>) {
        if (!m || typeof m.member !== "string" || m.member === "" || typeof m.planDigest !== "string" || m.planDigest === "") {
          problems.push("each of `members` needs a member and a planDigest");
          continue;
        }
        if (targets.includes(m.member)) problems.push(`member ${m.member} is also a run's target; a digest member that is no run needs a name of its own`);
        else if (seen.has(m.member)) problems.push(`\`members\` names ${m.member} twice`);
        seen.add(m.member);
      }
    }
  }
  if (r.holds !== undefined && !(Array.isArray(r.holds) && r.holds.every((h) => typeof h === "string" && h.trim() !== ""))) problems.push("`holds` must be a list of reasons, each a line saying why the wave waits for a person");
  if (r.report !== undefined && typeof r.report !== "string") problems.push("`report` must be the report's text");
  if (r.approvals !== undefined) {
    if (!Array.isArray(r.approvals)) problems.push("`approvals` must be a list of { resolvedBy, note, url?, review? }");
    else (r.approvals as unknown[]).forEach((x, i) => problems.push(...answerApprovalProblems(x, `approvals[${i}]`)));
  }
  return problems;
}

/** What is wrong with one of a wave answer's `approvals` (terragucci issue 1303). */
function answerApprovalProblems(value: unknown, at: string): string[] {
  const a = value as Partial<Record<keyof OpWaveAnswerApproval, unknown>> | null;
  if (!a || typeof a !== "object" || Array.isArray(a)) return [`${at} must be { resolvedBy, note, url?, review? }`];
  const problems: string[] = [];
  if (typeof a.resolvedBy !== "string" || a.resolvedBy.trim() === "") problems.push(`${at}.resolvedBy must name the approver`);
  if (typeof a.note !== "string" || a.note.trim() === "") problems.push(`${at}.note must say why the approval stands for these plans`);
  if (a.url !== undefined && (typeof a.url !== "string" || !/^https?:\/\/\S+$/.test(a.url))) problems.push(`${at}.url must be an http or https URL`);
  if (a.review !== undefined) {
    const r = a.review as { pr?: unknown; head?: unknown; reviewers?: unknown } | null;
    if (!r || typeof r !== "object") problems.push(`${at}.review must be { pr, head, reviewers }`);
    else {
      if (typeof r.pr !== "number" || !Number.isInteger(r.pr) || r.pr < 1) problems.push(`${at}.review.pr must be the pull request's number`);
      if (typeof r.head !== "string" || r.head.trim() === "") problems.push(`${at}.review.head must be the commit the review approved`);
      if (!principals(r.reviewers) || r.reviewers.length === 0) problems.push(`${at}.review.reviewers must list the reviewers`);
    }
  }
  return problems;
}

/** What one run's hooks came to. */
export interface OpWaveAfterPlanRunOutcome {
  /** The hooks' rows, in order. */
  policy: OpRunPolicyRow[];
  files: string[];
  /** Who may override its denial (#4842), when a hook named anyone: the last hook's list. */
  overriders?: string[];
}

/** What the hooks' wave answers came to (#4842), each hook's in order. */
export interface OpWaveAfterPlanWaveOutcome {
  pending?: Record<string, unknown>;
  members: WaveMember[];
  holds: string[];
  overriders?: string[];
  overridersSource?: string;
  report?: string;
  /** Each hook's `approvals`, in order (terragucci issue 1303). */
  approvals: OpWaveAnswerApproval[];
}

/** What the after-plan hooks in the job's process came to (#4614). */
export interface OpWaveAfterPlanOutcome {
  /** Set when a hook with `onFailure: fail` failed; nothing after it ran. */
  failed?: string;
  /** The `onFailure: approve` hooks that failed, each with its run. */
  holds: string[];
  outcomes: OpWaveHookOutcome[];
  /** Each run's rows and files, by target, for the runs a hook answered. */
  runs: Map<string, OpWaveAfterPlanRunOutcome>;
  /** The wave answers (#4842). */
  wave: OpWaveAfterPlanWaveOutcome;
}

/**
 * Call each hook once per run it is for, hook by hook, each over the runs
 * in the wave's order (#4614). A hook that throws, or answers with a shape
 * chant cannot read, failed: under `fail` nothing after it runs, under
 * `approve` it holds the wave and the rest go on.
 */
export async function runOpWaveAfterPlanHooks(
  hooks: readonly OpWaveAfterPlanHook[],
  runs: readonly OpWaveAfterPlanRun[],
  log: (line: string) => void,
): Promise<OpWaveAfterPlanOutcome> {
  const out: OpWaveAfterPlanOutcome = { holds: [], outcomes: [], runs: new Map(), wave: { members: [], holds: [], approvals: [] } };
  const targets = runs.map((r) => r.target);
  for (const hook of hooks) {
    const mine = opWaveHookRuns(hook, runs);
    for (const run of mine) {
      const label = `after-plan hook ${hook.name} (${run.target})`;
      let problem: string | undefined;
      let answer: OpWaveAfterPlanResult | void = undefined;
      try {
        answer = await hook.run(run);
        const wrong = opWaveAfterPlanResultProblems(answer);
        if (wrong.length > 0) problem = `${label} answered with ${wrong.join("; ")}`;
      } catch (err) {
        problem = `${label} failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      const base = { moment: "after-plan" as const, name: hook.name, target: run.target };
      if (problem === undefined) {
        out.outcomes.push({ ...base, exit: 0, outcome: "passed" });
        if (answer && (answer.policy?.length || answer.files?.length)) {
          const got = out.runs.get(run.target) ?? { policy: [], files: [] };
          for (const row of answer.policy ?? []) got.policy.push({ source: row.source, result: row.result, rules: [...new Set(row.rules)].sort(), ...(row.reason ? { reason: row.reason } : {}) });
          for (const f of answer.files ?? []) if (!got.files.includes(f)) got.files.push(f);
          out.runs.set(run.target, got);
        }
        if (answer?.overriders) {
          const got = out.runs.get(run.target) ?? { policy: [], files: [] };
          got.overriders = [...new Set(answer.overriders)].sort();
          out.runs.set(run.target, got);
        }
        continue;
      }
      if (hook.onFailure === "approve") {
        out.outcomes.push({ ...base, exit: 1, outcome: "held" });
        out.holds.push(label);
        log(`${problem}, so wave ${run.wave} (${run.waveName}) waits for an approval of its set digest`);
        continue;
      }
      out.outcomes.push({ ...base, exit: 1, outcome: "failed" });
      out.failed = problem;
      log(problem);
      return out;
    }
    if (!hook.wave || mine.length === 0) continue;
    // #4842: the hook's answer for the wave, once its runs were each answered.
    const first = mine[0]!;
    const label = `after-plan hook ${hook.name} (wave ${first.wave})`;
    let problem: string | undefined;
    let answer: OpWaveAfterPlanWaveResult | void = undefined;
    try {
      answer = await hook.wave({ spec: first.spec, op: first.op, wave: first.wave, waveName: first.waveName, job: first.job, runs: [...mine], ...(first.risk ? { risk: structuredClone(first.risk) } : {}), cwd: first.cwd });
      const wrong = opWaveAfterPlanWaveResultProblems(answer, targets);
      if (wrong.length > 0) problem = `${label} answered with ${wrong.join("; ")}`;
    } catch (err) {
      problem = `${label} failed: ${err instanceof Error ? err.message : String(err)}`;
    }
    const base = { moment: "after-plan" as const, name: hook.name };
    if (problem === undefined) {
      out.outcomes.push({ ...base, exit: 0, outcome: "passed" });
      if (answer) foldWaveAnswer(out.wave, answer);
      continue;
    }
    if (hook.onFailure === "approve") {
      out.outcomes.push({ ...base, exit: 1, outcome: "held" });
      out.holds.push(label);
      log(`${problem}, so wave ${first.wave} (${first.waveName}) waits for an approval of its set digest`);
      continue;
    }
    out.outcomes.push({ ...base, exit: 1, outcome: "failed" });
    out.failed = problem;
    log(problem);
    return out;
  }
  return out;
}

/** Fold one hook's wave answer into what the answers so far came to: fields and lists add up, a later list of overriders or report wins. */
function foldWaveAnswer(into: OpWaveAfterPlanWaveOutcome, answer: OpWaveAfterPlanWaveResult): void {
  if (answer.pending && Object.keys(answer.pending).length > 0) into.pending = { ...into.pending, ...answer.pending };
  for (const m of answer.members ?? []) if (!into.members.some((x) => x.member === m.member)) into.members.push({ member: m.member, planDigest: m.planDigest });
  for (const h of answer.holds ?? []) if (!into.holds.includes(h)) into.holds.push(h);
  if (answer.overriders) into.overriders = [...new Set(answer.overriders)].sort();
  if (answer.overridersSource) into.overridersSource = answer.overridersSource;
  if (answer.report !== undefined) into.report = answer.report;
  for (const a of answer.approvals ?? []) {
    into.approvals.push({ resolvedBy: a.resolvedBy, note: a.note, ...(a.url ? { url: a.url } : {}), ...(a.review ? { review: { pr: a.review.pr, head: a.review.head, reviewers: [...a.review.reviewers] } } : {}) });
  }
}

/** Fold policy rows into a run's denial and hold: the rules of every `denied` row, and of every `held` row. */
export function foldPolicyRows(
  rows: readonly OpRunPolicyRow[],
  now: { denied?: { rules: string[]; reason?: string }; held?: { rules: string[]; reason?: string } },
): { denied?: { rules: string[]; reason?: string }; held?: { rules: string[]; reason?: string } } {
  const fold = (kind: "denied" | "held", was?: { rules: string[]; reason?: string }) => {
    const mine = rows.filter((r) => r.result === kind);
    if (mine.length === 0) return was;
    const rules = [...new Set([...(was?.rules ?? []), ...mine.flatMap((r) => r.rules)])].sort();
    const reason = [was?.reason, ...mine.map((r) => r.reason)].filter((x): x is string => !!x).join("; ");
    return { rules, ...(reason ? { reason } : {}) };
  };
  const denied = fold("denied", now.denied);
  const held = fold("held", now.held);
  return { ...(denied ? { denied } : {}), ...(held ? { held } : {}) };
}

/**
 * What a product's bin hands `chant run wave` when it runs chant in process
 * (#4614): `runChantInProcess(["run", "wave", ...], words, { wave })`. The
 * job then calls the product's after-plan hooks, and plans and applies a
 * `step` through the product's own capability registry when it gives one.
 *
 * #4994: the same hook works in each job of a split wave
 * (`run wave --phase plan|gate|apply|record`) and in the one-job shape. The
 * plan job calls `afterPlan` and plans through `capabilities` and
 * `runHooks`; the applying job plans its runs again and applies them
 * through them; the gate and record jobs plan nothing. `hooks` serves the
 * spec's own hooks in the process of whichever job runs them.
 */
export interface ProductWaveHook {
  afterPlan?: OpWaveAfterPlanHook | readonly OpWaveAfterPlanHook[];
  capabilities?: import("../components/capability").CapabilityRegistry;
  /** How the spec's command hooks run, when they call back into the product's process (`RunOpWaveOptions.hookExec`). */
  hookExec?: import("./stage-hooks").OpWaveAsyncExec;
  /** Hooks around each run of a wave with a `step` (#4842, `RunOpWaveOptions.runHooks`). */
  runHooks?: import("./op-waves-run-hooks").OpWaveRunHooks | readonly import("./op-waves-run-hooks").OpWaveRunHooks[];
  /**
   * The spec's hooks served in this process, by name (#4994,
   * `RunOpWaveOptions.inProcessHooks`): in place of a hook command that
   * called back into a long-lived product process over a socket.
   */
  hooks?: Readonly<Record<string, import("./stage-hooks").OpWaveInProcessHook>>;
  /** The questions the product's config asks under `holds.risk` (`RunOpWaveOptions.riskQuestions`). */
  riskQuestions?: import("./op-waves-run").RunOpWaveOptions["riskQuestions"];
  /** The pull request's review, read by the product (`RunOpWaveOptions.review`): from the artifact its review run kept, say, rather than from the note. One that throws gives the questions no answer. */
  review?: import("./op-waves-run").RunOpWaveOptions["review"];
  /**
   * Told how the job ended, once, after its record is written: the result
   * `runOpWave` gave, or the error it threw. For a job whose apply ran on a
   * runtime's machine, `result` holds what the machine's record says and
   * `result.hosted` the run, so the product writes its report from the forge's
   * job. It changes no exit code; one that throws is a line in the log.
   */
  onEnd?: (end: ProductWaveEnd) => void | Promise<void>;
}

/** What {@link ProductWaveHook.onEnd} is told. */
export interface ProductWaveEnd {
  /** The spec the job ran. */
  spec: import("./op-waves").OpWavesSpec;
  /** 1-based. */
  wave: number;
  job: "wave" | "decide" | "share" | "group";
  share?: number;
  group?: string;
  /** Absent when the job threw. */
  result?: import("./op-waves-run").RunOpWaveResult;
  error?: string;
}

/** Tell the product's hook how a wave job ended. Never throws. */
export async function tellProductWaveEnd(hook: Pick<ProductWaveHook, "onEnd"> | undefined, end: ProductWaveEnd, log: (line: string) => void = (line) => console.error(line)): Promise<void> {
  if (!hook?.onEnd) return;
  try {
    await hook.onEnd(end);
  } catch (err) {
    log(`wave ${end.wave}: the product's report of it failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

let activeWave: ProductWaveHook | undefined;

/** The product's wave hook while a command it runs in process runs, else undefined. */
export function activeProductWaveHook(): ProductWaveHook | undefined {
  return activeWave;
}

/** Run `fn` with `hook` active, and put the earlier one back after it settles. */
export async function withProductWaveHook<T>(hook: ProductWaveHook | undefined, fn: () => Promise<T>): Promise<T> {
  if (!hook) return fn();
  const was = activeWave;
  activeWave = hook;
  try {
    return await fn();
  } finally {
    activeWave = was;
  }
}
