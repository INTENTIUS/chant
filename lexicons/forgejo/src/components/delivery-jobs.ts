/**
 * The `request` and `rollout` jobs of a CI product's delivery → Forgejo
 * Actions workflows: the github documents under the Forgejo dialect, their
 * `permissions:` dropped, since the runner reads none. The job's own token
 * pushes and opens the pull request, or with `tokenEnv` the named secret.
 */

import { buildGithubRequestDoc, buildGithubRolloutDoc } from "@intentius/chant-lexicon-github/components/delivery-jobs";
import { emitOpPipelineYAML } from "@intentius/chant-lexicon-github/components/generate-op-pipeline";
import { REQUEST_JOB, ROLLOUT_JOB, type RequestJobSettings, type RolloutJobSettings } from "@intentius/chant/ci-delivery-jobs";
import { assertRunnerLabels } from "@intentius/chant/ci-jobs";
import type { ForgejoDialectOptions } from "../dialect";
import { forgejoWorkflowDoc } from "./ci-jobs";

/** Render the request workflow, `<product>-request.yml`. */
export function generateForgejoRequest(s: RequestJobSettings, dialectOptions: ForgejoDialectOptions = {}): { name: string; yaml: string } {
  assertRunnerLabels(`${s.product}'s ${REQUEST_JOB} job`, "runner", s.runner, "Forgejo");
  return { name: `${s.product}-request.yml`, yaml: emitOpPipelineYAML(forgejoWorkflowDoc(buildGithubRequestDoc(s), dialectOptions)) };
}

/** Render the rollout workflow, `<product>-rollout.yml`. */
export function generateForgejoRollout(s: RolloutJobSettings, dialectOptions: ForgejoDialectOptions = {}): { name: string; yaml: string } {
  assertRunnerLabels(`${s.product}'s ${ROLLOUT_JOB} job`, "runner", s.runner, "Forgejo");
  return { name: `${s.product}-rollout.yml`, yaml: emitOpPipelineYAML(forgejoWorkflowDoc(buildGithubRolloutDoc(s), dialectOptions)) };
}
