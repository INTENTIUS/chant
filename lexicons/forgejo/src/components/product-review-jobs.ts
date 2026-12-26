/**
 * A product's review workflow on Forgejo Actions (#5709): the GitHub-shaped
 * document (`buildProductReviewDoc`), on `pull_request_target`, through the
 * Forgejo dialect. Forgejo ignores `permissions:`, so what keeps the token
 * from the review command is its step, which starts without it.
 */

import { buildProductReviewDoc, type ProductReviewWorkflowOptions } from "@intentius/chant-lexicon-github/components/product-review-jobs";
import { emitWorkflowYAML, type GithubWorkflowDoc } from "@intentius/chant-lexicon-github/components/ci-jobs";
import type { ForgejoDialectOptions } from "../dialect";
import { forgejoize } from "./ci-jobs";

export type { ProductReviewWorkflowOptions };

/** The review workflow on Forgejo Actions. `pipeline` names nothing here: the workflow starts on the pull request. */
export function generateForgejoProductReviewWorkflow(o: Omit<ProductReviewWorkflowOptions, "pipeline"> & { pipeline?: string }, dialect: ForgejoDialectOptions = {}): { yaml: string; doc: GithubWorkflowDoc } {
  const { permissions: _ignored, ...github } = buildProductReviewDoc("forgejo", { ...o, pipeline: o.pipeline ?? "" });
  const doc: GithubWorkflowDoc = {
    ...github,
    on: forgejoize(github.on, dialect),
    ...(github.env ? { env: forgejoize(github.env, dialect) } : {}),
    ...(github.concurrency ? { concurrency: forgejoize(github.concurrency, dialect) } : {}),
    jobsDoc: forgejoize(github.jobsDoc, dialect),
  };
  return { yaml: emitWorkflowYAML(doc), doc };
}
