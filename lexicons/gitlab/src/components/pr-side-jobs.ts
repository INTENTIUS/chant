/**
 * The jobs beside a merge request's plan on GitLab CI (#5709): the record
 * and the applies, the action job and the merge request environment's jobs.
 * The pull request loop (`./generate-pipeline.ts`) and the product plan
 * (`./product-plan-pipeline.ts`) both render them.
 */
import { PR_APPLY_RECORD, PR_LOOP_REPORT_DIR, prApplyGroup, prRecordGroup, prApplyRecordKey, GITLAB_APPLY_PR_VAR, GITLAB_NOTE_COMMANDS_VAR, GITLAB_PLAN_NOTES_VAR, prLoopSetup, prEnvJobs, PR_ENV_REPORT_DIR, PR_ENV_POST_JOB, prLoopPassedEnv, type PrActionJob, type PrLoopJob } from "@intentius/chant/components/pr-pipeline";
import { REPO_APPLY_GROUP } from "@intentius/chant/components/repo-lock";
import { memberRepoPath } from "@intentius/chant/lexicon";
import { FORGE_TOKEN_VARS, GITLAB_DROP_JOB_TOKENS } from "@intentius/chant/ci-handover";
import { EVIDENCE_KEY_ENV } from "@intentius/chant/ci-evidence-jobs";
import { gitlabTradeIdTokens, gitlabTradeLines, TRADE_SPEC_ENV, type CloudTradeSpec } from "@intentius/chant/ci-identity";
import type { ComponentPipelineJob as GeneratedJob, ComponentPipelineOptions as GenerateGitlabOptions } from "@intentius/chant/lexicon";
import { PRODUCT_ACTION_ENV } from "@intentius/chant/ci-product-words";

type PrLoop = NonNullable<GenerateGitlabOptions["prLoop"]>;

/** The dotenv report a gated apply wave hands the green commit it applies through (#4221). */
export const WAVE_GREEN_DOTENV = "chant-green.env";

const idTokens = (spec: CloudTradeSpec | undefined): Record<string, unknown> => (spec ? { id_tokens: gitlabTradeIdTokens(spec) } : {});
const tradeVars = (spec: CloudTradeSpec | undefined): Record<string, string> => (spec ? { [TRADE_SPEC_ENV]: JSON.stringify(spec) } : {});

/** The record job or an apply job: `script` is the caller's, after the trade. */
export function gitlabApplyJob(
  job: PrLoopJob,
  o: { env: string; stage: string; image: string; needs?: string[]; rules: Array<Record<string, unknown>>; loop: PrLoop; member?: GenerateGitlabOptions["member"]; script: string[] },
): Record<string, unknown> {
  const { env, loop, member } = o;
  const spec = loop.identity ? (job.jobName === "record" ? loop.identity.plan : loop.identity.apply) : undefined;
  return {
    stage: o.stage,
    image: o.image,
    ...(o.needs ? { needs: o.needs } : {}),
    // #4552: on the repo grain every apply of the repository shares one resource group.
    resource_group: job.jobName === "record" ? prRecordGroup(env, member?.name) : loop.lockGrain === "repo" ? REPO_APPLY_GROUP : prApplyGroup(env, member?.name),
    // #4291: a wave after the first runs after one that failed, and blocks only what depends on the failure.
    rules: o.rules,
    ...idTokens(spec),
    variables: { ...job.run.env, ...tradeVars(spec) },
    // GitLab gives every job the CI/CD variables, and the record plans the merged commit: it runs without the runner key.
    script: [...(spec ? gitlabTradeLines() : []), ...(job.jobName === "record" ? [`unset ${[...new Set([EVIDENCE_KEY_ENV, ...(loop.evidence?.runnerKeySecret ? [loop.evidence.runnerKeySecret] : [])])].join(" ")}`] : []), ...o.script],
    // The attempt record (#3543), kept under the pushed commit even when
    // the job fails, so a retry finishes the apply under the same approval.
    // The record job (#4168) applies nothing and keeps none.
    ...(job.jobName === "record"
      ? {}
      : {
          cache: {
            key: prApplyRecordKey(env, "$CI_COMMIT_SHA", member?.name),
            paths: [member ? memberRepoPath(member, PR_APPLY_RECORD) : PR_APPLY_RECORD],
            when: "always",
          },
        }),
    artifacts: { when: "always", paths: [member ? memberRepoPath(member, PR_LOOP_REPORT_DIR) : PR_LOOP_REPORT_DIR], ...(job.wave ? { reports: { dotenv: WAVE_GREEN_DOTENV } } : {}) },
  };
}

