/**
 * Post a pull request's plan note and its `chant/plan` status from the plan
 * report (#4295), in a job or a process that runs none of the change's code.
 *
 * The plan job runs the pull request's code and holds no forge token
 * (./ci-handover.ts), so `pr-plan --no-status` only writes its report. Then
 * `chant components pr-post` in the `plan-note` job, or `chant ci run plan`
 * once its steps settle, reads the report and posts.
 *
 * The report is the change's: its code could write anything into it. So it
 * is read as data. The pull request, the head, the environment and the
 * member come from the caller, never the report, and a report that names
 * others is refused. The note is rendered again here from the report, and
 * every hidden HTML comment after its first line is defused, so a forged
 * marker cannot claim another environment's note. A plan job that failed
 * fails the status whatever its report says.
 *
 * On GitLab the post runs in a pipeline of the target branch (#4328): a
 * merge request pipeline is built from the merge request's own files, so a
 * job there that holds `CHANT_FORGE_TOKEN` runs whatever the change wrote.
 * `pr-post --open` ({@link postOpenPlanReports}) asks GitLab for each open
 * merge request's plan job and reads the report from its artifacts.
 *
 * #4628: the note carries the target branch's commit it was posted against
 * (`baseTip`) in a hidden line, and on GitHub and Forgejo the note job adds
 * the note to the job summary (`GITHUB_STEP_SUMMARY`). When the target
 * branch moves, {@link markStaleNotes}, from a job of the push, marks each
 * open pull request's note stale with a line naming the comment that
 * previews again, and sets its plan status back to pending.
 */

import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pipelineChange, pipelineChangeSection, pipelineSoakSection } from "./pipeline/diff";
import { readPipelineAt } from "./pipeline/read";
import { laterStageRisk, laterStageRiskLines } from "./lifecycle/release-risk";
import type { ChangeRisk } from "./change-risk";
import { prNoteMarker, prStatusContext, renderPrNote, type PrOverdue, type PrReport } from "./pr-loop";
import { prStatusDescription, prStatusState } from "./pr-status";
import { forgePrincipalOf, type PrForge } from "./pr-forge";
import { fitNote, GITHUB_COMMENT_LIMIT, GITLAB_NOTE_LIMIT } from "./plan-summary";
import { activeProductWords, commentLine, type CiProductWords } from "./ci-product-words";
import { controlEdgeFactsFromEnv, remarkCrossStackEdges, type ControlEdgeFacts } from "./control/edges";
import { CHECK_EVIDENCE_FILE, checkEvidenceNoteLine, openEvidenceFor } from "./workspace/trust/check-evidence-report";
import { PLAN_RUN_RECORD_FILE, readPlanRunRecord } from "./pr-plan-record";
import { activeTraceUrl, traceLink } from "./otlp";
import type { OpRunRecordInput } from "./op/runtime";
import type { RunOrigin } from "./lifecycle/release-ledger";
import { isPlanNote, PLAN_BODY_LIMIT, PLAN_SUBJECT_LIMIT, planNoteMarker, planSubjectProblem, PR_PLAN_NOTE_CONTRACT, PR_PLAN_NOTE_FILE, PRODUCT_MARKER_BODY, PRODUCT_MARKER_LIMIT, PRODUCT_MARKER_NAME, productMarkerLine, renderPlanNote, sinceLastLine, type PrPlanBodyHandoff, type PrPlanNoteHandoff, type PrPlanNoteWords, type PrPlanSubject, type PrPlanUnitState } from "./pr-plan-note";

/**
 * The section for a change to the pipeline between `base` and `head` in
 * `cwd` (#5324), or undefined when it did not change or either commit is not
 * in the checkout (a shallow job), since a missing commit would read as a
 * removed pipeline.
 */
export function pipelineNoteSection(base: string, head: string, cwd: string = process.cwd()): string | undefined {
  const known = (sha: string) => spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd, stdio: "ignore" }).status === 0;
  if (!SHA.test(base) || !SHA.test(head) || !known(base) || !known(head)) return undefined;
  // #5326: the soaks the change passes through, from the pipeline at base.
  const atBase = readPipelineAt(base, cwd);
  const soak = pipelineSoakSection(atBase.status === "folded" ? atBase.spec : undefined);
  const change = pipelineChange(base, head, cwd);
  if (!change) return soak;
  // A long diff is cut, so the section never takes over the note.
  const lines = change.diff.length > PIPELINE_NOTE_LINES ? [...change.diff.slice(0, PIPELINE_NOTE_LINES), ` ... ${change.diff.length - PIPELINE_NOTE_LINES} more lines; \`chant pipeline spec\` prints the whole spec`] : change.diff;
  const section = pipelineChangeSection({ ...change, diff: lines });
  return soak ? `${section}\n\n${soak}` : section;
}

/**
 * The note's section for how each later stage reads the plan's change risk
 * (#5387): the pipeline at `base` in `cwd`, each stage after the first whose
 * gate sets `holds.risk`, and what the score asks for there once a release
 * carries it. Undefined when the base has no pipeline or no later stage
 * sets `holds.risk`.
 */
export function stageRiskNoteSection(base: string, risk: Pick<ChangeRisk, "score" | "reasons">, cwd: string = process.cwd()): string | undefined {
  if (!SHA.test(base)) return undefined;
  const read = readPipelineAt(base, cwd);
  if (read.status !== "folded") return undefined;
  const lines = laterStageRiskLines(laterStageRisk(read.spec, { score: risk.score, reasons: Array.isArray(risk.reasons) ? risk.reasons : [] }), risk.score);
  return lines.length > 0 ? lines.slice(1).join("\n") : undefined;
}

/** The most diff lines the note's pipeline section shows (#5324). */
const PIPELINE_NOTE_LINES = 120;

