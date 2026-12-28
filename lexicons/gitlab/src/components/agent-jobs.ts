/**
 * The agent jobs on GitLab (#4616): `ScheduledOpSpec.agent`. What each job
 * does is @intentius/chant/ci-agent's; this file lays them out in GitLab's
 * terms.
 *
 * GitLab starts no pipeline on a note, and every job in a pipeline gets the
 * protected variables its environment is in the scope of. So:
 *
 * - a comment agent runs in a pipeline of the default branch that the note
 *   poll starts with `CHANT_AGENT_PR` (the merge request's iid),
 *   `CHANT_AGENT_NOTE` (the note's id) and `CHANT_AGENT_ASK` (the ask), or a
 *   person starts from the form without the note. Both jobs read the note
 *   from GitLab, and its author is who asked. A drift agent follows the
 *   drift Op's job in its scheduled pipeline and runs when that job's run
 *   exited with chant's `drift` code.
 * - a decision that reads a secret runs in `<agent>-prepare`, at the default
 *   branch's commit under environment `<product>-forge`: a comment agent's
 *   reads the note with the token the poll uses, and an alert, failed-apply
 *   or failed-verify agent's checks the facts with the relay key.
 * - the agent job runs under environment `<product>-model`, which the
 *   model's key is scoped to. It takes the decision from the artifact and
 *   ends before it fetches anything when a forge token or the relay key
 *   reaches it. The model works on a worktree of the change as data: the
 *   default command has the file tools and no shell. The job drops the job
 *   token from the remote and the shell first, and keeps the agent directory
 *   as an artifact.
 * - the push job runs in the same pipeline under environment
 *   `<agent>-push`, takes the artifact, and pushes with `tokenEnv`
 *   (`CHANT_FORGE_TOKEN` by default). Scope that variable to the
 *   `<agent>-push` environment, protected and masked, so the agent job never
 *   holds it.
 *
 * An alert agent (#5329) runs in a pipeline of the default branch that the
 * relay starts with a pipeline trigger token and no variables, and in its
 * own pipeline schedule. Both jobs fetch the ledger and read the alert
 * facts themselves, with the relay key (`CHANT_RELAY_KEY` unless
 * `relayKeyEnv` names another variable).
 *
 * A failed-apply agent and a scheduled agent (#5357) run in their own
 * pipeline schedule, and in a pipeline of the default branch started by
 * hand with the same selector. A scheduled agent holds no relay key: its
 * fact is its own run.
 *
 * GitLab lets a pipeline variable replace a job's variable, so every
 * command line carries the settings' digest (`--digest`), which a variable
 * cannot replace, and both jobs note the remote's default branch
 * (`origin/HEAD`) before the token leaves the remote: the commands refuse
 * settings that are not the default branch's (#5357).
 *
 * A workspace member's drift Op runs in the member's directory, so its
 * artifact holds `<member>/.chant/agent` (#4619). Both agent jobs run at
 * the repository root and take `dir`, that path, as their agent directory.
 */

import { GITLAB_DROP_JOB_TOKENS } from "@intentius/chant/ci-handover";
import { gitlabDropModelKeys, modelKeyNames } from "@intentius/chant/ci-model-keys";
import { gitlabAccess, gitlabForgeEnvironment, gitlabModelEnvironment, gitlabRefuseSecrets } from "@intentius/chant/ci-gitlab-secrets";
import { pipelineProduct } from "@intentius/chant/ci-product-words";
import { gitlabTags, type CiRunner } from "@intentius/chant/ci-jobs";
import {
  AGENT_DECISION_FILE,
  AGENT_DIR,
  AGENT_DRIFT_FILE,
  AGENT_DRIFT_ISSUES_FILE,
  AGENT_GITLAB_TOKEN_ENV,
  AGENT_HEAD_REF,
  AGENT_RELAY_KEY_ENV,
  agentCommandLines,
  agentGitAuthLines,
  agentHeadFetchLine,
  agentSettingsDigest,
  agentSettingsEnv,
  AGENT_SIGNED_TRIGGERS,
  isFactTrigger,
  GITLAB_AGENT_ASK_VAR,
  GITLAB_AGENT_NOTE_VAR,
  GITLAB_AGENT_PR_VAR,
  type AgentSettings,
} from "@intentius/chant/ci-agent";
import { CHANT_EXIT } from "@intentius/chant/exit-codes";

/** The dotenv the drift Op's job leaves, which says whether it found drift. */
const DRIFT_DOTENV = `${AGENT_DIR}/drift.env`;
const AGENT_ARTIFACT_EXPIRY = "7 days";

