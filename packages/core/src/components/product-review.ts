/**
 * A product's review of a change's plan by a model (#5709): what the review
 * and note jobs run, for every forge. Each lexicon's
 * `components/product-review-jobs` writes the jobs around these scripts.
 *
 * The jobs come from the default branch, never from the change, and run none
 * of its code:
 *
 * - `review` runs the product's prompt command with a token that reads,
 *   which writes `<dir>/prompt.md` and the default branch's tree in
 *   `<dir>/work`, then the review command in that tree, with the prompt on
 *   stdin and the model's key, and without the forge's token. It keeps the
 *   review, the command's exit code and the prompt's digest.
 * - `review-note` runs in a fresh job that never ran the model, checks
 *   nothing out, and runs the product's post command on what was kept.
 *
 * `ScheduledOpSpec.reviewAgent` (#4326) is the other shape: an Op that loads
 * the change's own Op files beside the model, and hands its review on as the
 * job's outputs.
 */

import { FORGE_TOKEN_VARS, restartWithout } from "../ci-handover";
import { OIDC_REQUEST_VARS } from "../ci-identity";

/** The review job and the job that posts its note. */
export const PRODUCT_REVIEW_JOB = "review";
export const PRODUCT_REVIEW_NOTE_JOB = "review-note";

/** The files the review job keeps, under `<dir>/out`. */
export const PRODUCT_REVIEW_FILES = { review: "review.md", exit: "rc", prompt: "prompt.sha256", usage: "usage.json" } as const;

/** The variables the runner puts the job's token and its services in, which the review command never sees. */
export const REVIEW_RUNNER_TOKEN_VARS: readonly string[] = [...FORGE_TOKEN_VARS, "ACTIONS_RUNTIME_TOKEN", ...OIDC_REQUEST_VARS];

/** What a product's review is made of. */
export interface ProductReviewSpec {
  /** The product, in the log and the concurrency group. */
  product: string;
  /** The workflow's name on GitHub and Forgejo. Default `<product> review`. */
  workflow?: string;
  image: string;
  /** Variables of the workflow, on GitHub and Forgejo. */
  env?: Record<string, string>;
  /** The review job's working directory, outside the checkout: an absolute path. */
  dir: string;
  /** The artifact the review is kept in: `<artifact>-<head>` on GitHub and Forgejo. */
  artifact: string;
  /** The product's line that writes `<dir>/prompt.md` and `<dir>/work`, such as `terragucci review prompt`. */
  promptCommand: string;
  /** The model's command line, run by bash in `<dir>/work` with the prompt on stdin; what it prints is the review. */
  reviewCommand: string;
  /** The product's line that posts the note. `{dir}` is the directory the review was fetched into. */
  postCommand: string;
  /** The secret (GitLab: the variable) with the model's key, which the review command alone gets, under the same name. */
  keySecret: string;
  /** Minutes the review job may take. */
  timeoutMinutes: number;
  /** The variables the product's commands read the job's facts from. */
  vars: {
    /** The forge token, in the prompt step and the note job. */
    token: string;
    /** The prompt file, for the review command. */
    prompt: string;
    /** Where the review command may leave its model and cost. */
    usage?: string;
    /** The default branch, for the prompt command. */
    defaultBranch: string;
    /** The pull request and its head, for the post command, on GitHub and Forgejo. */
    pullRequest: string;
    head: string;
  };
}

const VAR = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Refuse a review no job could run, naming the field. */
export function assertProductReview(spec: ProductReviewSpec): void {
  for (const [name, value] of Object.entries({ keySecret: spec.keySecret, ...spec.vars })) {
    if (value !== undefined && !VAR.test(value)) throw new Error(`the product review's ${name} ${JSON.stringify(value)} is not a variable name`);
  }
  if (REVIEW_RUNNER_TOKEN_VARS.includes(spec.keySecret)) throw new Error(`the product review's keySecret ${spec.keySecret} is a forge token, which the review command never gets`);
  for (const field of ["promptCommand", "reviewCommand", "postCommand"] as const) {
    if (!spec[field].trim()) throw new Error(`the product review's ${field} is empty`);
  }
  if (!/^\/[A-Za-z0-9_.\/-]+$/.test(spec.dir) || spec.dir.split("/").includes("..")) throw new Error(`the product review's dir ${JSON.stringify(spec.dir)} is not an absolute path of letters, digits and _.-/`);
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(spec.artifact)) throw new Error(`the product review's artifact ${JSON.stringify(spec.artifact)} is not a name of letters, digits, ., - and _`);
  if (!Number.isInteger(spec.timeoutMinutes) || spec.timeoutMinutes < 1) throw new Error("the product review's timeoutMinutes is a whole number of minutes, 1 or more");
}

