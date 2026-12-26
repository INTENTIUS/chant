/**
 * A product's review workflow on GitHub and Forgejo (#5709): the `review`
 * and `review-note` jobs of `@intentius/chant/components/product-review`, in
 * a file of their own that the forge runs from the default branch. A pull
 * request's edit of the file does nothing until it merges.
 *
 * GitHub runs it on `workflow_run`, once the pipeline's run of a pull
 * request completes. Forgejo has no `workflow_run`, so there it runs on
 * `pull_request_target`, and the prompt command waits for the plan. The
 * review job checks the head out for its history alone, with no credentials
 * kept, and nothing in the checkout runs.
 */

import { GITHUB_JOB_TOKEN, GITHUB_RUNNER } from "@intentius/chant/ci-jobs";
import { assertProductReview, PRODUCT_REVIEW_JOB, PRODUCT_REVIEW_NOTE_JOB, productReviewOut, productReviewPostScript, productReviewPromptScript, productReviewRunScript, type ProductReviewSpec } from "@intentius/chant/components/product-review";
import { CHECKOUT, downloadArtifactStep, emitWorkflowYAML, UPLOAD_ARTIFACT, type GithubWorkflowDoc } from "./ci-jobs";

/** What the workflow takes beside the review. */
export interface ProductReviewWorkflowOptions extends ProductReviewSpec {
  /** GitHub: the `name:` of the pipeline's workflow, whose completed pull request runs start the review. */
  pipeline: string;
  /** Forgejo: the minutes the prompt command may wait for the plan, on top of `timeoutMinutes`. Default 30. */
  planWaitMinutes?: number;
  /** Comment lines above the document, `#` included. */
  header?: string[];
}

/** The review workflow's document. */
export function buildProductReviewDoc(forge: "github" | "forgejo", o: ProductReviewWorkflowOptions): GithubWorkflowDoc {
  assertProductReview(o);
  const github = forge === "github";
  // What was planned: workflow_run names the pipeline's run, pull_request_target the pull request.
  const head = github ? "${{ github.event.workflow_run.head_sha }}" : "${{ github.event.pull_request.head.sha }}";
  const pr = github ? "${{ github.event.workflow_run.pull_requests[0].number }}" : "${{ github.event.pull_request.number }}";
  const runs = github
    ? "github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.head_repository.full_name == github.repository && (github.event.workflow_run.conclusion == 'success' || github.event.workflow_run.conclusion == 'failure')"
    : "github.event.pull_request.head.repo.full_name == github.repository";
  const artifact = `${o.artifact}-${head}`;
  const out = productReviewOut(o);
  const prompted = "always() && steps.prompt.outcome == 'success'";
  return {
    ...(o.header && o.header.length > 0 ? { header: o.header } : {}),
    name: o.workflow ?? `${o.product} review`,
    on: github ? { workflow_run: { workflows: [o.pipeline], types: ["completed"] } } : { pull_request_target: { types: ["opened", "reopened", "synchronize"] } },
    ...(o.env ? { env: o.env } : {}),
    permissions: { contents: "read" },
    // A pull_request_target run's ref is the default branch's, so each pull request gets a group of its own, and a later push waits.
    ...(github ? {} : { concurrency: { group: `${o.product}-review-\${{ github.event.pull_request.number }}`, "cancel-in-progress": false } }),
    jobsDoc: {
      [PRODUCT_REVIEW_JOB]: {
        if: runs,
        "runs-on": GITHUB_RUNNER,
        container: o.image,
        permissions: { contents: "read", actions: "read", "pull-requests": "read" },
        "timeout-minutes": o.timeoutMinutes + (github ? 0 : (o.planWaitMinutes ?? 30)),
        steps: [
          { name: "Check out the head for its history", uses: CHECKOUT, with: { ref: head, "fetch-depth": 0, "persist-credentials": false } },
          {
            id: "prompt",
            name: "Write the review's prompt",
            shell: "bash",
            env: { [o.vars.defaultBranch]: "${{ github.event.repository.default_branch }}", [o.vars.token]: GITHUB_JOB_TOKEN },
            run: productReviewPromptScript(o),
          },
          // The model's key is in this step alone.
          { name: "Run the review command on the prompt", if: prompted, shell: "bash", env: { [o.keySecret]: `\${{ secrets.${o.keySecret} }}` }, run: productReviewRunScript(o) },
          { name: "Keep the review", if: prompted, uses: UPLOAD_ARTIFACT, with: { name: artifact, path: `${out}/`, "if-no-files-found": "error" } },
        ],
      },
      [PRODUCT_REVIEW_NOTE_JOB]: {
        needs: [PRODUCT_REVIEW_JOB],
        if: `always() && (needs.${PRODUCT_REVIEW_JOB}.result == 'success' || needs.${PRODUCT_REVIEW_JOB}.result == 'failure')`,
        "runs-on": GITHUB_RUNNER,
        container: o.image,
        permissions: { "pull-requests": "write" },
        env: { [o.vars.token]: GITHUB_JOB_TOKEN, [o.vars.pullRequest]: pr, [o.vars.head]: head },
        steps: [
          downloadArtifactStep("Fetch the review", artifact, out),
          { name: "Post the review as a note on the pull request", shell: "bash", run: productReviewPostScript(o, out) },
        ],
      },
    },
  };
}

/** The review workflow on GitHub Actions. */
export function generateProductReviewWorkflow(o: ProductReviewWorkflowOptions): { yaml: string; doc: GithubWorkflowDoc } {
  const doc = buildProductReviewDoc("github", o);
  return { yaml: emitWorkflowYAML(doc), doc };
}