/** The rule of the action job (#5709): a pipeline of `branch` started with a member and an action, by the note poll or a person. */
export function gitlabActionRule(branch: string): string {
  return `$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $${PRODUCT_ACTION_ENV.member} && $${PRODUCT_ACTION_ENV.action} && $CI_COMMIT_BRANCH == ${branch}`;
}

/** The action job (#4654, #5709), at the target branch's commit under the action's gated request. One action of a pipeline at a time. */
export function gitlabActionJob(action: PrActionJob, o: { env: string; image: string; beforeScript: string[]; loop: PrLoop; member?: GenerateGitlabOptions["member"]; rule: string }): Record<string, unknown> {
  const { loop } = o;
  const spec = loop.identity?.apply;
  return {
    stage: action.jobName,
    image: o.image,
    resource_group: `chant-action-${o.env}${o.member ? `-${o.member.name}` : ""}`,
    rules: [{ if: o.rule }],
    ...idTokens(spec),
    variables: { ...prLoopPassedEnv("gitlab", loop), ...action.env, ...tradeVars(spec) },
    script: [...(spec ? gitlabTradeLines() : []), ...prLoopSetup(o.image, loop.engineSetup), ...o.beforeScript, ...action.script.split("\n")],
  };
}

/**
 * The rule of the apply before merge (#4301, ws-106): a pipeline of `branch`
 * that a person started from the UI, the API or a trigger with
 * `CHANT_APPLY_PR` set to the merge request's iid. GitLab builds a merge
 * request's own pipeline from its own files, so the apply runs in one of the
 * target branch's. The variable only names the merge request; `pr-apply
 * --before-merge` reads the rest from GitLab.
 */
export function gitlabApplyPrRule(branch: string): string {
  return `$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $${GITLAB_APPLY_PR_VAR} =~ /^[0-9]+$/ && $CI_COMMIT_BRANCH == ${branch}`;
}

/** The stage a pull request environment's jobs run in (#4298). */
export const PR_ENV_STAGE = "env";

/** The rule of a scheduled pipeline, which runs `env-sweep` (#4298). */
export const GITLAB_SCHEDULE_RULE = '$CI_PIPELINE_SOURCE == "schedule"';

/**
 * The end of a scheduled job's rule that keeps it out of the note poll's
 * schedule: ` && $CHANT_NOTE_COMMANDS != "1"`, or the variable and value of
 * the product's own poll (`noteCommandsJob.schedule`). GitLab gives a
 * schedule's variables to every job of its pipeline, so a token set on that
 * schedule reaches the poll job alone. GitLab reads an unset variable as
 * different from any value, so every other schedule still starts the job.
 */
export function gitlabNotNotePoll(schedule: { variable: string; value: string } = { variable: GITLAB_NOTE_COMMANDS_VAR, value: "1" }): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schedule.variable) || !/^[A-Za-z0-9_.-]+$/.test(schedule.value)) {
    throw new Error(`the note poll's schedule ${JSON.stringify(schedule)} is a variable name and a value of letters, digits, _, . and -, such as { variable: "TERRAGUCCI_SCHEDULE", value: "comments" }`);
  }
  return ` && $${schedule.variable} != "${schedule.value}"`;
}

/**
 * A pull request environment's jobs on GitLab (#4298). `env-up` runs in the
 * merge request pipeline and runs the change's code, so its script drops the
 * forge tokens first, as the plan job's does (#4295), and it keeps its report
 * and record as the artifact. `env-post`, at the target branch's commit,
 * keeps the record on chant/lifecycle and posts the note. `env-up` starts a
 * GitLab environment `pr-<iid>` whose stop job is `env-down`, so the
 * environment's Stop button tears it down. GitLab starts no pipeline when a
 * merge request closes, so `env-sweep`, from a pipeline schedule, is what
 * tears down a closed merge request's environment unattended, as it does one
 * whose TTL passed.
 */
