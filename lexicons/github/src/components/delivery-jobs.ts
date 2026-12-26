/**
 * The `request` and `rollout` jobs of a CI product's delivery → GitHub
 * Actions workflows, from core's settings (`@intentius/chant/ci-delivery-jobs`).
 *
 * Each workflow is one job. The checkout keeps no credential, the install
 * lines hold no secret, and the last step alone has the token. With
 * `tokenEnv` that is the named secret, and the job's own token only reads the
 * contents. Without it the job's own token pushes the branch and opens the
 * pull request. The forgejo generator reuses both documents.
 */

import {
  assertDeliveryJob,
  deliveryGitAuthLines,
  REQUEST_ACTOR_VAR,
  REQUEST_INPUTS,
  REQUEST_JOB,
  REQUEST_TIMEOUT_MINUTES,
  requestLines,
  ROLLOUT_INPUTS,
  ROLLOUT_JOB,
  ROLLOUT_TIMEOUT_MINUTES,
  rolloutLines,
  type DeliveryInput,
  type DeliveryJobSettings,
  type RequestJobSettings,
  type RolloutJobSettings,
} from "@intentius/chant/ci-delivery-jobs";
import { CI_IMAGE, GITHUB_JOB_TOKEN, githubRunsOn, githubSecret, githubSecretEnv } from "@intentius/chant/ci-jobs";
import { CHECKOUT, concurrency, runSteps } from "./ci-jobs";
import { emitOpPipelineYAML, type GithubOpPipelineDoc } from "./generate-op-pipeline";

const dispatchInputs = (inputs: readonly DeliveryInput[]): Record<string, unknown> =>
  Object.fromEntries(inputs.map((i) => [i.name, { description: i.description, required: i.required === true, ...(i.default !== undefined ? { default: i.default } : {}), type: "string" }]));

const inputEnv = (inputs: readonly DeliveryInput[]): Record<string, string> => Object.fromEntries(inputs.map((i) => [i.variable, `\${{ github.event.inputs.${i.name} }}`]));

/** A dispatch can name any branch; the job runs for the default one alone. A schedule has no other. */
const ON_DEFAULT_BRANCH = "github.event_name == 'schedule' || github.ref == format('refs/heads/{0}', github.event.repository.default_branch)";

function deliveryJob(s: DeliveryJobSettings, o: { timeout: number; step: string; env: Record<string, string>; lines: string[] }): Record<string, unknown> {
  const token = s.tokenEnv ? githubSecret(s.tokenEnv) : GITHUB_JOB_TOKEN;
  return {
    if: ON_DEFAULT_BRANCH,
    "runs-on": githubRunsOn(s.runner),
    "timeout-minutes": o.timeout,
    container: s.image ?? CI_IMAGE,
    steps: [
      { uses: CHECKOUT, with: { "fetch-depth": 0, "persist-credentials": false } },
      ...runSteps(s.beforeScript ?? []),
      {
        name: o.step,
        env: { ...githubSecretEnv(s.secrets ?? []), ...(s.tokenEnv ? { [s.tokenEnv]: token } : {}), GITHUB_TOKEN: token, ...o.env },
        run: ["set -eu", ...deliveryGitAuthLines("GITHUB_TOKEN", "GITHUB_SERVER_URL"), ...o.lines].join("\n"),
      },
    ],
  };
}

/** The request workflow, before emission. */
export function buildGithubRequestDoc(s: RequestJobSettings): GithubOpPipelineDoc {
  assertDeliveryJob(s);
  return {
    name: `${s.product}-request`,
    on: { workflow_dispatch: { inputs: dispatchInputs(REQUEST_INPUTS) } },
    // One run per app, or add-on of an app, at a time: two would race to push its branch.
    concurrency: concurrency(`${s.product}-request-\${{ github.event.inputs.app }}-\${{ github.event.inputs.name }}`, false),
    // The branch and the line on chant/lifecycle, and the pull request.
    permissions: s.tokenEnv ? { contents: "read" } : { contents: "write", "pull-requests": "write" },
    jobsDoc: {
      [REQUEST_JOB]: deliveryJob(s, {
        timeout: REQUEST_TIMEOUT_MINUTES,
        step: "Open the pull request from the template",
        env: { ...inputEnv(REQUEST_INPUTS), [REQUEST_ACTOR_VAR]: "${{ github.triggering_actor || github.actor }}" },
        lines: requestLines(s),
      }),
    },
  };
}

/** The rollout workflow, before emission. */
export function buildGithubRolloutDoc(s: RolloutJobSettings): GithubOpPipelineDoc {
  assertDeliveryJob(s);
  return {
    name: `${s.product}-rollout`,
    on: { schedule: [{ cron: s.schedule }], workflow_dispatch: { inputs: dispatchInputs(ROLLOUT_INPUTS) } },
    // One run at a time: two would both see a wave due and race to open it.
    concurrency: concurrency(`${s.product}-rollout`, false),
    // Each wave's branch and pull request, and what says that the wave before it applied.
    permissions: s.tokenEnv ? { contents: "read" } : { contents: "write", "pull-requests": "write", checks: "read", statuses: "read", ...(s.driftSoak ? { issues: "read" } : {}) },
    jobsDoc: {
      [ROLLOUT_JOB]: deliveryJob(s, {
        timeout: ROLLOUT_TIMEOUT_MINUTES,
        step: "Start the named rollout, or continue each one in flight",
        env: inputEnv(ROLLOUT_INPUTS),
        lines: rolloutLines(s),
      }),
    },
  };
}

/** Render the request workflow, `<product>-request.yml`. */
export function generateGithubRequest(s: RequestJobSettings): { name: string; yaml: string } {
  return { name: `${s.product}-request.yml`, yaml: emitOpPipelineYAML(buildGithubRequestDoc(s)) };
}

/** Render the rollout workflow, `<product>-rollout.yml`. */
export function generateGithubRollout(s: RolloutJobSettings): { name: string; yaml: string } {
  return { name: `${s.product}-rollout.yml`, yaml: emitOpPipelineYAML(buildGithubRolloutDoc(s)) };
}