function mergeBaseOf(a: string, b: string): string | undefined {
  const out = spawnSync("git", ["merge-base", a, b], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
  const sha = out.status === 0 ? out.stdout.trim() : "";
  return SHA.test(sha) ? sha : undefined;
}

/** `note` with the pipeline section added before its hidden lines, when there is one and the note stays within the forge's limit. */
function withPipelineSection(note: string, input: Pick<PlanPostInput, "pipelineSection" | "stageRiskSection" | "forge">, base: string, head: string, risk?: ChangeRisk): string {
  const sections: string[] = [];
  try {
    const own = (input.pipelineSection ?? ((b, h) => pipelineNoteSection(b, h)))(base, head);
    if (own) sections.push(own);
  } catch {
    // A pipeline that cannot be read shows no diff.
  }
  // #5387: how each later stage reads the plan's change risk.
  if (risk) {
    try {
      const own = (input.stageRiskSection ?? ((b, r) => stageRiskNoteSection(b, r)))(base, risk);
      if (own) sections.push(own);
    } catch {
      // A pipeline that cannot be read shows no stage's reading.
    }
  }
  if (sections.length === 0) return note;
  const section = sections.join("\n\n");
  const limit = input.forge.kind === "gitlab" ? GITLAB_NOTE_LIMIT : GITHUB_COMMENT_LIMIT;
  // The hidden lines a note ends with stay last: they are read back by line.
  const lines = note.replace(/\n*$/, "").split("\n");
  let at = lines.length;
  while (at > 1 && /^<!-- chant-pr-(tip|subject):/.test(lines[at - 1]!)) at--;
  const out = [...lines.slice(0, at), "", section, ...lines.slice(at)].join("\n") + "\n";
  return out.length <= limit ? out : note;
}

/** The plan report's file under the report directory. */
export const PR_PLAN_REPORT_FILE = "pr-plan.json";

/** What {@link postPlanReport} posts for. */
export interface PlanPostInput {
  forge: PrForge;
  /** The report directory the plan job wrote, `.chant/pr`. */
  dir: string;
  /** The pull request, from the forge's event. */
  pr: number;
  /** The pull request's head, from the forge's event: the commit the statuses go on. */
  head: string;
  /**
   * The commit the plan job checked out when it is not `head` (#5020): a
   * GitHub `pull_request` run's merge preview (`GITHUB_SHA`). A report, plan
   * note or run record for it counts as the head's.
   */
  planned?: string;
  env: string;
  member?: string;
  /** The plan status's context (#5003, a product plan's `statusContext`), in place of {@link prStatusContext}'s. */
  context?: string;
  /** Where a trace is read, with `{trace_id}`: the note links the trace the plan job named. Default {@link activeTraceUrl}'s. */
  traceUrl?: string;
  /** The plan job's own result (`needs.plan.result`). `failure` fails the status. */
  result?: string;
  /**
   * The scheduled Ops that stopped running (#4289), asked here since the plan
   * job held no token to ask with. It replaces any `overdue` in the report.
   */
  overdue?: () => Promise<PrOverdue[]>;
  /**
   * The control repo's entries and apply records (#4617), which mark the
   * report's cross-stack edges stale, current or unknown. Default: read
   * from the checkout `CHANT_CONTROL_DIR` names, when it names one.
   */
  controlFacts?: () => Promise<ControlEdgeFacts | undefined>;
  /**
   * The description check (#4629, `../ci-respond-run.ts`), run once the
   * note is posted, on the report's change set. Its finding is a comment of
   * its own; it never changes the status.
   */
  description?: (report: PrReport) => Promise<void>;
  /**
   * The target branch's commit the pull request's event names (#4628): the
   * note carries it in a hidden line, and {@link markStaleNotes} marks the
   * note stale once the branch has moved past it. Ignored unless a full sha.
   */
  baseTip?: string;
  /**
   * The job summary file (#4628), `GITHUB_STEP_SUMMARY` on GitHub and
   * Forgejo: the note, without its hidden lines, is added to it.
   */
  summaryFile?: string;
  /**
   * The words a product's plan note hand-off renders with (#4799). Default:
   * the JSON in `CHANT_PLAN_NOTE_WORDS`, which the generated note job sets
   * from the pipeline, never from the report.
   */
  noteWords?: PrPlanNoteWords;
  /**
   * Notices the note job's own lines wrote (#4931), each added under a
   * product's plan note hand-off's counts, after its own. Default: the
   * lines of the file `CHANT_PLAN_NOTE_NOTICES` names, which the generated
   * note job sets to a file outside the report the plan job handed on.
   */
  notices?: string[];
  /**
   * Keep the plan job's run record (#4899, ./pr-plan-record.ts), when it
   * wrote one into the hand-off: read as data, with `origin` naming the plan
   * job's run, and handed to `keep`, which appends it to the run ledger and
   * pushes. `keep` returns a warning to say, when there is one.
   */
  recordRun?: PlanRunRecorder;
  /**
   * The one argument a re-plan was narrowed to (#4963), such as a
   * terragucci root: when the report or the hand-off says the change
   * reaches nothing, the pull request gets a reply that the argument is not
   * affected, and the note and the status stay as they were. Ignored when
   * empty or not one plain word.
   */
  notAffected?: string;
  /**
   * The note's section for a change to the member's pipeline (#5324): the
   * folded spec's diff between `base` and `head`, or undefined when the
   * pipeline did not change. Default: {@link pipelineNoteSection} in the
   * job's checkout, which folds both commits' `.chant/pipeline.ts` and runs
   * nothing.
   */
  pipelineSection?: (base: string, head: string) => string | undefined;
  /**
   * The note's section for how each later stage reads the plan's change
   * risk (#5387), or undefined when no later stage sets `holds.risk`.
   * Default: {@link stageRiskNoteSection} in the job's checkout, which folds
   * the pipeline at `base` and runs nothing.
   */
  stageRiskSection?: (base: string, risk: ChangeRisk) => string | undefined;
  /**
   * Post a status per unit beside the plan's one (#5709), each as
   * {@link unitStatusContext}: a report's members, or a hand-off's
   * `unitStates`. The names are the change's, so one that is not plain is
   * left out with a warning, and past {@link UNIT_STATUS_LIMIT} the rest
   * are.
   */
  unitStatuses?: boolean;
}

/** The most unit statuses one plan posts (#5709): a forge keeps a bounded number a commit, and each is a call. */
export const UNIT_STATUS_LIMIT = 100;

/**
 * The status context of one unit of a plan (#5709): the plan's context, `:`
 * and the unit, such as `plywood/plan:shop-dev`. No plan's own context
 * holds a `:` after its stage, so a report cannot name a unit that reads as
 * another member's plan status.
 */
export function unitStatusContext(context: string, unit: string): string {
  return `${context}:${unit}`;
}

const UNIT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.\/@+=-]{0,199}$/;

/** The unit states a report gives (#5709): each member's plan, or its failure. */
function reportUnitStates(report: PrReport): PrPlanUnitState[] {
  return report.members.map((m) => {
    if (m.status === "plan-failed" || m.status === "failed" || m.status === "blocked") return { unit: m.member, state: "failure", description: m.error ? `failed to plan: ${m.error}` : "failed to plan" };
    const parts = (["create", "update", "replace", "delete"] as const).filter((k) => (m.counts?.[k] ?? 0) > 0).map((k) => `${m.counts[k]} to ${k}`);
    return { unit: m.member, state: "success", description: parts.length > 0 ? parts.join(", ") : "no changes" };
  });
}

