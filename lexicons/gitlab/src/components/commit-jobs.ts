/**
 * The commit jobs on GitLab (#4722): `ScheduledOpSpec.commit`. What each job
 * does is @intentius/chant/ci-commit's; this file lays them out as the
 * agent's are laid out (./agent-jobs.ts):
 *
 * - a comment commit job runs in a pipeline of the default branch that the
 *   note poll starts with `CHANT_COMMIT_PR` (the merge request's iid),
 *   `CHANT_COMMIT_NOTE` (the note's id) and `CHANT_COMMIT` (the command's
 *   word), or a person starts from the form without the note. Both jobs read
 *   the note from GitLab, and its author is who asked.
 * - a check commit job follows the Op's job in the merge request pipeline
 *   and runs when its run exits with one of the spec's finding codes. It is
 *   off unless the spec sets `gitlabCheck`: the push token is a protected
 *   variable, which a merge request pipeline of an unprotected branch does
 *   not get.
 * - a comment's command runs on the change's tree in the merge request's
 *   pipeline, in the manual job `<job>-run` that the commit job plays
 *   (@intentius/chant/ci-merge-request-job).
 * - the commit job unsets every forge token variable before the command
 *   runs, after a comment job's decision has read the note, and keeps the
 *   commit directory as an artifact. The push job runs under environment
 *   `<job>-push` and pushes with `tokenEnv` (`CHANT_FORGE_TOKEN` by
 *   default), which is scoped to that environment.
 *   A job token cannot push on GitLab, so a spec's `jobToken` is refused.
 * - after a check in a branch pipeline (`onPush`, #4749), both jobs fetch the
 *   pushed commit as the head, and chant finds the branch's merge request
 *   from `CI_OPEN_MERGE_REQUESTS`.
 */

import { GITLAB_DROP_JOB_TOKENS } from "@intentius/chant/ci-handover";
import { gitlabDropModelKeys, modelKeyNames } from "@intentius/chant/ci-model-keys";
import { MERGE_REQUEST_JOB_ENV, mergeRequestFileLines, mergeRequestJobName, type MergeRequestJobSpec } from "@intentius/chant/ci-merge-request-job";
import { GITLAB_MERGE_REQUEST_SOURCE, gitlabTags, type CiRunner } from "@intentius/chant/ci-jobs";
import { agentGitAuthLines, agentHeadFetchLine } from "@intentius/chant/ci-agent";
import {
  COMMIT_DECISION_FILE,
  COMMIT_DIR,
  COMMIT_GITLAB_TOKEN_ENV,
  COMMIT_HEAD_REF,
  commitAfterLines,
  commitCommandLines,
  commitPushedHeadFetchLine,
  commitSettingsEnv,
  GITLAB_COMMIT_PR_VAR,
  GITLAB_COMMIT_WORD_VAR,
  type CommitSettings,
} from "@intentius/chant/ci-commit";

const COMMIT_ARTIFACT_EXPIRY = "7 days";
/** The dotenv the check's job leaves, which says whether it found something. */
const FINDING_DOTENV = `${COMMIT_DIR}/finding.env`;

export function gitlabCommitPushJobName(jobName: string): string {
  return `${jobName}-push`;
}

/** The environment the push job runs under, which the push token is scoped to. */
export function gitlabCommitEnvironment(jobName: string): string {
  return `${jobName}-push`;
}

/** The comment commit job's rule: a pipeline of the default branch started with the merge request and the command's word. */
export function gitlabCommitRule(s: Pick<CommitSettings, "comment">): string {
  const word = s.comment!.split(" ")[1];
  return `$CI_PIPELINE_SOURCE =~ /^(web|api|trigger|chat)$/ && $${GITLAB_COMMIT_PR_VAR} =~ /^[0-9]+$/ && $${GITLAB_COMMIT_WORD_VAR} == "${word}" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH`;
}

/** The check's script lines (#4722): `CHANT_COMMIT_FINDING=1` in a dotenv when the run exits with one of `findings`. The job still exits with the run's code. */
export function gitlabFindingRunLines(invocation: string, findings: readonly number[]): string[] {
  const codes = findings.map((c) => `[ "$code" -eq ${c} ]`).join(" || ");
  return [
    `mkdir -p ${COMMIT_DIR}`,
    `set +e; ${invocation}; code=$?; set -e`,
    `if ${codes}; then echo "CHANT_COMMIT_FINDING=1" > ${FINDING_DOTENV}; else echo "CHANT_COMMIT_FINDING=0" > ${FINDING_DOTENV}; fi`,
    'exit "$code"',
  ];
}

