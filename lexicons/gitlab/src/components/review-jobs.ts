/**
 * The two jobs of a split review on GitLab (#4544): `ScheduledOpSpec.reviewAgent`.
 *
 * An Op that runs a `reviewAgent` step in `handoff` mode runs the change's
 * code (`chant run` loads the merge request's Op files) beside a model.
 * GitHub and Forgejo keep the write token out of that job with per-job
 * permissions (`lexicons/github/src/components/review-jobs.ts`). GitLab has
 * none: a merge request pipeline is built from the merge request's own files
 * and every job in it gets the project's unprotected variables. So the token
 * stays out of that pipeline altogether, the way the plan note does (#4328):
 *
 * - the review job runs in the merge request pipeline. Its script starts by
 *   unsetting every forge and OIDC token variable
 *   (`GITLAB_DROP_JOB_TOKENS`). It declares no `id_tokens:`, since chant's
 *   lines read none there and GitLab's shell could not keep one from the
 *   change's code (#5715). It keeps the review directory as its artifact. `CHANT_FORGE_TOKEN` is a
 *   protected variable, which a merge request pipeline never gets.
 * - the note job runs in a pipeline of the default branch, built from that
 *   branch's files, that a pipeline schedule (or a person, the API or a
 *   trigger) starts with `CHANT_REVIEW_NOTES` set to `1`. It checks nothing
 *   out (`GIT_STRATEGY: none`), installs the chant release this lexicon
 *   belongs to, and runs `postOpenReviewNotes` with the protected token: for
 *   each open merge request whose newest pipeline's review job succeeded it
 *   reads `review.json` from that job's artifacts as data and posts the note.
 *   The Op's name, the review job's name and the branches come from this
 *   file, never from the artifact.
 *
 * A spec that names the model's key (`reviewAgent: { keyEnv }`) gets a third
 * job in the merge request pipeline, `<job>-model`. The review job unsets the
 * key first and writes the prompt; the model's job checks nothing out, takes
 * the prompt from the artifact and runs the review command with the key.
 */

import { readFileSync } from "node:fs";
import { GITLAB_DROP_JOB_TOKENS } from "@intentius/chant/ci-handover";
import { gitlabDropModelKeys, modelKeyNames } from "@intentius/chant/ci-model-keys";
import { gitlabAccess, gitlabModelEnvironment } from "@intentius/chant/ci-gitlab-secrets";
import { pipelineProduct } from "@intentius/chant/ci-product-words";
import type { OpTrigger } from "@intentius/chant/lexicon";
import { REVIEW_PROMPT_ONLY_ENV, type ReviewModelSettings } from "@intentius/chant/op/activities/review-agent";

/** The variable `reviewAgent` reads its handoff directory from (`REVIEW_DIR_ENV`, review-agent.ts). */
export const REVIEW_DIR_ENV = "CHANT_REVIEW_DIR";

/** Where the review job writes the review, from the directory its script runs in. */
export const REVIEW_DIR = ".chant/review";

/** The variable a pipeline of the default branch is started with to run the note jobs. */
export const GITLAB_REVIEW_NOTES_VAR = "CHANT_REVIEW_NOTES";

/** How long a review artifact is kept: long enough for a schedule to come round and post it. */
const REVIEW_ARTIFACT_EXPIRY = "7 days";

/** The name of the note job beside the Op's own job. */
export function reviewNoteJobName(jobName: string): string {
  return `${jobName}-note`;
}

/** The name of the model's job, when the spec names the model's key. */
export function reviewModelJobName(jobName: string): string {
  return `${jobName}-model`;
}

/**
 * The note job's rule: a pipeline of the default branch that a pipeline
 * schedule, a person, the API or a trigger started with `CHANT_REVIEW_NOTES`
 * set to `1`. A merge request pipeline's own trigger job starts a pipeline
 * whose source is `pipeline`, which this rule leaves out.
 */
export const GITLAB_REVIEW_NOTES_RULE = `$CI_PIPELINE_SOURCE =~ /^(schedule|web|api|trigger)$/ && $${GITLAB_REVIEW_NOTES_VAR} == "1" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH`;