/** Post the unit statuses (#5709), one call at a time. Each refusal is a warning: the plan's own status and note stand. */
async function postUnitStatuses(input: PlanPostInput, context: string, units: readonly PrPlanUnitState[], failedJob: boolean, warnings: string[]): Promise<void> {
  const named = new Map<string, PrPlanUnitState>();
  for (const u of units) {
    if (typeof u?.unit !== "string" || !UNIT_NAME.test(u.unit)) warnings.push("a unit of the plan has a name no status can carry, so it has no status of its own");
    else named.set(u.unit, u);
  }
  if (named.size > UNIT_STATUS_LIMIT) warnings.push(`the plan reaches ${named.size} units, and ${UNIT_STATUS_LIMIT} have a status of their own`);
  for (const u of [...named.values()].slice(0, UNIT_STATUS_LIMIT)) {
    // A plan job that failed says nothing good of any unit.
    const state = failedJob || u.state !== "success" ? (u.state === "pending" && !failedJob ? "pending" : "failure") : "success";
    const description = failedJob && u.state !== "failure" ? "the plan job failed" : String(u.description ?? "");
    try {
      await input.forge.setStatus(input.head, { context: unitStatusContext(context, u.unit), state, description: cut(description), ...(input.forge.runUrl ? { url: input.forge.runUrl } : {}) });
    } catch (err) {
      warnings.push(`could not set the ${unitStatusContext(context, u.unit)} status: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** How the note job keeps the plan job's run record (#4899). */
export interface PlanRunRecorder {
  /** The plan job's run, as the note job names it. */
  origin?: RunOrigin;
  keep(record: OpRunRecordInput): Promise<string | undefined>;
}

/** What {@link postPlanReport} did. */
export interface PlanPostResult {
  state: "success" | "failure" | "pending";
  description: string;
  /** Whether a note was posted. A refused or missing report posts none. */
  noted: boolean;
  /** Why the report was not used, when it was not. */
  refused?: string;
  /** The id of the plan job's run record kept on chant/lifecycle (#4899), when one was. */
  recorded?: string;
  warnings: string[];
}

const SHA = /^[0-9a-f]{40}$/;

/** Whether `sha` is the head a caller posts for, or the merge preview its plan job checked out for it (#5020). */
const isPlannedHead = (sha: string, input: Pick<PlanPostInput, "head" | "planned">): boolean => sha === input.head || (input.planned !== undefined && sha === input.planned);

/**
 * Read the plan report under `dir` and check it is the one the caller ran:
 * a plan report for the same pull request, head, environment and member.
 * Returns the report, or why it is not used.
 */
export function readPlanReport(input: Pick<PlanPostInput, "dir" | "pr" | "head" | "planned" | "env" | "member">): { report: PrReport } | { refused: string } {
  const file = join(input.dir, PR_PLAN_REPORT_FILE);
  if (!existsSync(file)) return { refused: "the plan job wrote no report" };
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, "utf-8"));
  } catch (err) {
    return { refused: `the plan report does not read: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { refused: "the plan report is not an object" };
  const r = doc as Record<string, unknown>;
  if (r.stage !== "plan") return { refused: `the report is not a plan report (stage ${JSON.stringify(r.stage)})` };
  if (r.pr !== input.pr) return { refused: `the report is for pull request ${JSON.stringify(r.pr)}, not ${input.pr}` };
  if (typeof r.head !== "string" || !SHA.test(r.head) || !isPlannedHead(r.head, input)) return { refused: `the report is for head ${JSON.stringify(r.head)}, not ${input.head}` };
  if (r.env !== input.env) return { refused: `the report is for environment ${JSON.stringify(r.env)}, not ${input.env}` };
  if ((r.member ?? undefined) !== input.member) return { refused: `the report is for member ${JSON.stringify(r.member ?? null)}, not ${JSON.stringify(input.member ?? null)}` };
  if (!Array.isArray(r.members) || !r.changeSet || typeof r.changeSet !== "object" || !r.selection || typeof r.selection !== "object" || !r.approval || typeof r.approval !== "object") {
    return { refused: "the plan report is missing its members, change set, selection or approval" };
  }
  return { report: doc as PrReport };
}

/**
 * The note for `report`, rendered here, with every `<!--` after the marker
 * line written as `&lt;!--`, so the note carries no hidden marker but its own.
 */
export function planNoteFor(report: PrReport, forge: Pick<PrForge, "kind" | "host">, marker: string, baseTip?: string, own?: string, trace?: string): string {
  // The trace's link, on a line of its own under the note, within the forge's limit.
  const traced = trace ? `\n[Trace](${trace})\n` : "";
  const note = renderPrNote(report, {
    limit: (forge.kind === "gitlab" ? GITLAB_NOTE_LIMIT : GITHUB_COMMENT_LIMIT) - (traced ? traced.length + 1 : 0),
    approver: forgePrincipalOf(forge.kind, forge.host, "<your-login>"),
  });
  const at = note.indexOf("\n");
  const said = (at < 0 ? "" : note.slice(at + 1)).split("<!--").join("&lt;!--");
  const rest = traced ? `${said}${said.endsWith("\n") ? "" : "\n"}${traced}` : said;
  // #4628: the tip line is written after the defusing, from the caller's sha, never the report's.
  const tip = baseTip && SHA.test(baseTip) ? `${rest.endsWith("\n") ? "" : "\n"}${prNoteTipMarker(baseTip)}\n` : "";
  // #4963: the product's own line, already checked, under chant's marker.
  return `${marker}\n${own ? `${own}\n` : ""}${rest}${tip}`;
}

/**
 * The product's hidden line for a report or a hand-off (#4931, #4963): from
 * the pipeline's `productMarker` and the file's `marker`, checked against
 * {@link PRODUCT_MARKER_BODY}. Undefined when either is missing or the
 * marker is not plain words.
 */
function productLineOf(name: string | undefined, marker: unknown): string | undefined {
  if (name === undefined || !PRODUCT_MARKER_NAME.test(name) || typeof marker !== "string" || marker.length > PRODUCT_MARKER_LIMIT) return undefined;
  if (marker !== "" && !PRODUCT_MARKER_BODY.test(marker)) return undefined;
  return productMarkerLine(name, marker);
}

/**
 * The link to the plan's trace: this job's own template over the id the plan
 * job named, or undefined. The plan job runs the change's code, so its id
 * counts only as 32 lowercase hex characters, and an address of its own never does.
 */
function traceLinkOf(input: Pick<PlanPostInput, "traceUrl">, trace: unknown): string | undefined {
  if (typeof trace !== "string" || !/^[0-9a-f]{32}$/.test(trace) || /^0+$/.test(trace)) return undefined;
  return traceLink(input.traceUrl ?? activeTraceUrl(), trace)?.replaceAll("(", "%28").replaceAll(")", "%29");
}

/** The one plain word a re-plan was narrowed to (#4963), or undefined. */
function narrowedTo(input: Pick<PlanPostInput, "notAffected">): string | undefined {
  const a = input.notAffected?.trim();
  // #4984: a word that starts with `-` is a flag, never the argument a re-plan was narrowed to.
  return a && /^[A-Za-z0-9_.\/@+=,:][A-Za-z0-9_.\/@+=,:-]*$/.test(a) ? a : undefined;
}

/**
 * The reply for a re-plan narrowed to an argument the change does not
 * reach (#4963), in place of the note and the status, as terragucci's
 * plan-note job replied (plan-note.ts).
 */
async function replyNotAffected(input: PlanPostInput, argument: string, state: PlanPostResult["state"], warnings: string[]): Promise<PlanPostResult> {
  const description = `${argument} is not affected by this pull request, so nothing was planned.`;
  try {
    await input.forge.addComment(input.pr, `${activeProductWords().product}: ${description}`);
  } catch (err) {
    warnings.push(`could not reply on #${input.pr}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const recorded = await keepRunRecord(input, warnings);
  return { state, description: cut(description), noted: false, ...(recorded ? { recorded } : {}), warnings };
}

/** The hidden line a note carries with the target branch's commit it was posted against (#4628). */
export function prNoteTipMarker(sha: string): string {
  return `<!-- chant-pr-tip:${sha} -->`;
}

/** The hidden line a note marked stale carries, with the commit it was marked at (#4628). */
export function prNoteStaleMarker(sha: string): string {
  return `<!-- chant-pr-stale:${sha} -->`;
}

/**
 * The hidden line a note keeps its plan's subject in (#4972): base64url of
 * the subject's JSON, `{ id }` alone when its parts would make the line
 * longer than {@link PLAN_SUBJECT_LIMIT}. Undefined when even that is.
 */
export function prNoteSubjectMarker(subject: PrPlanSubject): string | undefined {
  const line = (s: PrPlanSubject) => `<!-- chant-pr-subject:${Buffer.from(JSON.stringify(s), "utf8").toString("base64url")} -->`;
  const full = line(subject);
  if (full.length <= PLAN_SUBJECT_LIMIT) return full;
  const bare = line({ id: subject.id });
  return bare.length <= PLAN_SUBJECT_LIMIT ? bare : undefined;
}

const SUBJECT_LINE = /^<!-- chant-pr-subject:([A-Za-z0-9_-]+) -->$/m;

/**
 * The subject a note kept (#4972), checked again: the line was chant's, but
 * what it holds came from an earlier plan job. Undefined when there is none.
 */
export function subjectInNote(body: string): PrPlanSubject | undefined {
  const m = SUBJECT_LINE.exec(body.replace(/\r\n/g, "\n"));
  if (!m?.[1] || m[1].length > PLAN_SUBJECT_LIMIT) return undefined;
  try {
    const s = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8")) as unknown;
    return planSubjectProblem(s) === undefined ? (s as PrPlanSubject) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The line saying what changed since the previous note (#4972): the
 * previous note of the same environment and member is read with the job's
 * token, and its kept subject compared with the hand-off's. Undefined when
 * there is no previous note, it kept no subject, or the id is the same. A
 * forge that refuses the read is a warning.
 */
async function sinceLastOf(input: PlanPostInput, subject: PrPlanSubject, words: PrPlanNoteWords | undefined, warnings: string[]): Promise<string | undefined> {
  let found: { body: string } | undefined;
  try {
    found = await input.forge.findComment(input.pr, prNoteMarker(input.env, input.member));
  } catch (err) {
    warnings.push(`could not read the previous note on #${input.pr}, so the note does not say what changed since it: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
  const previous = found ? subjectInNote(found.body) : undefined;
  return previous ? sinceLastLine(previous, subject, words ?? {}) : undefined;
}

const TIP_LINE = /<!-- chant-pr-tip:([0-9a-f]{40}) -->/;
const STALE_LINE = /<!-- chant-pr-stale:([0-9a-f]{40}) -->/;
const STALE_PREFIX = "> Stale: ";

/** The note as the job summary shows it (#4628): the hidden lines dropped. */
export function planNoteSummary(note: string): string {
  return note
    .split("\n")
    .filter((l) => !/^<!-- chant-pr[-:]/.test(l.trim()))
    .join("\n")
    .replace(/^\n+/, "");
}

const cut = (text: string, max = 140): string => (text.length > max ? `${text.slice(0, max - 3)}...` : text);

/**
 * Post the status and the note for the plan report under `input.dir`. A
 * forge that refuses a call is a warning. A report that is missing or not
 * the caller's sets a failed status and posts no note.
 */
export async function postPlanReport(input: PlanPostInput): Promise<PlanPostResult> {
  // #4799: a product's plan verb wrote its plan note hand-off in place of pr-plan's report.
  if (!existsSync(join(input.dir, PR_PLAN_REPORT_FILE)) && existsSync(join(input.dir, PR_PLAN_NOTE_FILE))) return postPlanNoteHandoff(input);
  const warnings: string[] = [];
  const context = input.context ?? prStatusContext("plan", input.member);
  const read = readPlanReport(input);
  const failedJob = input.result === "failure" || input.result === "cancelled";
  let state: PlanPostResult["state"];
  let description: string;
  let note: string | undefined;
  let refused: string | undefined;
  if ("refused" in read) {
    refused = read.refused;
    state = "failure";
    description = cut(read.refused);
  } else {
    let report = read.report;
    // #4963: a re-plan narrowed to an argument the change does not reach.
    const narrowed = narrowedTo(input);
    if (narrowed && report.status === "nothing" && !failedJob) return replyNotAffected(input, narrowed, "success", warnings);
    if (input.overdue) {
      const { overdue: _forged, ...rest } = report;
      const found = await input.overdue().catch(() => [] as PrOverdue[]);
      report = (found.length > 0 ? { ...rest, overdue: found } : rest) as PrReport;
    }
    // #4617: the marks come from the control repo, read here; the plan job's never show.
    if (report.crossStackEdges?.length) {
      const facts = await (input.controlFacts ?? (() => controlEdgeFactsFromEnv()))().catch(() => undefined);
      report = remarkCrossStackEdges(report, facts);
    }
    try {
      state = prStatusState(report);
      description = prStatusDescription(report);
      // A member the change does not reach has nothing to say on the pull request (as pr-plan's own publish).
      // #4963: the report's own `marker`, under the pipeline's productMarker, as a hand-off's.
      const own = productLineOf((input.noteWords ?? noteWordsFromEnv())?.productMarker, (read.report as { marker?: unknown }).marker);
      if (!(input.member && report.status === "nothing" && !report.overdue?.length && !report.migrations?.length)) note = planNoteFor(report, input.forge, prNoteMarker(input.env, input.member), input.baseTip, own, traceLinkOf(input, (read.report as { trace?: unknown }).trace));
      // #5324: a change to the pipeline shows its folded spec's diff.
      if (note !== undefined) note = withPipelineSection(note, input, report.base, input.head, report.risk);
    } catch (err) {
      refused = `the plan report does not render: ${err instanceof Error ? err.message : String(err)}`;
      state = "failure";
      description = cut(refused);
      note = undefined;
    }
    if (failedJob && state !== "failure") {
      state = "failure";
      description = cut(`the plan job failed; ${description}`);
    }
  }
  note = await postOutcome(input, context, state, description, note, refused, warnings);
  if (input.unitStatuses && "report" in read && !refused) await postUnitStatuses(input, context, reportUnitStates(read.report), failedJob, warnings);
  if (input.description && "report" in read && !failedJob) {
    try {
      await input.description(read.report);
    } catch (err) {
      warnings.push(`the description check did not run: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const recorded = await keepRunRecord(input, warnings);
  return { state, description: cut(description), noted: note !== undefined, ...(refused ? { refused } : {}), ...(recorded ? { recorded } : {}), warnings };
}

/**
 * Keep the plan job's run record on chant/lifecycle (#4899), with
 * `input.recordRun`. A record that is missing, refused or not kept is a
 * warning: the note and the status stand. Returns the record's id once kept.
 */
async function keepRunRecord(input: PlanPostInput, warnings: string[]): Promise<string | undefined> {
  if (!input.recordRun) return undefined;
  const read = readPlanRunRecord(input.dir, {
    env: input.env,
    head: input.head,
    ...(input.planned ? { planned: input.planned } : {}),
    ...(input.member ? { target: input.member } : {}),
    ...(input.result ? { result: input.result } : {}),
    ...(input.recordRun.origin ? { origin: input.recordRun.origin } : {}),
  });
  if (!read) {
    warnings.push("the plan job wrote no run record, so none is kept");
    return undefined;
  }
  if ("refused" in read) {
    warnings.push(`the plan job's run record was not kept: ${read.refused}`);
    return undefined;
  }
  try {
    const said = await input.recordRun.keep(read.record);
    if (said) warnings.push(said);
    return read.record.id;
  } catch (err) {
    warnings.push(`the plan job's run record was not kept on chant/lifecycle: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

/**
 * Set the plan status, post the note when there is one, and add it to the
 * job summary (#4295, #4628). Returns the note, or undefined when posting
 * it failed.
 */
async function postOutcome(
  input: PlanPostInput,
  context: string,
  state: PlanPostResult["state"],
  description: string,
  note: string | undefined,
  refused: string | undefined,
  warnings: string[],
): Promise<string | undefined> {
  try {
    await input.forge.setStatus(input.head, { context, state, description: cut(description), ...(input.forge.runUrl ? { url: input.forge.runUrl } : {}) });
  } catch (err) {
    warnings.push(`could not set the ${context} status: ${err instanceof Error ? err.message : String(err)}`);
  }
  // #4870: the checks the note job signed evidence for, when it signed any.
  const evidence = note !== undefined ? checkEvidenceNoteLine(input.dir) : undefined;
  if (note !== undefined && evidence) note = `${note}${note.endsWith("\n") ? "" : "\n"}\n${evidence}\n`;
  if (note !== undefined) {
    try {
      await upsertPlanNote(input.forge, input.pr, prNoteMarker(input.env, input.member), note);
    } catch (err) {
      warnings.push(`could not post the note on #${input.pr}: ${err instanceof Error ? err.message : String(err)}`);
      note = undefined;
    }
  }
  // #4628: the note in the job summary, on a forge that keeps one.
  if (input.summaryFile && (note !== undefined || refused !== undefined)) {
    try {
      appendFileSync(input.summaryFile, `${note !== undefined ? planNoteSummary(note) : `${context}: ${description}\n`}\n`);
    } catch (err) {
      warnings.push(`could not write the job summary: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return note;
}

/**
 * Read a product's plan note hand-off under `dir` (#4799) and check it is the
 * one the caller ran, as {@link readPlanReport} checks a report.
 */
export function readPlanNoteHandoff(input: Pick<PlanPostInput, "dir" | "pr" | "head" | "planned" | "env" | "member">): { handoff: PrPlanNoteHandoff | PrPlanBodyHandoff } | { refused: string } {
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(join(input.dir, PR_PLAN_NOTE_FILE), "utf-8"));
  } catch (err) {
    return { refused: `the plan note does not read: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return { refused: "the plan note is not an object" };
  const r = doc as Record<string, unknown>;
  if (r.kind !== "plan-note-handoff") return { refused: `the file is not a plan note hand-off (kind ${JSON.stringify(r.kind)})` };
  if (r.contract !== PR_PLAN_NOTE_CONTRACT) return { refused: `the plan note follows contract ${JSON.stringify(r.contract)}, and this chant reads ${PR_PLAN_NOTE_CONTRACT}` };
  if (r.pr !== input.pr) return { refused: `the plan note is for pull request ${JSON.stringify(r.pr)}, not ${input.pr}` };
  if (typeof r.head !== "string" || !SHA.test(r.head) || !isPlannedHead(r.head, input)) return { refused: `the plan note is for head ${JSON.stringify(r.head)}, not ${input.head}` };
  if (r.env !== input.env) return { refused: `the plan note is for environment ${JSON.stringify(r.env)}, not ${input.env}` };
  if ((r.member ?? undefined) !== input.member) return { refused: `the plan note is for ${JSON.stringify(r.member ?? null)}, not ${JSON.stringify(input.member ?? null)}` };
  if (r.state !== "success" && r.state !== "failure" && r.state !== "pending") return { refused: `the plan note's state ${JSON.stringify(r.state)} is not success, failure or pending` };
  if (typeof r.description !== "string") return { refused: "the plan note has no description" };
  // #4963: the product's own text in place of a plan note.
  if (r.body !== undefined) {
    if (r.note !== undefined) return { refused: "the plan note gives both a note and a body; give one" };
    if (typeof r.body !== "string" || r.body.length > PLAN_BODY_LIMIT) return { refused: `the plan note's body is not text of at most ${PLAN_BODY_LIMIT} characters` };
  } else if (!isPlanNote(r.note) || r.note.head !== r.head || !Array.isArray(r.note.waves) || !Array.isArray(r.note.groups) || !Array.isArray(r.note.named)) {
    return { refused: "the plan note's note is not a plan note for its head" };
  }
  // #4931: the product's hidden line is the change's too, so it holds only plain words.
  if (r.marker !== undefined && (typeof r.marker !== "string" || r.marker.length > PRODUCT_MARKER_LIMIT || (r.marker !== "" && !PRODUCT_MARKER_BODY.test(r.marker)))) {
    return { refused: `the plan note's marker is not words of letters, digits and _.,/@+=:- of at most ${PRODUCT_MARKER_LIMIT} characters` };
  }
  // #4972: the subject is kept in the note and said back in a later one, so it holds only plain words too.
  const subjectProblem = r.subject !== undefined ? planSubjectProblem(r.subject) : undefined;
  if (subjectProblem) return { refused: `the plan note's subject ${subjectProblem}` };
  // #5709: the unit states are the change's too; each name is checked as it is posted.
  if (r.unitStates !== undefined && (!Array.isArray(r.unitStates) || r.unitStates.some((u) => !u || typeof u !== "object" || !["success", "failure", "pending"].includes((u as { state?: string }).state ?? "")))) {
    return { refused: "the plan note's unitStates are not units with a state of success, failure or pending" };
  }
  return { handoff: doc as PrPlanNoteHandoff | PrPlanBodyHandoff };
}

/**
 * The note for a hand-off of the product's own text (#4963): chant's
 * marker, the product's line, the body with every `<!--` defused, the
 * notices as quoted lines under it, the tip line, cut to the forge's limit.
 */
export function planBodyHandoffNote(handoff: PrPlanBodyHandoff, forge: Pick<PrForge, "kind">, marker: string, noteWords?: PrPlanNoteWords, baseTip?: string, notices: readonly string[] = [], trace?: string): string {
  const limit = forge.kind === "gitlab" ? GITLAB_NOTE_LIMIT : GITHUB_COMMENT_LIMIT;
  const line = productLineOf(noteWords?.productMarker, handoff.marker);
  const head = `${marker}\n${line ? `${line}\n` : ""}`;
  const said = `${notices.length > 0 ? `\n${notices.map((n) => `> ${n.split("<!--").join("&lt;!--")}`).join("\n")}\n` : ""}${trace ? `\n[Trace](${trace})\n` : ""}`;
  const tip = baseTip && SHA.test(baseTip) ? `${prNoteTipMarker(baseTip)}\n` : "";
  // #4972: the subject, kept for the next note to compare with.
  const kept = handoff.subject ? prNoteSubjectMarker(handoff.subject) : undefined;
  const subject = kept ? `${kept}\n` : "";
  const body = handoff.body.split("<!--").join("&lt;!--").replace(/\n*$/, "\n");
  return `${head}${fitNote(body, { limit: Math.max(0, limit - head.length - said.length - tip.length - subject.length) })}${said}${tip}${subject}`;
}

/** The notices in the file `CHANT_PLAN_NOTE_NOTICES` names (#4931), one a line, or none when unset or unreadable. */
export function noticesFromEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const file = env.CHANT_PLAN_NOTE_NOTICES;
  if (!file || !existsSync(file)) return [];
  try {
    return readFileSync(file, "utf-8").split("\n").map((l) => l.trim()).filter((l) => l !== "");
  } catch {
    return [];
  }
}

/** The note words from `CHANT_PLAN_NOTE_WORDS` (#4799), or undefined when unset or not an object. */
function noteWordsFromEnv(): PrPlanNoteWords | undefined {
  const raw = process.env.CHANT_PLAN_NOTE_WORDS;
  if (!raw) return undefined;
  try {
    const w = JSON.parse(raw) as unknown;
    return w && typeof w === "object" && !Array.isArray(w) ? (w as PrPlanNoteWords) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The note for a product's plan note hand-off (#4799): rendered here with
 * the pipeline's note words, every `<!--` after the marker line defused as
 * {@link planNoteFor} does, except the waves marker chant itself rendered
 * from the note's waves, which the product reads back.
 */
export function planNoteHandoffNote(handoff: PrPlanNoteHandoff, forge: Pick<PrForge, "kind">, marker: string, noteWords?: PrPlanNoteWords, baseTip?: string): string {
  const words = activeProductWords();
  // #4972: the subject, kept for the next note to compare with, within the forge's limit.
  const kept = handoff.subject ? prNoteSubjectMarker(handoff.subject) : undefined;
  const limit = (forge.kind === "gitlab" ? GITLAB_NOTE_LIMIT : GITHUB_COMMENT_LIMIT) - (kept ? kept.length + 1 : 0);
  const rendered = renderPlanNote(handoff.note, { limit, words, ...(noteWords ? { note: noteWords } : {}) });
  let body = rendered.split("<!--").join("&lt;!--");
  const n = handoff.note;
  const previews = n.previews ?? [];
  const waves = planNoteMarker(noteWords?.marker ?? `${words.product}:waves`, { head: n.head, waves: n.waves.map((x) => ({ number: x.number, digest: x.digest ?? null, waits: x.waits === true })), ...(previews.length ? { previews } : {}) });
  body = body.replace(`&lt;!--${waves.slice(4)}`, waves);
  const tip = baseTip && SHA.test(baseTip) ? `${body.endsWith("\n") ? "" : "\n"}${prNoteTipMarker(baseTip)}\n` : "";
  // #4931: the product's own line, from the pipeline's name and the hand-off's checked body, under chant's marker.
  const name = noteWords?.productMarker;
  const own = name !== undefined && PRODUCT_MARKER_NAME.test(name) && handoff.marker !== undefined ? `${productMarkerLine(name, handoff.marker)}\n` : "";
  const subject = kept ? `${body.endsWith("\n") || tip ? "" : "\n"}${kept}\n` : "";
  return `${marker}\n${own}${body}${tip}${subject}`;
}

/** {@link postPlanReport} for a product's plan note hand-off (#4799). */
async function postPlanNoteHandoff(input: PlanPostInput): Promise<PlanPostResult> {
  const warnings: string[] = [];
  const context = input.context ?? prStatusContext("plan", input.member);
  const read = readPlanNoteHandoff(input);
  const failedJob = input.result === "failure" || input.result === "cancelled";
  let state: PlanPostResult["state"];
  let description: string;
  let note: string | undefined;
  let refused: string | undefined;
  if ("refused" in read) {
    refused = read.refused;
    state = "failure";
    description = cut(read.refused);
  } else {
    state = read.handoff.state;
    description = read.handoff.description;
    const h = read.handoff;
    // #4963: a re-plan narrowed to an argument the change does not reach.
    const narrowed = narrowedTo(input);
    if (narrowed && "note" in h && h.note.nothing === true && !failedJob) return replyNotAffected(input, narrowed, state, warnings);
    // #4931: the overdue Ops (#4289), asked here with the job's token, and the note job's own notices, under the counts.
    const given = "note" in h ? (h.note.notices ?? []) : [];
    // An Op the product's own notices already call overdue is not said twice.
    const overdue = input.overdue ? (await input.overdue().catch(() => [] as PrOverdue[])).filter((o) => !given.some((g) => g.includes(`\`${o.op}\``) && g.includes("overdue"))).map((o) => o.message) : [];
    const noteWords = input.noteWords ?? noteWordsFromEnv();
    // #4972: what changed since the previous note, from the subject it kept, read here with the job's token.
    const since = h.subject ? await sinceLastOf(input, h.subject, noteWords, warnings) : undefined;
    const added = [...(since ? [since] : []), ...overdue, ...(input.notices ?? noticesFromEnv())].filter((n, i, all) => !given.includes(n) && all.indexOf(n) === i);
    // The trace's link: beside the full report's in a note, under a product's own text.
    const trace = traceLinkOf(input, h.trace);
    try {
      note = "note" in h
        ? planNoteHandoffNote({ ...h, note: { ...h.note, ...(added.length > 0 ? { notices: [...given, ...added] } : {}), ...(trace ? { links: { ...h.note.links, trace } } : {}) } }, input.forge, prNoteMarker(input.env, input.member), noteWords, input.baseTip)
        : planBodyHandoffNote(h, input.forge, prNoteMarker(input.env, input.member), noteWords, input.baseTip, added, trace);
      // #5324: a change to the pipeline shows its folded spec's diff, measured from where the pull request left the target branch.
      const base = input.baseTip && SHA.test(input.baseTip) ? mergeBaseOf(input.baseTip, input.head) : undefined;
      if (note !== undefined && base) note = withPipelineSection(note, input, base, input.head, "note" in h ? h.note.risk : undefined);
    } catch (err) {
      refused = `the plan note does not render: ${err instanceof Error ? err.message : String(err)}`;
      state = "failure";
      description = cut(refused);
    }
    if (failedJob && state !== "failure") {
      state = "failure";
      description = cut(`the plan job failed; ${description}`);
    }
  }
  note = await postOutcome(input, context, state, description, note, refused, warnings);
  if (input.unitStatuses && "handoff" in read && !refused) await postUnitStatuses(input, context, read.handoff.unitStates ?? [], failedJob, warnings);
  // #5709: the check asks about a report's change set, which a hand-off does not carry.
  if (input.description) warnings.push("the description check reads a plan report, and the plan verb handed on a plan note, so it did not run");
  const recorded = await keepRunRecord(input, warnings);
  return { state, description: cut(description), noted: note !== undefined, ...(refused ? { refused } : {}), ...(recorded ? { recorded } : {}), warnings };
}

/**
 * Post the plan note, or update it. Under a product's words that carry
 * `adoptMarkers` (#4550), a pull request with no chant note yet but a note the
 * product posted before it moved onto chant's pipeline gets that note
 * updated, with the old marker kept at its end, so the pull request keeps one
 * note across the switch.
 */
export async function upsertPlanNote(forge: Pick<PrForge, "upsertNote" | "findComment" | "upsertComment">, pr: number, marker: string, note: string, words: CiProductWords = activeProductWords()): Promise<void> {
  if (words.adoptMarkers.length > 0 && !(await forge.findComment(pr, marker))) {
    for (const old of words.adoptMarkers) {
      if (!(await forge.findComment(pr, old, { match: "anywhere" }))) continue;
      await forge.upsertComment(pr, old, `${note}${note.endsWith("\n") ? "" : "\n"}${old}\n`, { match: "anywhere" });
      return;
    }
  }
  await forge.upsertNote(pr, marker, note);
}

/** What {@link postOpenPlanReports} posts for. */
export interface OpenPlanPostInput {
  /** A GitLab client with {@link PrForge.mergeRequestJobs}, {@link PrForge.jobArtifact} and {@link PrForge.statusUrl}. */
  forge: PrForge;
  /** The branch the merge requests merge into: the pipeline's own. */
  branch: string;
  /** The plan job's name in the merge request pipeline: `plan`, or `<member>-plan`. */
  job: string;
  /** The report directory from the repository root, as the plan job kept it as its artifact. */
  artifactDir: string;
  env: string;
  member?: string;
  /** The plan status's context (#5003), in place of {@link prStatusContext}'s. */
  context?: string;
  overdue?: () => Promise<PrOverdue[]>;
  /** The description check, as {@link PlanPostInput.description}. */
  description?: (report: PrReport) => Promise<void>;
  /** The target branch's commit this pipeline runs at (#4628), for each note's tip line. */
  baseTip?: string;
  /**
   * Keep each plan job's run record (#4899) from its artifacts, the job
   * named as its run origin's `jobId`. `repo` is the project's path.
   */
  recordRun?: { repo?: string; keep: PlanRunRecorder["keep"] };
  /**
   * Where the signing job of this pipeline kept each merge request's
   * `evidence.json` (#4914), `<dir>/<iid>/evidence.json`: the note of a
   * merge request whose file names its head ends with the checks line.
   */
  evidenceDir?: string;
  /** A status per unit beside the plan's one (#5709), as {@link PlanPostInput.unitStatuses}. */
  unitStatuses?: boolean;
}

/** What {@link postOpenPlanReports} did for one merge request. */
export interface OpenPlanPost {
  pr: number;
  head: string;
  /** What was posted, or why nothing was: the plan job has not settled, or its result is already posted. */
  posted?: PlanPostResult;
  skipped?: string;
}

/**
 * Post the plan note and status of every open merge request into `branch`
 * whose plan job settled (#4328), from a pipeline of `branch`. GitLab says
 * which merge requests are open, their heads, and their newest pipeline's
 * plan job; the report is the one file `pr-plan.json` of that job's
 * artifacts, read as data as {@link postPlanReport} reads any. The status
 * links to the plan job, and a status that already links to it is the
 * job's result posted, so a job is posted for once. The overdue check runs
 * once for every merge request.
 */
export async function postOpenPlanReports(input: OpenPlanPostInput): Promise<{ posts: OpenPlanPost[]; warnings: string[] }> {
  const { forge } = input;
  if (!forge.mergeRequestJobs || !forge.jobArtifact || !forge.statusUrl) {
    throw new Error(`pr-post --open reads the plan jobs of open merge requests, which ${forge.kind} cannot say; it is for GitLab`);
  }
  const context = input.context ?? prStatusContext("plan", input.member);
  const warnings: string[] = [];
  let overdue: Promise<PrOverdue[]> | undefined;
  const overdueOnce = input.overdue ? () => (overdue ??= input.overdue!()) : undefined;
  const posts: OpenPlanPost[] = [];
  for (const job of await forge.mergeRequestJobs(input.branch, input.job)) {
    const settled = job.status === "success" ? "success" : job.status === "failed" ? "failure" : job.status === "canceled" ? "cancelled" : undefined;
    if (!settled) {
      posts.push({ pr: job.pr, head: job.head, skipped: `the plan job is ${job.status}` });
      continue;
    }
    try {
      if (job.url && (await forge.statusUrl(job.head, context)) === job.url) {
        posts.push({ pr: job.pr, head: job.head, skipped: "this plan job's result is already posted" });
        continue;
      }
      const dir = mkdtempSync(join(tmpdir(), "chant-pr-post-"));
      try {
        const text = await forge.jobArtifact(job.id, `${input.artifactDir.replace(/\/+$/, "")}/${PR_PLAN_REPORT_FILE}`);
        if (text !== undefined) writeFileSync(join(dir, PR_PLAN_REPORT_FILE), text);
        // #4799: a product's plan verb writes its plan note hand-off in place of the report.
        const handoff = text === undefined ? await forge.jobArtifact(job.id, `${input.artifactDir.replace(/\/+$/, "")}/${PR_PLAN_NOTE_FILE}`) : undefined;
        if (handoff !== undefined) writeFileSync(join(dir, PR_PLAN_NOTE_FILE), handoff);
        // #4899: the plan job's run record, kept with its note.
        const runRecord = input.recordRun ? await forge.jobArtifact(job.id, `${input.artifactDir.replace(/\/+$/, "")}/${PLAN_RUN_RECORD_FILE}`) : undefined;
        if (runRecord !== undefined) writeFileSync(join(dir, PLAN_RUN_RECORD_FILE), runRecord);
        // #4914: what the signing job signed for this head, which the note's checks line says.
        const evidence = input.evidenceDir ? openEvidenceFor(input.evidenceDir, job.pr, job.head) : undefined;
        if (evidence !== undefined) writeFileSync(join(dir, CHECK_EVIDENCE_FILE), evidence);
        const posted = await postPlanReport({
          // The status links to the plan job it reports on, which is how the next run knows it is posted.
          forge: job.url ? { ...forge, runUrl: job.url } : forge,
          dir,
          pr: job.pr,
          head: job.head,
          env: input.env,
          ...(input.member ? { member: input.member } : {}),
          ...(input.context ? { context: input.context } : {}),
          ...(input.unitStatuses ? { unitStatuses: true } : {}),
          result: settled,
          ...(overdueOnce ? { overdue: overdueOnce } : {}),
          ...(input.description ? { description: input.description } : {}),
          ...(input.baseTip ? { baseTip: input.baseTip } : {}),
          ...(input.recordRun
            ? { recordRun: { origin: { forge: "gitlab", ...(input.recordRun.repo ? { repo: input.recordRun.repo } : {}), ...(job.url ? { url: job.url } : {}), jobId: String(job.id) }, keep: input.recordRun.keep } }
            : {}),
        });
        posts.push({ pr: job.pr, head: job.head, posted });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    } catch (err) {
      warnings.push(`!${job.pr}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { posts, warnings };
}

/** What {@link markStaleNotes} marks. */
export interface StaleMarkInput {
  /** A client that lists open pull requests ({@link PrForge.openPullRequests}). */
  forge: PrForge;
  /** The target branch that moved. */
  branch: string;
  /** Its commit now: the push's. */
  tip: string;
  env: string;
  member?: string;
  /** The plan status's context (#5003), which goes back to pending, in place of {@link prStatusContext}'s. */
  context?: string;
  /** The pipeline answers the plan comment (`--preview-comment`), so the stale line names it. */
  previewComment?: boolean;
  words?: CiProductWords;
}

/** What {@link markStaleNotes} did for one pull request. */
export interface StaleMark {
  pr: number;
  /** Marked stale, and its status set back to pending. */
  marked?: boolean;
  /** Why it was left alone. */
  skipped?: string;
}

/**
 * Mark stale each open pull request's note into `branch` that was posted
 * against another commit than `tip` (#4628): a line after the marker says
 * the branch moved and names the comment that previews again (or a push,
 * when the pipeline answers no plan comment), and the plan status on the
 * pull request's head goes back to pending. A note with no tip line (posted
 * before #4628), one at `tip`, or one already marked at `tip` is left alone.
 * A forge that refuses one pull request is a warning, and the others go on.
 */
export async function markStaleNotes(input: StaleMarkInput): Promise<{ marks: StaleMark[]; warnings: string[] }> {
  const { forge } = input;
  if (!SHA.test(input.tip)) throw new Error(`the target branch's commit is a full sha, not ${JSON.stringify(input.tip)}`);
  if (!forge.openPullRequests) throw new Error(`marking notes stale lists the open pull requests into ${input.branch}, which this ${forge.kind} client cannot`);
  const words = input.words ?? activeProductWords();
  const marker = prNoteMarker(input.env, input.member);
  const context = input.context ?? prStatusContext("plan", input.member, words);
  const comment = input.previewComment ? commentLine(words, "plan") : undefined;
  const verb = words.verbs.plan[0];
  const again = comment ? `comment \`${comment}\` to ${verb} again` : `push a commit to ${verb} again`;
  const marks: StaleMark[] = [];
  const warnings: string[] = [];
  for (const pr of await forge.openPullRequests(input.branch)) {
    try {
      const found = await forge.findComment(pr.number, marker);
      if (!found) {
        marks.push({ pr: pr.number, skipped: "no note" });
        continue;
      }
      const planned = TIP_LINE.exec(found.body)?.[1];
      if (!planned) {
        marks.push({ pr: pr.number, skipped: "the note names no target branch commit" });
        continue;
      }
      if (planned === input.tip) {
        marks.push({ pr: pr.number, skipped: "the note is current" });
        continue;
      }
      if (STALE_LINE.exec(found.body)?.[1] === input.tip) {
        marks.push({ pr: pr.number, skipped: "already marked" });
        continue;
      }
      const lines = found.body.split("\n");
      const head = lines[0] === marker ? 1 : 0;
      const kept = lines.slice(head).filter((l) => !l.startsWith(STALE_PREFIX) && !STALE_LINE.test(l));
      while (kept[0] === "") kept.shift();
      const line = `${STALE_PREFIX}${input.branch} moved to \`${input.tip.slice(0, 12)}\` since this ${verb} was posted against \`${planned.slice(0, 12)}\`, so it may no longer show what the merge does; ${again}.`;
      await forge.upsertNote(pr.number, marker, [marker, line, prNoteStaleMarker(input.tip), "", ...kept].join("\n"));
      try {
        await forge.setStatus(pr.headSha, { context, state: "pending", description: cut(`stale: ${input.branch} moved; ${again.replace(/`/g, "")}`) });
      } catch (err) {
        warnings.push(`#${pr.number}: could not set the ${context} status back to pending: ${err instanceof Error ? err.message : String(err)}`);
      }
      marks.push({ pr: pr.number, marked: true });
    } catch (err) {
      warnings.push(`#${pr.number}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { marks, warnings };
}
