/**
 * A product's review jobs on GitLab CI (#5709): the `review` and
 * `review-note` jobs of `@intentius/chant/components/product-review`, for a
 * pipeline of the default branch that the product's poll starts for a merge
 * request's head, with `rule`'s variable set. The review command runs with
 * an environment of its own, since GitLab hands every job the project's
 * variables, and the note job checks nothing out.
 */

import { assertProductReview, gitlabProductReviewScript, PRODUCT_REVIEW_JOB, PRODUCT_REVIEW_NOTE_JOB, productReviewPostScript, type ProductReviewSpec } from "@intentius/chant/components/product-review";

/** What the jobs take beside the review. */
export interface GitlabProductReviewOptions extends ProductReviewSpec {
  /** The stage both jobs run in. */
  stage: string;
  /** The `if` of the pipeline they run in, such as `$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH && $TERRAGUCCI_REVIEW_MR`. */
  rule: string;
  /** What the token variable is set to, such as `$CHANT_FORGE_TOKEN`. */
  token: string;
  /** Variables the review command keeps beside the path, the prompt, the usage file and the model's key. */
  keepEnv?: readonly string[];
}

const DELIMITER = "CHANT_REVIEW_SCRIPT";

/** A bash script as one GitLab script line: the runner's shell may be sh. */
function bash(script: string): string {
  if (script.split("\n").includes(DELIMITER)) throw new Error(`the product review's commands hold a line ${DELIMITER}, which ends the script`);
  return `bash <<'${DELIMITER}' || exit $?\n${script}\n${DELIMITER}`;
}

/** The review job and the note job, by name. */
export function gitlabProductReviewJobs(o: GitlabProductReviewOptions): Record<string, Record<string, unknown>> {
  assertProductReview(o);
  const review = {
    stage: o.stage,
    image: o.image,
    rules: [{ if: o.rule }],
    timeout: `${o.timeoutMinutes} minutes`,
    variables: { [o.vars.token]: o.token, [o.vars.defaultBranch]: "$CI_DEFAULT_BRANCH", GIT_DEPTH: "0" },
    script: [bash(gitlabProductReviewScript(o, o.keepEnv))],
    artifacts: { name: o.artifact, when: "always", paths: [`${o.artifact}/`] },
  };
  const note = {
    stage: o.stage,
    image: o.image,
    needs: [PRODUCT_REVIEW_JOB],
    rules: [{ if: o.rule, when: "always" }],
    variables: { [o.vars.token]: o.token, GIT_STRATEGY: "none" },
    script: [bash(productReviewPostScript(o, o.artifact))],
  };
  return { [PRODUCT_REVIEW_JOB]: review, [PRODUCT_REVIEW_NOTE_JOB]: note };
}