export function prEnvGitlabJobs(
  image: string,
  beforeScript: string[],
  extraScript: string[],
  enter: string[],
  loop: NonNullable<GenerateGitlabOptions["prLoop"]>,
  member: GenerateGitlabOptions["member"],
  named: (job: string) => string,
  onMergeRequest: string,
  /** The product's own note poll schedule (`noteCommandsJob.schedule`). Default chant's. */
  noteSchedule?: { variable: string; value: string },
): { jobs: Record<string, unknown>; listed: GeneratedJob[] } {
  const [up, post, down, sweep] = prEnvJobs("gitlab", loop, member?.name);
  const reportPath = member ? memberRepoPath(member, PR_ENV_REPORT_DIR) : PR_ENV_REPORT_DIR;
  const environment = "pr-$CI_MERGE_REQUEST_IID";
  const group = `chant-pr-env-${member ? `${member.name}-` : ""}$CI_MERGE_REQUEST_IID`;
  const script = (j: typeof up): string[] => [...prLoopSetup(image, loop.engineSetup), ...enter, ...beforeScript, ...(j.build ?? []), j.command, ...extraScript];
  const artifacts = { when: "always", paths: [reportPath] };
  // #4330: env-up, env-down and env-sweep trade the job's OIDC token for the pull request environments' identity first.
  const identity = loop.prEnvIdentity;
  const trading = identity ? { id_tokens: gitlabTradeIdTokens(identity) } : {};
  const tradeVars: Record<string, string> = identity ? { [TRADE_SPEC_ENV]: JSON.stringify(identity) } : {};
  return {
    jobs: {
      [named("env-up")]: {
        stage: PR_ENV_STAGE,
        image,
        rules: [{ if: onMergeRequest }],
        resource_group: group,
        environment: { name: environment, on_stop: named("env-down") },
        ...trading,
        variables: { ...up.env, ...tradeVars },
        // #4295: the merge request's code runs in this job, so the job's shell drops the forge tokens first.
        // #4330: with an identity, the trade runs before that, and the same unset drops the token variables too.
        script: [...(identity ? gitlabTradeLines(FORGE_TOKEN_VARS) : [GITLAB_DROP_JOB_TOKENS]), ...script(up)],
        artifacts,
      },
      [named(PR_ENV_POST_JOB)]: {
        stage: PR_ENV_POST_STAGE,
        image,
        needs: [named("env-up")],
        rules: [{ if: onMergeRequest, when: "always" }],
        variables: post.env,
        script: ['git checkout --quiet --detach "$BASE_SHA"', ...enter, ...beforeScript, post.command],
        artifacts,
      },
      [named("env-down")]: {
        stage: PR_ENV_STAGE,
        image,
        rules: [{ if: onMergeRequest, when: "manual" }],
        allow_failure: true,
        resource_group: group,
        environment: { name: environment, action: "stop" },
        ...trading,
        variables: { ...down.env, ...tradeVars },
        script: [...(identity ? gitlabTradeLines() : []), ...script(down)],
        artifacts,
      },
      [named("env-sweep")]: {
        stage: PR_ENV_STAGE,
        image,
        // #4328: not in the plan notes' schedule, which runs far more often than a sweep needs.
        // With a note poll, not in its schedule either: that schedule's variables may hold the poll's team token.
        rules: [{ if: `${GITLAB_SCHEDULE_RULE} && $${GITLAB_PLAN_NOTES_VAR} != "1"${loop.noteCommands ? gitlabNotNotePoll(noteSchedule) : ""}` }],
        resource_group: `chant-pr-env-sweep${member ? `-${member.name}` : ""}`,
        ...trading,
        variables: { ...sweep.env, ...tradeVars },
        script: [...(identity ? gitlabTradeLines() : []), ...script(sweep)],
        artifacts,
      },
    },
    listed: [
      { jobName: named("env-up"), component: "merge request environment", stage: PR_ENV_STAGE, needs: [] },
      { jobName: named(PR_ENV_POST_JOB), component: "merge request environment note", stage: PR_ENV_POST_STAGE, needs: [named("env-up")] },
      { jobName: named("env-down"), component: "merge request environment teardown", stage: PR_ENV_STAGE, needs: [] },
      { jobName: named("env-sweep"), component: "merge request environment sweep", stage: PR_ENV_STAGE, needs: [] },
    ],
  };
}

/** The stage the post job runs in, after `env-up` (#4295). */
export const PR_ENV_POST_STAGE = "env-post";
