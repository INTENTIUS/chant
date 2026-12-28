/**
 * The pipelines a root GitLab file admits for the files it includes.
 *
 * GitLab reads one root file, and its `workflow: rules` decide whether a
 * pipeline is created at all, for the jobs of every included file too. A job
 * whose own rule matches never runs when the root's rules match nothing, so
 * the root names each pipeline an included file is started by: the exact
 * condition of the job, never a whole pipeline source.
 */
import { GITLAB_NOTE_COMMANDS_VAR, GITLAB_PLAN_NOTES_VAR } from "@intentius/chant/components/pr-pipeline";
import { OP_WAVES_APPROVAL_STATUS_VAR } from "@intentius/chant/op/op-waves";
import { parseYAMLDocument } from "@intentius/chant/yaml";
import { GITLAB_REVIEW_NOTES_VAR } from "./review-jobs";

/** The variable that names the scheduled Op a pipeline runs. */
const SCHEDULED_OP_VAR = "CHANT_SCHEDULED_OP";

/** The schedule that posts each open merge request's approval status. */
export const GITLAB_APPROVAL_STATUS_RULE = `$CI_PIPELINE_SOURCE == "schedule" && $${OP_WAVES_APPROVAL_STATUS_VAR} == "1"`;

const SCHEDULE_VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SCHEDULE_VALUE = /^[A-Za-z0-9_.-]+$/;

/** The note poll's schedule:the variable and the value it sets. */
export interface GitlabNoteSchedule {
  variable: string;
  value: string;
}

/**
 * The end of a scheduled job's rule that keeps it out of the note poll's
 * schedule: ` && $CHANT_NOTE_COMMANDS != "1"`, or the variable and value of
 * the product's own poll (`noteCommandsJob.schedule`). GitLab gives a
 * schedule's variables to every job of its pipeline, so a token set on that
 * schedule reaches the poll job alone. GitLab reads an unset variable as
 * different from any value, so every other schedule still starts the job.
 */
export function gitlabNotNotePoll(schedule: GitlabNoteSchedule = { variable: GITLAB_NOTE_COMMANDS_VAR, value: "1" }): string {
  if (!SCHEDULE_VARIABLE.test(schedule.variable) || !SCHEDULE_VALUE.test(schedule.value)) {
    throw new Error(`the note poll's schedule ${JSON.stringify(schedule)} is a variable name and a value of letters, digits, _, . and -, such as { variable: "TERRAGUCCI_SCHEDULE", value: "comments" }`);
  }
  return ` && $${schedule.variable} != "${schedule.value}"`;
}

/**
 * The rule of a job that a plain schedule starts (a waves pipeline's resume,
 * a promotion's recheck): a schedule that names no other job. The note poll,
 * the plan notes, the approval statuses, the review notes and a scheduled Op
 * each have a schedule of their own, whose variables stay with the job it
 * names.
 */
export function gitlabPlainScheduleRule(noteSchedule?: GitlabNoteSchedule): string {
  const others = [GITLAB_PLAN_NOTES_VAR, OP_WAVES_APPROVAL_STATUS_VAR, GITLAB_REVIEW_NOTES_VAR].map((v) => ` && $${v} != "1"`).join("");
  return `$CI_PIPELINE_SOURCE == "schedule"${gitlabNotNotePoll(noteSchedule)}${others} && $${SCHEDULED_OP_VAR} == null`;
}

/**
 * The rule of a promotion's recheck jobs. With `recheckSchedule`, the
 * schedule that sets that variable to that value and no other. Else a plain
 * schedule, and with a product's own note poll schedule, one that leaves the
 * product's variable unset: the product names each of its scheduled jobs
 * with that variable, so any value of it starts another job.
 */
export function gitlabRecheckRule(noteSchedule?: GitlabNoteSchedule, recheckSchedule?: GitlabNoteSchedule): string {
  if (recheckSchedule) {
    if (!SCHEDULE_VARIABLE.test(recheckSchedule.variable) || !SCHEDULE_VALUE.test(recheckSchedule.value)) {
      throw new Error(`the recheck's schedule ${JSON.stringify(recheckSchedule)} is a variable name and a value of letters, digits, _, . and -, such as { variable: "TERRAGUCCI_SCHEDULE", value: "recheck" }`);
    }
    return `$CI_PIPELINE_SOURCE == "schedule" && $${recheckSchedule.variable} == "${recheckSchedule.value}"`;
  }
  const plain = gitlabPlainScheduleRule(noteSchedule);
  return noteSchedule ? plain.replace(gitlabNotNotePoll(noteSchedule), ` && $${noteSchedule.variable} == null`) : plain;
}

/** Top-level keys of a GitLab CI file that are not jobs. */
const NOT_JOBS = new Set(["stages", "variables", "default", "include", "workflow", "image", "services", "before_script", "after_script", "cache", "spec"]);

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The stages the jobs of the file `text` are in: its own `stages:`, then
 * each job's stage the list lacks (`test` for a job that names none). A root
 * file's `stages:` replaces an included file's, so a root that lists these
 * is one GitLab accepts.
 */
export function gitlabFileStages(text: string): string[] {
  const doc: unknown = parseYAMLDocument(text);
  if (!isObject(doc)) throw new Error("an included GitLab file is a map of jobs");
  const out = Array.isArray(doc.stages) ? doc.stages.filter((s): s is string => typeof s === "string") : [];
  for (const [name, job] of Object.entries(doc)) {
    if (NOT_JOBS.has(name) || name.startsWith(".") || !isObject(job)) continue;
    const stage = typeof job.stage === "string" ? job.stage : "test";
    if (!out.includes(stage)) out.push(stage);
  }
  return out;
}

/**
 * Every condition a job of the file `text` runs under, each once, in file
 * order: the `if` of each rule that is not `when: never`. A root file that
 * admits these creates the pipelines the file has a job for, and no other. A
 * rule with no `if`, and a job with no rules, adds nothing. Throws when the
 * text is not a GitLab CI file.
 */
export function gitlabPipelineRules(text: string): string[] {
  const doc: unknown = parseYAMLDocument(text);
  if (!isObject(doc)) throw new Error("an included GitLab file is a map of jobs");
  const out: string[] = [];
  for (const [name, job] of Object.entries(doc)) {
    if (NOT_JOBS.has(name) || !isObject(job) || !Array.isArray(job.rules)) continue;
    for (const r of job.rules) {
      if (isObject(r) && typeof r.if === "string" && r.when !== "never" && !out.includes(r.if)) out.push(r.if);
    }
  }
  return out;
}
