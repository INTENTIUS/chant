/**
 * The release cut of a pipeline whose stages all take a release by a promote
 * (`promote.first`, #5677) → GitHub Actions workflow.
 *
 * A merge applies nothing there, so no wave cuts the release after it. This
 * workflow, `<pipeline>-release.yml`, does: one job, `release-cut`, on a push
 * to the pipeline's branch, running the command core's `releaseCutHook`
 * gives. It reads the checks of the merge commit under `release.green:
 * forge-checks`, so beside `contents: write`, for the version tag and the
 * line on `chant/lifecycle`, the job reads checks, commit statuses and
 * workflow runs. The forgejo generator reuses
 * {@link buildGithubReleaseCutDoc}.
 */

import type { PipelineReleaseCutInput } from "@intentius/chant/lexicon";
import { CI_IMAGE, githubRunsOn, githubWavesBranchIf, PIPELINE_RELEASE_CUT_JOB, PIPELINE_RELEASE_CUT_TIMEOUT_MINUTES, pushBranches } from "@intentius/chant/ci-jobs";
import { checkoutStep, concurrency, jobTokenEnv, runSteps } from "./ci-jobs";
import { emitOpPipelineYAML, type GithubOpPipelineDoc } from "./generate-op-pipeline";

/** What the job may do: push the tag and the ledger, and read what `forge-checks` reads. */
export const RELEASE_CUT_PERMISSIONS = { contents: "write", actions: "read", checks: "read", statuses: "read" } as const;

/** The workflow document, before emission. */
export function buildGithubReleaseCutDoc(input: PipelineReleaseCutInput): GithubOpPipelineDoc {
  return {
    name: `${input.pipeline} release`,
    on: { push: { branches: input.defaultBranch === true ? ["**"] : pushBranches(input.branches) } },
    // One cut at a time: each reads the release before it for the next version. With defaultBranch the workflow
    // starts on every branch's push, so the group carries the ref and another branch's push replaces no waiting cut.
    concurrency: concurrency(`${input.pipeline}-release${input.defaultBranch === true ? "-${{ github.ref }}" : ""}`, false),
    permissions: { ...RELEASE_CUT_PERMISSIONS },
    jobsDoc: {
      [PIPELINE_RELEASE_CUT_JOB]: {
        ...(input.defaultBranch === true ? { if: githubWavesBranchIf(input) } : {}),
        "runs-on": githubRunsOn(input.runner),
        "timeout-minutes": PIPELINE_RELEASE_CUT_TIMEOUT_MINUTES,
        container: input.image ?? CI_IMAGE,
        steps: [checkoutStep(true), ...runSteps(input.beforeScript ?? []), { name: "Cut the release", env: jobTokenEnv(), run: input.command.join(" ") }],
      },
    },
  };
}

/** Render the release cut as one GitHub Actions workflow, `<pipeline>-release.yml`. */
export function generateGithubPipelineReleaseCut(input: PipelineReleaseCutInput): Array<{ name: string; yaml: string }> {
  return [{ name: `${input.pipeline}-release.yml`, yaml: emitOpPipelineYAML(buildGithubReleaseCutDoc(input)) }];
}
