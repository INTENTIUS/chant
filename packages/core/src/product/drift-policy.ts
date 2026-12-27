/**
 * What a CI product does with a drift run's records (#5710): the command's
 * status and exit code, the issues to keep, what the run asks for next, and
 * the finding's fingerprint. {@link driftOutcome} decides and does nothing
 * else: the product reads the drift, calls `keepDriftIssue`
 * (`@intentius/chant/drift-issue`) for each issue in the plan, and sends its
 * notice through `@intentius/chant/notify`.
 *
 * `response`, whether the finding opens an issue and what else it asks for,
 * is {@link DRIFT_RESPONSE_DEFAULT} when left out: an issue and nothing more,
 * as `respond.drift: issue` says. `grain` is {@link DRIFT_GRAIN_DEFAULT} when
 * left out: one issue per target, so each is assigned and closed alone.
 * Which statuses count (`statuses`) and who changed each attribute
 * (`attribute`) are the caller's to give, because the products differ on each.
 *
 * A product that kept one issue for the repository closes it once, on its
 * first run with an issue per target: `keepDriftIssue` with the repository
 * issue's `marker` and no records.
 *
 * The exit is the command's own: 1 when a read failed, 2 when something
 * drifted, else 0. What colour a scheduled job takes from it is the
 * product's to say.
 *
 * ```ts
 * const outcome = driftOutcome(reads, { response, grain: "target", statuses: ["drifted", "missing"], attribute: false });
 * for (const issue of outcome.issues) {
 *   if (issue.action === "leave") continue;
 *   await keepDriftIssue(forge, { words, environment: issue.target ?? project, ...issue.input });
 * }
 * return outcome.exit;
 * ```
 */

import { driftIssueFingerprint, driftIssueRecords, driftRunFingerprint, type DriftIssueInput, type DriftIssueRecord } from "../drift-issue";
import type { DriftStatus } from "../drift-record";
import { CHANT_EXIT } from "../exit-codes";
import type { DriftNotifyInput } from "../notify-product";

/** One target's drift read: a root, a stack, a database. */
export interface DriftRead {
  target: string;
  records: readonly DriftIssueRecord[];
  /** The read failed, and why. Its records then say nothing. */
  failed?: string;
}

/** What a run asks for once it found drift, beside the issue. */
export type DriftFollowUp = "nothing" | "pull-request" | "apply";

/** One issue for the whole repository, or one per target. */
export type DriftGrain = "repository" | "target";

/** The unit one drift issue covers: a root, a stack, a database. */
export const DRIFT_GRAIN_DEFAULT: DriftGrain = "target";

/** Whether a finding is kept as an issue, and what the run asks for next. */
export interface DriftResponse {
  issue: boolean;
  then: DriftFollowUp;
}

/** What a drift run does when `respond.drift` is unset: keep an issue. */
export const DRIFT_RESPONSE_DEFAULT: Readonly<DriftResponse> = Object.freeze({ issue: true, then: "nothing" });

export interface DriftPolicy {
  /** Default {@link DRIFT_RESPONSE_DEFAULT}. */
  response?: DriftResponse;
  /** Default {@link DRIFT_GRAIN_DEFAULT}. */
  grain?: DriftGrain;
  /** The statuses that count as drift, for the exit, the issue and the fingerprint alike. */
  statuses: readonly DriftStatus[];
  /** The issue's lines on who changed each attribute, for the issue's targets; `false` for none. */
  attribute: false | ((targets: readonly string[]) => readonly string[]);
}

/** One issue of the plan. */
export interface DriftIssuePlan {
  /** The target the issue is for. Absent with `grain: "repository"`. */
  target?: string;
  /**
   * `keep`: drift, so open the issue or update it. `clear`: every read
   * matched, so close an open one. `leave`: a read failed and the rest
   * matched, which proves nothing. `keepDriftIssue` decides the same three
   * from `input`; a caller that wants no forge call for `leave` skips it.
   */
  action: "keep" | "clear" | "leave";
  /** The targets that drifted. */
  drifted: string[];
  /** The issue's own fingerprint, with `keep`. */
  fingerprint?: string;
  /** The parts of `keepDriftIssue`'s input the plan settles. The product adds its words, environment and marker. */
  input: Pick<DriftIssueInput, "records" | "statuses" | "unknown" | "notes">;
}

export interface DriftOutcome {
  status: "done" | "failed" | "drift";
  exit: 0 | 1 | 2;
  /** The targets that drifted, in the order read. */
  drifted: string[];
  /** The targets whose read failed, or left a resource unread with nothing drifted. */
  failed: { target: string; why: string }[];
  /** Empty when the response keeps no issue. */
  issues: DriftIssuePlan[];
  /** What the run asks for next; `nothing` when nothing drifted. */
  then: DriftFollowUp;
  /** The run's fingerprint over every drifted target, when something drifted. */
  fingerprint?: string;
}