/** The check job's artifacts: the dotenv. */
export function gitlabFindingArtifacts(dir: string = COMMIT_DIR): Record<string, unknown> {
  return { when: "always", paths: [`${dir}/finding.env`], reports: { dotenv: `${dir}/finding.env` }, expire_in: COMMIT_ARTIFACT_EXPIRY };
}

/** The remote without the job token GitLab put in its URL. */
const PLAIN_REMOTE = 'git remote set-url origin "$CI_SERVER_URL/$CI_PROJECT_PATH.git"';
/** The ledger branch, for the run count, the approvals and the record. */
const LEDGER_FETCH = "git fetch -q --no-tags origin '+refs/heads/chant/lifecycle:refs/heads/chant/lifecycle' 2>/dev/null || true";

export interface GitlabCommitJobsInput {
  jobName: string;
  stage: string;
  image: string;
  settings: CommitSettings;
  runner?: CiRunner;
  /** Setup and before-script lines, run before chant in both jobs. */
  script: readonly string[];
  /** The variable holding the push token. Default {@link COMMIT_GITLAB_TOKEN_ENV}. */
  tokenEnv?: string;
  bin?: string;
  /** For `check`: the Op's job and its rules. */
  after?: { job: string; rules: unknown[] };
  /** For `check`: the check runs in a branch pipeline, not a merge request pipeline (#4749). */
  onPush?: boolean;
  /** The CI/CD variables that hold AI provider keys, which the commit job drops before its command runs on the change's tree. */
  modelKeys?: readonly string[];
}

