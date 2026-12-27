/**
 * The `request` and `rollout` jobs of a CI product's delivery → GitLab CI
 * files the root file includes, from core's settings
 * (`@intentius/chant/ci-delivery-jobs`).
 *
 * Each runs in a pipeline of the default branch and nowhere else: `request`
 * in one started by hand, by the API or by a trigger with
 * `CHANT_REQUEST_TEMPLATE` set, `rollout` in its own pipeline schedule or in
 * one started with `CHANT_ROLLOUT_PACKAGE`. A GitLab job token can neither
 * push nor open a merge request, so the token is a CI/CD variable of the
 * project. GitLab hands a project's variables to every job, so the script
 * drops the forge tokens for the install lines and gives the one token back
 * to the product's command. Each job names a GitLab environment, so the
 * variable can be scoped to it and stay out of every other job.
 */

import {
  assertDeliveryJob,
  DELIVERY_GITLAB_TOKEN_ENV,
  deliveryGitAuthLines,
  REQUEST_ACTOR_VAR,
  REQUEST_INPUTS,
  REQUEST_JOB,
  REQUEST_TIMEOUT_MINUTES,
  requestLines,
  ROLLOUT_JOB,
  ROLLOUT_TIMEOUT_MINUTES,
  rolloutLines,
  type DeliveryJobSettings,
  type RequestJobSettings,
  type RolloutJobSettings,
} from "@intentius/chant/ci-delivery-jobs";
import { GITLAB_DROP_JOB_TOKENS } from "@intentius/chant/ci-handover";
import { assertRunnerLabels, CI_IMAGE, GITLAB_FULL_HISTORY, gitlabTags } from "@intentius/chant/ci-jobs";
import { GENERATED_MARKER } from "@intentius/chant/discovery/files";
import { emitGitlabFile } from "./ci-jobs";

const PLAIN_REMOTE = 'git remote set-url origin "$CI_SERVER_URL/$CI_PROJECT_PATH.git"';
const STARTED = "$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/";
const DEFAULT_BRANCH = "$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH";

/** The environment a delivery job names, which its token's variable is scoped to. */
export const gitlabDeliveryEnvironment = (product: string, job: string): string => `${product}-${job}`;

function deliveryJob(s: DeliveryJobSettings, name: string, o: { timeout: number; group: string; rules: string[]; variables?: Record<string, string>; lines: string[] }): Record<string, unknown> {
  assertRunnerLabels(`${s.product}'s ${name} job`, "runner", s.runner, "GitLab");
  const tags = gitlabTags(s.runner);
  const token = s.tokenEnv ?? DELIVERY_GITLAB_TOKEN_ENV;
  const held = [...new Set([token, ...(s.secrets ?? [])])];
  return {
    stage: name,
    image: s.image ?? CI_IMAGE,
    ...(tags ? { tags } : {}),
    timeout: `${o.timeout} minutes`,
    resource_group: o.group,
    environment: { name: gitlabDeliveryEnvironment(s.product, name), action: "access" },
    variables: { ...GITLAB_FULL_HISTORY, ...(o.variables ?? {}) },
    rules: o.rules.map((rule) => ({ if: rule })),
    script: [
      // Shell variables, which no child of the install lines gets.
      ...held.map((v, i) => `chant_held_${i}="\${${v}:-}"; unset ${v}`),
      GITLAB_DROP_JOB_TOKENS,
      PLAIN_REMOTE,
      ...(s.beforeScript ?? []),
      [
        "set -eu",
        ...held.map((v, i) => `export ${v}="$chant_held_${i}"`),
        `[ -n "$${token}" ] || { echo "${token} is empty: set it as a CI/CD variable of the project" >&2; exit 1; }`,
        ...(token === DELIVERY_GITLAB_TOKEN_ENV ? [] : [`export ${DELIVERY_GITLAB_TOKEN_ENV}="$${token}"`]),
        ...deliveryGitAuthLines(token, "CI_SERVER_URL"),
        ...o.lines,
      ].join("\n"),
    ],
  };
}

/** The first line: a product's root file admits the pipelines of the included files that say chant generated them. */
const generatedLine = (s: DeliveryJobSettings): string => `# ${GENERATED_MARKER}. Regenerate with: ${s.product} ci`;

const tokenNote =(s: DeliveryJobSettings, job: string): string =>
  `# ${s.tokenEnv ?? DELIVERY_GITLAB_TOKEN_ENV} is a project access token with api and write_repository: protected, masked, and scoped to the environment ${gitlabDeliveryEnvironment(s.product, job)}.`;

/** Render the request job, `<product>-request.gitlab-ci.yml`. */
export function generateGitlabRequest(s: RequestJobSettings): { name: string; yaml: string } {
  assertDeliveryJob(s);
  const job = deliveryJob(s, REQUEST_JOB, {
    timeout: REQUEST_TIMEOUT_MINUTES,
    // One run per app, or add-on of an app, at a time: two would race to push its branch.
    group: `${s.product}-request-$CHANT_REQUEST_APP-$CHANT_REQUEST_NAME`,
    rules: [`${STARTED} && $CHANT_REQUEST_TEMPLATE && ${DEFAULT_BRANCH}`],
    lines: [`${REQUEST_ACTOR_VAR}="$GITLAB_USER_LOGIN"`, ...requestLines(s)],
  });
  const header = [
    generatedLine(s),
    `# ${s.product} request: opens a merge request that adds an app from a template.`,
    `# Start a pipeline of the default branch with ${REQUEST_INPUTS.map((i) => `${i.variable}${i.required ? "" : " (optional)"}`).join(", ")}.`,
    tokenNote(s, REQUEST_JOB),
  ];
  return { name: `${s.product}-request.gitlab-ci.yml`, yaml: emitGitlabFile([["stages", [REQUEST_JOB]], [REQUEST_JOB, job]], header) };
}

/** Render the rollout job, `<product>-rollout.gitlab-ci.yml`. */
export function generateGitlabRollout(s: RolloutJobSettings): { name: string; yaml: string } {
  assertDeliveryJob(s);
  const when = s.gitlabSchedule ?? { variable: "CHANT_SCHEDULED_OP", value: `${s.product}-rollout` };
  const job = deliveryJob(s, ROLLOUT_JOB, {
    timeout: ROLLOUT_TIMEOUT_MINUTES,
    // One run at a time: two would both see a wave due and race to open it.
    group: `${s.product}-rollout`,
    rules: [`$CI_PIPELINE_SOURCE == "schedule" && $${when.variable} == "${when.value}" && ${DEFAULT_BRANCH}`, `${STARTED} && $CHANT_ROLLOUT_PACKAGE && ${DEFAULT_BRANCH}`],
    lines: rolloutLines(s),
  });
  const header = [
    generatedLine(s),
    `# ${s.product} rollout: continues each rollout in flight.`,
    `# Add a pipeline schedule on the default branch, "${s.schedule}", with the variable ${when.variable}=${when.value}.`,
    "# A pipeline of the default branch started with CHANT_ROLLOUT_PACKAGE, and CHANT_ROLLOUT_VERSION for a version, starts a rollout.",
    tokenNote(s, ROLLOUT_JOB),
  ];
  return { name: `${s.product}-rollout.gitlab-ci.yml`, yaml: emitGitlabFile([["stages", [ROLLOUT_JOB]], [ROLLOUT_JOB, job]], header) };
}