/**
 * Refuse a spec whose review cannot be split the way this shape needs: a
 * trigger with no merge request, a finding-mode that would post from the
 * review job, or an additive scope other than `id-token: write`.
 */
export function assertReviewSplit(name: string, trigger: OpTrigger, findingMode: string, permissions: Record<string, string> | undefined): void {
  if (trigger.kind !== "pull_request") {
    throw new Error(
      `Scheduled Op "${name}" sets reviewAgent, which posts the review as a note on the merge request that triggered the run, but its trigger is "${trigger.kind}". Give it a { kind: "pull_request" } trigger.`,
    );
  }
  if (findingMode !== "report") {
    throw new Error(
      `Scheduled Op "${name}" sets reviewAgent with findingMode "${findingMode}". The review job holds no forge token, and the note job posts from a pipeline of the default branch instead, so the Op's own finding-mode must be "report".`,
    );
  }
  for (const [scope, level] of Object.entries(permissions ?? {})) {
    if (level === "write" && scope !== "id-token") {
      throw new Error(
        `Scheduled Op "${name}" sets reviewAgent and adds the permission "${scope}: write". The review job runs the change's code and may hold only "id-token: write".`,
      );
    }
  }
}

/** The chant release the note job installs: this lexicon's own, which releases in lockstep with `@intentius/chant`. */
export function chantVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: unknown };
  if (typeof pkg.version !== "string" || pkg.version === "") {
    throw new Error("the gitlab lexicon's package.json has no version to pin the review note job's chant to");
  }
  return pkg.version;
}

/** What the note job runs under node. The inputs are JSON literals from this file; nothing comes from the merge request. */
function noteModule(op: string, job: string, artifactDir: string, branches: readonly string[] | undefined): string {
  return [
    'import { forgeFromEnv } from "@intentius/chant/pr-forge";',
    'import { postOpenReviewNotes } from "@intentius/chant/op/activities/review-agent";',
    `const branches = ${JSON.stringify(branches ?? null)} ?? [process.env.CI_DEFAULT_BRANCH];`,
    "const forge = forgeFromEnv(\"gitlab\");",
    "let failed = false;",
    "for (const branch of branches) {",
    `  const { posts, warnings } = await postOpenReviewNotes({ forge, branch, job: ${JSON.stringify(job)}, artifactDir: ${JSON.stringify(artifactDir)}, op: ${JSON.stringify(op)} });`,
    "  for (const p of posts) console.log(`!${p.pr} at ${p.head.slice(0, 12)}: ${p.skipped ?? `posted, risk ${p.risk}`}`);",
    "  for (const w of warnings) { console.error(w); failed = true; }",
    "}",
    "if (failed) process.exitCode = 1;",
  ].join("\n");
}

/** Install the pinned chant outside any checkout, in a directory of its own. */
export const installLines = (version: string, name = "chant-review-note"): string[] => [
  `dir="\${TMPDIR:-/tmp}/${name}"`,
  'mkdir -p "$dir"',
  'cd "$dir"',
  "echo '{\"private\":true}' > package.json",
  `npm install --omit=peer --no-audit --no-fund --loglevel=error @intentius/chant@${version}`,
];