/** Why a read says nothing about its target's drift, or undefined when it does. */
function unreadOf(read: DriftRead, statuses: readonly DriftStatus[]): string | undefined {
  if (read.failed !== undefined) return read.failed;
  if (driftIssueRecords(read.records, statuses).length > 0) return undefined;
  const unread = read.records.filter((r) => r.status === "not-observed");
  const first = unread[0];
  if (!first) return undefined;
  const why = first.unobserved?.detail ?? first.unobserved?.reason ?? "no reason given";
  return `${unread.length} resource${unread.length === 1 ? "" : "s"} could not be read, so whether it drifted is unknown: ${first.address}: ${why}`;
}

/** What a run that read `reads` does under `policy`. See the module comment. */
export function driftOutcome(reads: readonly DriftRead[], policy: DriftPolicy): DriftOutcome {
  const { statuses, response = DRIFT_RESPONSE_DEFAULT, grain = DRIFT_GRAIN_DEFAULT } = policy;
  if (statuses.length === 0) throw new Error("driftOutcome needs at least one status that counts as drift");
  const failed = reads.flatMap((r) => {
    const why = unreadOf(r, statuses);
    return why === undefined ? [] : [{ target: r.target, why }];
  });
  const bad = new Map(failed.map((f) => [f.target, f.why]));
  const found = reads.filter((r) => !bad.has(r.target) && driftIssueRecords(r.records, statuses).length > 0);
  const drifted = found.map((r) => r.target);

  const plan = (own: readonly DriftRead[], records: readonly DriftIssueRecord[], target?: string): DriftIssuePlan => {
    const hit = own.filter((r) => drifted.includes(r.target)).map((r) => r.target);
    const lost = own.filter((r) => bad.has(r.target));
    const action = hit.length > 0 ? "keep" : lost.length > 0 ? "leave" : "clear";
    const notes = action === "keep" && policy.attribute ? policy.attribute(hit) : [];
    const unknown = own.length === 1 ? bad.get(own[0]!.target) : `${lost.map((r) => r.target).join(", ")} could not be read`;
    return {
      ...(target !== undefined ? { target } : {}),
      action,
      drifted: hit,
      ...(action === "keep" ? { fingerprint: driftIssueFingerprint(records, statuses) } : {}),
      input: { records, statuses, ...(action === "leave" ? { unknown } : {}), ...(notes.length > 0 ? { notes } : {}) },
    };
  };
  // One issue over several targets names each record's target, which a record's own member may not.
  const issues = !response.issue
    ? []
    : grain === "target"
      ? reads.map((r) => plan([r], r.records, r.target))
      : [plan(reads, reads.filter((r) => !bad.has(r.target)).flatMap((r) => r.records.map((x) => ({ ...x, member: r.target }))))];

  const status = failed.length > 0 ? "failed" : drifted.length > 0 ? "drift" : "done";
  return {
    status,
    exit: CHANT_EXIT[status],
    drifted,
    failed,
    issues,
    then: drifted.length > 0 ? response.then : "nothing",
    ...(drifted.length > 0 ? { fingerprint: driftRunFingerprint(found.map((r) => ({ stack: r.target, records: r.records })), statuses) } : {}),
  };
}

export interface DriftNoticeOptions {
  /** What `keepDriftIssue` answered for each `keep` issue of the plan. One it threw for is left out, so its finding is not a repeat. */
  kept: readonly { action: string }[];
  /** `suppress`: a run whose every `keep` issue was `unchanged` sends nothing, since its finding is the last run's. */
  repeats: "send" | "suppress";
  /** `drift`: only a run that found drift sends. `drift-or-failed`: one whose read failed does too. */
  when: "drift" | "drift-or-failed";
}

/** Whether to send the run's notice: `driftNotifyFields`'s input, or why not. */
export type DriftNoticePlan = { send: true; input: DriftNotifyInput } | { send: false; reason: "no-drift" | "repeat"; fingerprint?: string };

/** The run's one drift notice. `input` goes to `driftNotifyFields` (`@intentius/chant/notify-product`) with the product's project, environment and report added. */
export function driftNotice(outcome: DriftOutcome, options: DriftNoticeOptions): DriftNoticePlan {
  const found = outcome.drifted.length > 0;
  if (!found && !(options.when === "drift-or-failed" && outcome.failed.length > 0)) return { send: false, reason: "no-drift" };
  const fingerprint = outcome.fingerprint !== undefined ? { fingerprint: outcome.fingerprint } : {};
  const planned = outcome.issues.filter((i) => i.action === "keep").length;
  const repeat = planned > 0 && options.kept.length === planned && options.kept.every((k) => k.action === "unchanged");
  if (repeat && options.repeats === "suppress") return { send: false, reason: "repeat", ...fingerprint };
  const failed = outcome.failed.map((f) => f.target);
  return { send: true, input: { changed: outcome.drifted, ...(failed.length > 0 ? { failed } : {}), ...fingerprint } };
}