/** The commit job and the push job, and for a comment `run`: the merge request pipeline's job that runs the command. */
export function gitlabCommitJobs(i: GitlabCommitJobsInput): { commit: Record<string, unknown>; push: Record<string, unknown>; run?: Record<string, unknown> } {
  const s = i.settings;
  const lines = commitCommandLines("gitlab", i.bin);
  const comment = s.on === "comment";
  const tags = gitlabTags(i.runner);
  const variables = { ...commitSettingsEnv(s), GIT_DEPTH: "0" };
  const rules = comment ? [{ if: gitlabCommitRule(s) }] : i.after!.rules.map((r) => ({ ...(r as Record<string, unknown>), when: "always" }));
  if (s.jobToken) throw new Error(`commit job ${s.name}: jobToken pushes with the job's own token, which GitLab's job token cannot do; name tokenEnv`);
  if (i.onPush && comment) throw new Error(`commit job ${s.name}: onPush is for a check's commit job, not a comment's`);
  // A merge request pipeline starts at the merge request's commit, whose setup lines would run beside the project's variables.
  const base = comment || i.onPush ? [] : ['git checkout --quiet --detach "$CI_MERGE_REQUEST_DIFF_BASE_SHA"'];
  const head = [i.onPush ? commitPushedHeadFetchLine("CI_COMMIT_SHA", COMMIT_HEAD_REF) : agentHeadFetchLine("gitlab", comment ? GITLAB_COMMIT_PR_VAR : "CI_MERGE_REQUEST_IID", COMMIT_HEAD_REF), ...base];
  const findingGate = comment ? [] : [`if [ "\${CHANT_COMMIT_FINDING:-0}" != "1" ]; then echo "the check found nothing, so ${s.name} does not run"; exit 0; fi`];
  const decision = `${COMMIT_DIR}/${COMMIT_DECISION_FILE}`;
  const files = { CHANT_COMMIT_DECISION_FILE: decision };
  // The command runs on the change's tree, so a comment's runs it in the merge request's pipeline; the decision stays this job's.
  const start: MergeRequestJobSpec = { job: mergeRequestJobName(i.jobName), pr: GITLAB_COMMIT_PR_VAR, vars: [GITLAB_COMMIT_PR_VAR], files, out: [COMMIT_DIR], keep: [decision] };
  const run: Record<string, unknown> = {
    stage: i.stage,
    image: i.image,
    ...(tags ? { tags } : {}),
    needs: [],
    timeout: `${s.timeout + 15} minutes`,
    variables,
    rules: [{ if: GITLAB_MERGE_REQUEST_SOURCE, when: "manual", allow_failure: true }],
    script: [
      `if [ -z "\${${GITLAB_COMMIT_PR_VAR}:-}" ]; then echo "${s.name} is started by its comment"; exit 0; fi`,
      ...head,
      'git checkout --quiet --detach "$CI_MERGE_REQUEST_DIFF_BASE_SHA"',
      LEDGER_FETCH,
      PLAIN_REMOTE,
      GITLAB_DROP_JOB_TOKENS,
      ...gitlabDropModelKeys(modelKeyNames(i.modelKeys)),
      ...i.script,
      ...mergeRequestFileLines(files),
      lines.run,
    ],
    artifacts: { when: "always", paths: [COMMIT_DIR], expire_in: COMMIT_ARTIFACT_EXPIRY },
  };
  const commit: Record<string, unknown> = {
    stage: i.stage,
    image: i.image,
    ...(tags ? { tags } : {}),
    resource_group: i.jobName,
    timeout: `${s.timeout + (comment ? 45 : 15)} minutes`,
    variables: { ...variables, ...(comment ? { [MERGE_REQUEST_JOB_ENV]: JSON.stringify(start) } : {}) },
    rules,
    ...(comment ? {} : { needs: [{ job: i.after!.job, artifacts: true }] }),
    script: [
      ...findingGate,
      ...head,
      LEDGER_FETCH,
      PLAIN_REMOTE,
      ...i.script,
      // A comment job reads the note and starts the command with its token; a check's needs none.
      ...(comment ? [] : [GITLAB_DROP_JOB_TOKENS]),
      ...gitlabDropModelKeys(modelKeyNames(i.modelKeys)),
      lines.prepare,
      comment ? lines.start : lines.run,
    ],
    artifacts: { when: "always", paths: [COMMIT_DIR], expire_in: COMMIT_ARTIFACT_EXPIRY },
  };
  const tokenVar = i.tokenEnv ?? COMMIT_GITLAB_TOKEN_ENV;
  const push: Record<string, unknown> = {
    stage: i.stage,
    image: i.image,
    ...(tags ? { tags } : {}),
    resource_group: gitlabCommitPushJobName(i.jobName),
    environment: { name: gitlabCommitEnvironment(i.jobName), action: "access" },
    variables,
    rules,
    needs: [{ job: i.jobName, artifacts: true }],
    script: [
      `if [ ! -f ${COMMIT_DIR}/${COMMIT_DECISION_FILE} ]; then echo "${s.name} did not run"; exit 0; fi`,
      ...head,
      LEDGER_FETCH,
      PLAIN_REMOTE,
      ...i.script,
      `export CHANT_GITLAB_TOKEN="$${tokenVar}"`,
      ...agentGitAuthLines(tokenVar, "oauth2"),
      lines.land,
      ...(s.after.length > 0 ? [commitAfterLines(s).join("\n")] : []),
    ],
  };
  return { commit, push, ...(comment ? { run } : {}) };
}

/** The header lines a file with commit jobs carries: how a comment job is started and where the token goes. */
export function gitlabCommitHeader(jobName: string, s: CommitSettings, tokenVar = COMMIT_GITLAB_TOKEN_ENV): string[] {
  return [
    s.on === "comment"
      ? `#   ${jobName}: answers ${s.comment} from a pipeline of the default branch started with ${GITLAB_COMMIT_PR_VAR}=<iid> and ${GITLAB_COMMIT_WORD_VAR}=${s.comment!.split(" ")[1]}`
      : `#   ${jobName}: after the check exits ${s.findings.join(" or ")} on a merge request, runs ${s.command.join(" ")} and pushes its change`,
    `#     ${gitlabCommitPushJobName(jobName)} pushes with ${tokenVar}: scope it to environment ${gitlabCommitEnvironment(jobName)}, protected and masked`,
    `#     the change may touch ${[...s.allowed, ...s.allowedFiles].join(", ")}; at most ${s.maxRuns} commits per merge request, counted on the ledger`,
  ];
}
