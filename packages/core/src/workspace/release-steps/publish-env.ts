/**
 * `release.workflow.publishEnv`: the variables the publish alone gets, such
 * as a registry token. On GitHub and Forgejo they are the `env:` of the step
 * that runs the publish, as a signing key's are, so no build or test runs
 * with them. On GitLab the frame writes them as the publish job's
 * `variables:` and unsets them in the other jobs.
 */
import type { ReleaseWorkflowFeature } from "./types";

/**
 * The variable the cut job carries the names of `publishEnv` in, separated by
 * commas. `chant release doctor --from cut` reads it: a credential named
 * there is the publish job's, so its absence from the cut is no failure.
 */
export const RELEASE_PUBLISH_ENV_VAR = "CHANT_RELEASE_PUBLISH_ENV";

export const publishEnvFeature: ReleaseWorkflowFeature = {
  name: "publish-env",
  steps: (c) => {
    if (c.job !== "publish" || c.forge === "gitlab") return [];
    const items = Object.entries(c.pipeline.publishEnv ?? {}).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
    return items.length > 0 ? [{ slot: "publishEnv", order: 10, items }] : [];
  },
};