/** Where the review job writes what it keeps. */
export const productReviewOut = (spec: Pick<ProductReviewSpec, "dir">): string => `${spec.dir}/out`;

const quoted = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

const before = (spec: ProductReviewSpec): string[] => [
  `mkdir -p ${productReviewOut(spec)}`,
  `cd ${spec.dir}/work || exit 1`,
  `export ${spec.vars.prompt}=${spec.dir}/prompt.md`,
  ...(spec.vars.usage ? [`export ${spec.vars.usage}=${productReviewOut(spec)}/${PRODUCT_REVIEW_FILES.usage}`] : []),
];

const after = (spec: ProductReviewSpec): string[] => {
  const out = productReviewOut(spec);
  return [
    `echo "$?" >${out}/${PRODUCT_REVIEW_FILES.exit}`,
    `sha256sum "$${spec.vars.prompt}" | cut -d' ' -f1 >${out}/${PRODUCT_REVIEW_FILES.prompt}`,
    `echo "${spec.product} review: the review command exited $(cat ${out}/${PRODUCT_REVIEW_FILES.exit}) and printed $(wc -c <${out}/${PRODUCT_REVIEW_FILES.review}) bytes"`,
  ];
};

/** The prompt step's script, in bash. */
export function productReviewPromptScript(spec: ProductReviewSpec): string {
  return `set -uo pipefail\n${spec.promptCommand}`;
}

/**
 * The review step's script on GitHub and Forgejo, in bash. The runner may
 * put the job's token in a step's environment, so the shell starts again
 * without it. The command's exit code is kept as data: a review that failed
 * is a note that says so, never a failed job.
 */
export function productReviewRunScript(spec: ProductReviewSpec): string {
  return [
    restartWithout("bash", REVIEW_RUNNER_TOKEN_VARS, "CHANT_REVIEW_NO_TOKEN"),
    // The forge starts bash with -e; the exit codes are read here.
    "set +e -uo pipefail",
    ...before(spec),
    `( ${spec.reviewCommand} ) <"$${spec.vars.prompt}" >${productReviewOut(spec)}/${PRODUCT_REVIEW_FILES.review}`,
    ...after(spec),
  ].join("\n");
}

/**
 * GitLab's review job script, in bash. GitLab hands every job the project's
 * variables, so the command runs with an environment of its own: the path,
 * the prompt, the usage file, the model's key, and `keep`'s names. The job
 * token leaves the clone's remote first, and what was kept goes under the
 * project directory for the artifact.
 */
export function gitlabProductReviewScript(spec: ProductReviewSpec, keep: readonly string[] = []): string {
  const names = ["PATH", "HOME", "LANG", spec.vars.prompt, ...(spec.vars.usage ? [spec.vars.usage] : []), ...keep, spec.keySecret];
  for (const name of keep) {
    if (!VAR.test(name) || REVIEW_RUNNER_TOKEN_VARS.includes(name)) throw new Error(`the product review keeps ${JSON.stringify(name)}, which is no variable the review command may get`);
  }
  const clean = ["env -i", ...names.map((v) => `${v}="\${${v}:-}"`)].join(" ");
  return [
    "set +e -uo pipefail",
    `${spec.promptCommand} || exit 1`,
    'git remote set-url origin "$CI_SERVER_URL/$CI_PROJECT_PATH.git"',
    ...before(spec),
    `${clean} bash -c ${quoted(spec.reviewCommand)} <"$${spec.vars.prompt}" >${productReviewOut(spec)}/${PRODUCT_REVIEW_FILES.review}`,
    ...after(spec),
    `cd "$CI_PROJECT_DIR" && mkdir -p ${spec.artifact} && cp ${productReviewOut(spec)}/* ${spec.artifact}/`,
  ].join("\n");
}

/** The note job's line. */
export function productReviewPostScript(spec: ProductReviewSpec, dir: string): string {
  return `set -uo pipefail\n${spec.postCommand.replaceAll("{dir}", dir)}`;
}
