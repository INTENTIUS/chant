/**
 * The release cut of a pipeline with `promote.first` → Forgejo Actions
 * workflow (#5677): the github workflow ({@link buildGithubReleaseCutDoc})
 * under the Forgejo dialect, its `permissions:` dropped. The job token pushes
 * the tag and the ledger and reads the commit statuses.
 */

import { buildGithubReleaseCutDoc } from "@intentius/chant-lexicon-github/components/generate-pipeline-release-cut";
import { emitOpPipelineYAML } from "@intentius/chant-lexicon-github/components/generate-op-pipeline";
import { assertRunnerLabels } from "@intentius/chant/ci-jobs";
import type { PipelineReleaseCutInput } from "@intentius/chant/lexicon";
import type { ForgejoDialectOptions } from "../dialect";
import { forgejoWorkflowDoc } from "./ci-jobs";

/** Render the release cut as one Forgejo Actions workflow, `<pipeline>-release.yml`. */
export function generateForgejoPipelineReleaseCut(input: PipelineReleaseCutInput, dialectOptions: ForgejoDialectOptions = {}): Array<{ name: string; yaml: string }> {
  assertRunnerLabels(`Pipeline "${input.pipeline}" release cut`, "runner", input.runner, "Forgejo");
  return [{ name: `${input.pipeline}-release.yml`, yaml: emitOpPipelineYAML(forgejoWorkflowDoc(buildGithubReleaseCutDoc(input), dialectOptions)) }];
}