/** The model's job: the prompt from the review job's artifact, chant installed without the key, then the command with it. */
function modelJob(i: GitlabReviewJobsInput, m: ReviewModelSettings): Record<string, unknown> {
  const module = [
    'import { runHandedReview } from "@intentius/chant/op/activities/review-agent";',
    `const { exitCode } = await runHandedReview({ dir: process.env.CI_PROJECT_DIR + ${JSON.stringify(`/${i.artifactDir}`)}, command: ${JSON.stringify(m.command)}, keyEnv: ${JSON.stringify(m.keyEnv)}, timeout: ${m.timeout} });`,
    'console.log(`the review command exited ${exitCode ?? "with no code"}`);',
  ].join("\n");
  return {
    stage: i.stage,
    image: i.image,
    resource_group: reviewModelJobName(i.jobName),
    timeout: `${m.timeout + 10} minutes`,
    // A key scoped to this environment reaches no job that runs the change's code.
    ...gitlabAccess(gitlabModelEnvironment(i.product ?? pipelineProduct())),
    variables: { GIT_STRATEGY: "none" },
    needs: [{ job: i.jobName, artifacts: true }],
    rules: i.rules,
    script: [
      GITLAB_DROP_JOB_TOKENS,
      `chant_model_key="$${m.keyEnv}"; unset ${m.keyEnv}`,
      ...installLines(chantVersion()),
      ["cat > model.mjs <<'MODEL'", module, "MODEL"].join("\n"),
      `${m.keyEnv}="$chant_model_key" node --import tsx model.mjs`,
    ],
    artifacts: { paths: [i.artifactDir], expire_in: REVIEW_ARTIFACT_EXPIRY },
  };
}

/** The note job's script: install the pinned chant outside any checkout and run {@link noteModule} with tsx. */
function noteScript(version: string, module: string): string[] {
  return [
    ...installLines(version),
    ["cat > note.mjs <<'NOTE'", module, "NOTE"].join("\n"),
    "node --import tsx note.mjs",
  ];
}

export interface GitlabReviewJobsInput {
  /** The product whose `<product>-model` environment the model's key is scoped to. Default the active one. */
  product?: string;
  /** The Op's name: what `chant run` targets and what keys the note. */
  name: string;
  /** The review job's name: the Op's job name. */
  jobName: string;
  stage: string;
  image: string;
  /** The review job's `rules:`, the Op's merge request rules. */
  rules: unknown[];
  /** The review job's script after the token unset: cd, setup, before-script, the invocation and the extra script. */
  script: string[];
  /** The Op's own per-job environment (`ScheduledOpSpec.variables`). */
  variables?: Record<string, string>;
  /** The review directory from the repository root: `.chant/review`, under a workspace member's directory for a member. */
  artifactDir: string;
  /** The branches the merge requests merge into, from the trigger; the default branch when absent. */
  branches?: readonly string[];
  /** The model's key and command, which put the model in a job of its own. */
  model?: ReviewModelSettings;
  /** The CI/CD variables that hold AI provider keys, which the review job drops with the model's own. */
  modelKeys?: readonly string[];
}

/** The review job, the model's job when the spec names its key, and the note job of one split review. */
export function gitlabReviewJobs(i: GitlabReviewJobsInput): { review: Record<string, unknown>; model?: Record<string, unknown>; note: Record<string, unknown> } {
  const review = {
    stage: i.stage,
    image: i.image,
    resource_group: i.jobName,
    variables: { ...(i.variables ?? {}), [REVIEW_DIR_ENV]: REVIEW_DIR, ...(i.model ? { [REVIEW_PROMPT_ONLY_ENV]: "1" } : {}) },
    rules: i.rules,
    // The merge request's code runs in this job, so its shell drops every token first, and the model's key.
    // With no `model` the review command runs in this job, so the job keeps the keys: nothing names which one the command reads.
    script: [GITLAB_DROP_JOB_TOKENS, ...(i.model ? gitlabDropModelKeys(modelKeyNames([i.model.keyEnv], i.modelKeys)) : []), ...i.script],
    artifacts: { paths: [i.artifactDir], expire_in: REVIEW_ARTIFACT_EXPIRY },
  };
  const note = {
    stage: i.stage,
    image: i.image,
    resource_group: reviewNoteJobName(i.jobName),
    // Nothing of the repository is needed: the review is read from the review job's artifacts through the API.
    variables: { GIT_STRATEGY: "none" },
    rules: [{ if: GITLAB_REVIEW_NOTES_RULE }],
    script: noteScript(chantVersion(), noteModule(i.name, i.model ? reviewModelJobName(i.jobName) : i.jobName, i.artifactDir, i.branches)),
  };
  return { review, ...(i.model ? { model: modelJob(i, i.model) } : {}), note };
}
