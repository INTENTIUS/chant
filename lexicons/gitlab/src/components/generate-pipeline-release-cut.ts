/**
 * The release cut of a pipeline with `promote.first` → GitLab CI file
 * (#5677).
 *
 * One file, `<pipeline>-release.gitlab-ci.yml`, with one job, `release-cut`,
 * in the `.post` stage of the pipeline a merge starts, which GitLab runs once
 * the pipeline's other jobs passed. GitLab starts no pipeline whose only jobs
 * are in `.post`, so the file is included beside a job that runs on the
 * merge. The cut is in that pipeline itself, so under `release.green:
 * forge-checks` the command names the jobs it counts (`--own-run-jobs`).
 */

import { assertGitlabBranch, assertRunnerLabels, CI_IMAGE, GITLAB_FULL_HISTORY, gitlabPushRule, gitlabTags, gitlabWavesBranches, PIPELINE_RELEASE_CUT_JOB, PIPELINE_RELEASE_CUT_TIMEOUT_MINUTES } from "@intentius/chant/ci-jobs";
import type { PipelineReleaseCutInput } from "@intentius/chant/lexicon";
import { withGitlabForgeEnvironment } from "@intentius/chant/ci-gitlab-secrets";
import { pipelineProduct } from "@intentius/chant/ci-product-words";
import { emitGitlabFile } from "./ci-jobs";

/** Render the release cut as one GitLab CI file, `<pipeline>-release.gitlab-ci.yml`. */
export function generateGitlabPipelineReleaseCut(input: PipelineReleaseCutInput): Array<{ name: string; yaml: string }> {
  const subject = `Pipeline "${input.pipeline}" release cut`;
  assertRunnerLabels(subject, "runner", input.runner, "GitLab");
  const tags = gitlabTags(input.runner);
  const job = {
    stage: ".post",
    image: input.image ?? CI_IMAGE,
    ...(tags ? { tags } : {}),
    timeout: `${PIPELINE_RELEASE_CUT_TIMEOUT_MINUTES} minutes`,
    // One cut at a time: each reads the release before it for the next version.
    resource_group: `${input.pipeline}-release`,
    variables: { ...GITLAB_FULL_HISTORY },
    rules: gitlabWavesBranches(input).map(({ branch, operand }) => {
      if (branch !== "") assertGitlabBranch(subject, branch);
      return { if: gitlabPushRule(operand) };
    }),
    script: [...(input.beforeScript ?? []), input.command.join(" ")],
  };
  const header = [
    `# chant release cut for "${input.pipeline}": the last job of the pipeline a merge starts.`,
    "# GitLab starts a pipeline when it has a job outside .post, so include this file beside a job that runs on the merge.",
  ];
  return [{ name: `${input.pipeline}-release.gitlab-ci.yml`, yaml: emitGitlabFile(withGitlabForgeEnvironment([[PIPELINE_RELEASE_CUT_JOB, job]], pipelineProduct({ bin: input.command[0] })), header) }];
}