/** The comment agent's rule: a pipeline of the default branch started with the merge request and the ask. */
export const GITLAB_AGENT_RULE = `$CI_PIPELINE_SOURCE =~ /^(web|api|trigger|chat)$/ && $${GITLAB_AGENT_PR_VAR} =~ /^[0-9]+$/ && $${GITLAB_AGENT_ASK_VAR} && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH`;

/** The alert agent's rules (#5329): a pipeline of the default branch from a trigger token, or its own schedule. */
export function gitlabAlertAgentRules(name: string, selector = "CHANT_SCHEDULED_OP"): Array<{ if: string }> {
  return [
    { if: '$CI_PIPELINE_SOURCE == "trigger" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH' },
    { if: `$CI_PIPELINE_SOURCE == "schedule" && $${selector} == "${name.replace(/"/g, "")}"` },
  ];
}

/**
 * A failed-apply or scheduled agent's rules (#5357): its own schedule, or a
 * pipeline of the default branch started by hand with the selector set.
 */
export function gitlabFactAgentRules(name: string, selector = "CHANT_SCHEDULED_OP"): Array<{ if: string }> {
  const n = name.replace(/"/g, "");
  return [
    { if: `$CI_PIPELINE_SOURCE == "schedule" && $${selector} == "${n}"` },
    { if: `$CI_PIPELINE_SOURCE =~ /^(web|api)$/ && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH && $${selector} == "${n}"` },
  ];
}

export function gitlabAgentPushJobName(jobName: string): string {
  return `${jobName}-push`;
}

/** The job that decides whether a comment, alert, failed-apply or failed-verify agent runs, from what the forge token or the relay key reads. */
export function gitlabAgentPrepareJobName(jobName: string): string {
  return `${jobName}-prepare`;
}

/** The environment the push job runs under, which the push token is scoped to. */
export function gitlabAgentEnvironment(jobName: string): string {
  return `${jobName}-push`;
}

/** The remote without the job token GitLab put in its URL. */
const PLAIN_REMOTE = 'git remote set-url origin "$CI_SERVER_URL/$CI_PROJECT_PATH.git"';
/** The remote's default branch as `origin/HEAD`, fetched while the remote still holds the job token (#5357). */
const BASE_FETCH =
  'git remote set-head origin --auto >/dev/null 2>&1 && chant_base="$(git symbolic-ref --short refs/remotes/origin/HEAD)" && git fetch -q --no-tags origin "+refs/heads/${chant_base#origin/}:refs/remotes/$chant_base" || true';
/** The ledger branch, for the run count and the record. */
const LEDGER_FETCH = "git fetch -q --no-tags origin '+refs/heads/chant/lifecycle:refs/heads/chant/lifecycle' 2>/dev/null || true";

/**
 * The drift Op's script lines (#4616): the run with its output kept for the
 * agent, and `CHANT_AGENT_DRIFT=1` in a dotenv when it exits with chant's
 * `drift` code. The job still exits with the run's code. The run appends the
 * drift issues it keeps to the file `CHANT_DRIFT_ISSUE_FILE` names
 * (`keepDriftIssue`), and the dotenv hands their numbers on as
 * `CHANT_AGENT_DRIFT_ISSUES` (#5463).
 */
export function gitlabDriftRunLines(invocation: string): string[] {
  return [
    `mkdir -p ${AGENT_DIR}`,
    `export CHANT_DRIFT_ISSUE_FILE="$PWD/${AGENT_DIR}/${AGENT_DRIFT_ISSUES_FILE}"`,
    `set +e; { ${invocation}; echo "$?" > ${AGENT_DIR}/code; } 2>&1 | tee ${AGENT_DIR}/${AGENT_DRIFT_FILE}; code=$(cat ${AGENT_DIR}/code); set -e`,
    `if [ "$code" -eq ${CHANT_EXIT.drift} ]; then echo "CHANT_AGENT_DRIFT=1" > ${DRIFT_DOTENV}; else echo "CHANT_AGENT_DRIFT=0" > ${DRIFT_DOTENV}; fi`,
    `if [ -s "$CHANT_DRIFT_ISSUE_FILE" ]; then echo "CHANT_AGENT_DRIFT_ISSUES=$(tr -cs '0-9' ',' <"$CHANT_DRIFT_ISSUE_FILE" | sed 's/^,//; s/,$//')" >> ${DRIFT_DOTENV}; fi`,
    'exit "$code"',
  ];
}

/** The drift Op job's artifacts: the output for the agent and the dotenv. */
export function gitlabDriftArtifacts(dir: string): Record<string, unknown> {
  return { when: "always", paths: [dir], reports: { dotenv: `${dir}/drift.env` }, expire_in: AGENT_ARTIFACT_EXPIRY };
}

export interface GitlabAgentJobsInput {
  jobName: string;
  stage: string;
  image: string;
  settings: AgentSettings;
  runner?: CiRunner;
  /** Setup and before-script lines, run before chant in both jobs. */
  script: readonly string[];
  /** The variable holding the push token. Default {@link AGENT_GITLAB_TOKEN_ENV}. */
  tokenEnv?: string;
  bin?: string;
  /** The product whose `<product>-forge` and `<product>-model` environments the jobs name. Default the active one. */
  product?: string;
  /** For a drift agent: the Op's job and its rules. */
  after?: { job: string; rules: unknown[] };
  /** For an alert agent: its rules, {@link gitlabAlertAgentRules}. */
  alertRules?: unknown[];
  /** The agent directory from the repository root: where the drift Op's artifact put the drift. Default {@link AGENT_DIR}. */
  dir?: string;
  /** The CI/CD variables that hold AI provider keys. The agent job drops each but its own `keyEnv` before the model runs. */
  modelKeys?: readonly string[];
}

/** The agent job, the push job, and for a decision that reads a secret, the job before them ({@link gitlabAgentPrepareJobName}). */
export function gitlabAgentJobs(i: GitlabAgentJobsInput): { prepare?: Record<string, unknown>; agent: Record<string, unknown>; push: Record<string, unknown> } {
  const s = i.settings;
  const dir = i.dir ?? AGENT_DIR;
  // #5357: the settings' digest on every line, which a pipeline variable cannot replace.
  const lines = agentCommandLines("gitlab", i.bin, dir, agentSettingsDigest(s));
  const comment = s.on === "comment";
  const alert = isFactTrigger(s.on);
  const signed = AGENT_SIGNED_TRIGGERS.includes(s.on);
  const tags = gitlabTags(i.runner);
  const variables = { ...agentSettingsEnv(s), GIT_DEPTH: "0" };
  const rules = comment ? [{ if: GITLAB_AGENT_RULE }] : alert ? i.alertRules! : i.after!.rules.map((r) => ({ ...(r as Record<string, unknown>), when: "always" }));
  const head = comment ? [agentHeadFetchLine("gitlab", GITLAB_AGENT_PR_VAR)] : [];
  // #5329: the relay key under the name chant reads, when the project keeps it in another variable.
  const ownKeyVar = signed && s.relayKeyEnv && s.relayKeyEnv !== AGENT_RELAY_KEY_ENV ? s.relayKeyEnv : undefined;
  const relayKey = ownKeyVar ? [`export ${AGENT_RELAY_KEY_ENV}="$${ownKeyVar}"`] : [];
  // A drift agent's job runs whatever the drift check found, and stops here when it found none.
  const driftGate = comment || alert ? [] : [`if [ "\${CHANT_AGENT_DRIFT:-0}" != "1" ]; then echo "no drift, so the agent does not run"; exit 0; fi`];
  const tokenVar = i.tokenEnv ?? AGENT_GITLAB_TOKEN_ENV;
  const product = i.product ?? pipelineProduct({ ...(i.bin ? { bin: i.bin } : {}) });
  // The decision that reads a secret (the note's author with the forge token, a fact's signature with the relay key) is a job of its own.
  const prepareName = comment || signed ? gitlabAgentPrepareJobName(i.jobName) : undefined;
  const fetches = [...head, LEDGER_FETCH, BASE_FETCH, PLAIN_REMOTE, ...i.script];
  const prepare: Record<string, unknown> | undefined = prepareName
    ? {
        stage: i.stage,
        image: i.image,
        ...(tags ? { tags } : {}),
        resource_group: prepareName,
        ...gitlabAccess(gitlabForgeEnvironment(product)),
        variables,
        rules,
        script: [...fetches, ...(comment ? [] : [GITLAB_DROP_JOB_TOKENS]), ...relayKey, ...gitlabDropModelKeys(modelKeyNames(i.modelKeys, [s.keyEnv])), lines.prepare],
        artifacts: { when: "always", paths: [dir], expire_in: AGENT_ARTIFACT_EXPIRY },
      }
    : undefined;
  // The variables that name another secret than the model's key: the job ends when one reaches it.
  const secrets = [tokenVar, s.commentAllowTokenEnv, AGENT_RELAY_KEY_ENV, s.relayKeyEnv].filter((v): v is string => !!v);
  const agent: Record<string, unknown> = {
    stage: i.stage,
    image: i.image,
    ...(tags ? { tags } : {}),
    resource_group: i.jobName,
    timeout: `${s.timeout + 15} minutes`,
    ...gitlabAccess(gitlabModelEnvironment(product)),
    variables,
    rules,
    ...(prepareName ? { needs: [{ job: prepareName, artifacts: true }] } : comment || alert ? {} : { needs: [{ job: i.after!.job, artifacts: true }] }),
    script: [
      ...driftGate,
      gitlabRefuseSecrets({ product, secrets }),
      ...fetches,
      // No forge token reaches the model, GitLab's own job token included.
      GITLAB_DROP_JOB_TOKENS,
      ...(prepareName ? [] : [lines.prepare]),
      // Nor the key of another model: this one's is the only one its job keeps.
      ...gitlabDropModelKeys(modelKeyNames(i.modelKeys).filter((k) => k !== s.keyEnv)),
      lines.run,
    ],
    artifacts: { when: "always", paths: [dir], expire_in: AGENT_ARTIFACT_EXPIRY },
  };
  const push: Record<string, unknown> = {
    stage: i.stage,
    image: i.image,
    ...(tags ? { tags } : {}),
    resource_group: gitlabAgentPushJobName(i.jobName),
    environment: { name: gitlabAgentEnvironment(i.jobName), action: "access" },
    variables,
    rules,
    // #5463: a drift agent's push job takes the drift Op's dotenv too, for the drift issues it hands on.
    needs: [{ job: i.jobName, artifacts: true }, ...(comment || alert ? [] : [{ job: i.after!.job, artifacts: true }])],
    script: [
      // The agent job leaves a decision whenever it ran; with none, the drift check found nothing.
      ...(comment ? [] : [`if [ ! -f ${dir}/${AGENT_DECISION_FILE} ]; then echo "the agent did not run"; exit 0; fi`]),
      ...head,
      LEDGER_FETCH,
      BASE_FETCH,
      PLAIN_REMOTE,
      ...i.script,
      `export CHANT_GITLAB_TOKEN="$${tokenVar}"`,
      ...relayKey,
      ...agentGitAuthLines(tokenVar, "oauth2"),
      lines.land,
    ],
  };
  return { ...(prepare ? { prepare } : {}), agent, push };
}

/** The header lines a file with agent jobs carries: how to start a comment agent and where the token and the keys go. */
export function gitlabAgentHeader(jobName: string, s: AgentSettings, tokenVar = AGENT_GITLAB_TOKEN_ENV, product = pipelineProduct()): string[] {
  const secret = comment(s) ? "the token that reads the note" : AGENT_SIGNED_TRIGGERS.includes(s.on) ? "the relay key" : undefined;
  return [
    comment(s)
      ? `#   ${jobName}: answers ${s.comment} from a pipeline of the default branch started with ${GITLAB_AGENT_PR_VAR}=<iid> and ${GITLAB_AGENT_ASK_VAR}=<ask>, with ${GITLAB_AGENT_NOTE_VAR}=<note id> when a note asked; the note's author is the requester, else whoever started the pipeline`
      : s.on === "alert"
        ? `#   ${jobName}: answers the alerts the relay recorded, in a pipeline its trigger token starts and in a schedule with CHANT_SCHEDULED_OP="${s.name}"; opens or updates a merge request from ${s.branch}[-<member>], with the relay key in ${s.relayKeyEnv ?? AGENT_RELAY_KEY_ENV}`
        : s.on === "apply-failed"
          ? `#   ${jobName}: answers the failed applies recorded under _alerts/, in a schedule with CHANT_SCHEDULED_OP="${s.name}"; opens or updates a merge request from ${s.branch}[-<member>], with the relay key in ${s.relayKeyEnv ?? AGENT_RELAY_KEY_ENV}`
          : s.on === "verify-failed"
            ? `#   ${jobName}: answers the failed verifies and soaks recorded under _alerts/, in a schedule with CHANT_SCHEDULED_OP="${s.name}"; opens or updates a merge request from ${s.branch}[-<member>], with the relay key in ${s.relayKeyEnv ?? AGENT_RELAY_KEY_ENV}`
          : s.on === "schedule"
            ? `#   ${jobName}: runs its task in a schedule with CHANT_SCHEDULED_OP="${s.name}"; opens or updates a merge request from ${s.branch}`
            : `#   ${jobName}: after the drift check exits ${CHANT_EXIT.drift}, opens or updates a merge request from ${s.branch}`,
    `#     ${gitlabAgentPushJobName(jobName)} pushes with ${tokenVar}: scope it to environment ${gitlabAgentEnvironment(jobName)}, protected and masked; the model's key is ${s.keyEnv}: scope it to environment ${gitlabModelEnvironment(product)}`,
    ...(secret ? [`#     ${gitlabAgentPrepareJobName(jobName)} decides whether it runs, with ${secret}: scope that one to environment ${gitlabForgeEnvironment(product)}`] : []),
    `#     the fetched head is ${AGENT_HEAD_REF}; runs are limited to ${s.maxRuns ?? "no fixed number of"} a day on the ledger` +
      (s.maxCostUsd !== undefined ? `, and to $${s.maxCostUsd} a day of recorded cost` : ""),
  ];
}

function comment(s: AgentSettings): boolean {
  return s.on === "comment";
}
