/**
 * Generate mode — Op → GitLab CI YAML (#927, #2084, #2256).
 *
 * The Op counterpart to `./generate-pipeline.ts` (#563): that module
 * synthesizes a deploy-time component graph as one `.gitlab-ci.yml`; this one
 * synthesizes one job per Op, selected by its own `rules:`.
 *
 * What GitLab genuinely lacks is in-file cron. A schedule is a project-level
 * object (Settings → CI/CD → Schedules) that runs the project's *existing*
 * `.gitlab-ci.yml` with a chosen cron and CI/CD variables, so a cron-triggered
 * Op becomes a job gated on `$CI_PIPELINE_SOURCE == "schedule"` plus a per-Op
 * selector variable, and the generated file's header says what to set up. What
 * GitLab does not lack, and what this generator wrongly refused until #2256,
 * is the other two triggers (#2084): `$CI_PIPELINE_SOURCE` distinguishes
 * `merge_request_event` from `push` on every pipeline, and `rules:` selects a
 * job on either. So:
 *
 *  - `cron` → `$CI_PIPELINE_SOURCE == "schedule" && $CHANT_SCHEDULED_OP ==
 *    "<name>"`, unchanged;
 *  - `pull_request` → `$CI_PIPELINE_SOURCE == "merge_request_event"`, with the
 *    branch filter mapped to `$CI_MERGE_REQUEST_TARGET_BRANCH_NAME`, which is
 *    the branch the merge request would merge INTO — the same thing github's
 *    `on.pull_request.branches` filters on;
 *  - `push` → `$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH ==
 *    "<branch>"`, defaulting to the same `main` github's generator assumes.
 *
 * Two or more branches are two or more rule entries, because `rules:` is an
 * OR over its entries and a regex alternation would need every branch name
 * escaped into a pattern.
 *
 * Every job carries a `resource_group`, GitLab's stand-in for github's per-Op
 * `concurrency` group: one run at a time per Op, the next one queued rather
 * than cancelled. On an apply job that is also what stops two runs racing for
 * the same state lock.
 *
 * Unlike github, all of this lands in ONE file. A GitHub trigger is
 * workflow-scoped, so an Op there needs its own workflow; a GitLab trigger is
 * job-scoped, so the whole set is one document with one job apiece.
 *
 * Each job runs exactly one invocation, `chant run <name>` by default — never
 * inlined audit/reconcile logic. The finding-mode is already baked into the
 * Op's own activity args at build time by the composite that created it; this
 * generator only wires what the mode needs to act.
 *
 * `findingMode: "comment"` works here since #2256: `reconcilePr` writes a
 * merge-request note when the run is a `merge_request_event` pipeline, by the
 * same hidden-marker edit-in-place recipe it uses on a GitHub pull request.
 * What survives of the old blanket refusal is the constraint github already
 * has — the mode posts onto the merge request that triggered the run, so a
 * cron or push job carrying it is refused by name at build time rather than
 * emitted to fail at its Report step ({@link assertTriggerSupportsMode}).
 * GitLab has no per-job `permissions:` concept, so the note's write access
 * comes from a `GITLAB_TOKEN` CI/CD variable, which the header names.
 *
 * #2242's two per-Op options cross over one and a half times. A `setup` entry
 * spelled `{ uses }` is a GitHub Actions marketplace action; GitLab CI has
 * `script` and nothing else, so there is no shape to translate it into and it
 * is refused by name. A `{ run }` entry translates exactly, and is emitted
 * ahead of the `beforeScript` lines — in `script:` rather than
 * `before_script:`, which is where `./generate-pipeline.ts` puts the same
 * option's lines in this same lexicon, and which concatenates identically at
 * run time. An additive `permissions` map has exactly one entry with a GitLab
 * meaning: `id-token: write` becomes an `id_tokens:` declaration ({@link
 * gitlabIdTokens}), the OIDC surface the old refusal already named as the shape
 * to reach for. Every other scope is still refused, because there is no
 * per-job token-scope mapping to put it in and a silently dropped scope emits
 * a job that reads as granted and runs with nothing.
 *
 * A spec's `environment` (#2257) does cross, because GitLab has the concept
 * under the same key and with the same two fields: `environment: { name, url
 * }` on the job, an environment object in the project, and — on a protected
 * environment — an approval rule that holds the deployment job until an
 * approver releases it. So the reviewer gate the option exists for is
 * expressible here, unlike the `uses` setup step above, and it is emitted
 * rather than refused. What GitLab does not have is any way for this file to
 * declare the protection: an environment's approval rules are project
 * settings (Settings > CI/CD > Protected environments), exactly as GitHub's
 * required reviewers are repository settings, so the generated header names
 * the environment to protect the way it already names the schedule to create.
 * chant's own gate (#2119) runs inside the job either way.
 *
 * The gated apply (#2243) lands in the two surfaces GitLab has. `chant run`
 * returns 3 when a run stops at an unapproved gate, so a push-to-default apply
 * would paint the branch red on every merge until someone approves; the push
 * job runs with `--gated-exit 0`, mapping that one outcome and nothing else.
 * Where GitHub Actions gets the pending block on its run page through
 * `GITHUB_STEP_SUMMARY`, GitLab has no step summary at all, so the job sets
 * `CHANT_GATE_SUMMARY` to a path it also declares under `artifacts:` and the
 * block is downloadable from the pipeline. The human render is already in the
 * job log, since the invocation carries no `--json`. There is no follow-up
 * notice job: it would need a forge API call and a token this generator does
 * not require of a `report`-mode Op.
 *
 * A spec's own `variables` (#2290) is the one per-Op option that is cheap
 * here rather than merely possible: this generator already puts a job-level
 * `variables:` block on a gated job (`CHANT_GATE_SUMMARY` above), so a spec's
 * own entries merge into the same mapping instead of asking for a shape
 * GitLab has no concept of. `options.variables` (forge-wide) is unaffected —
 * it keeps landing on the file's own top-level `variables:`, read by every
 * job the way a GitLab CI/CD variable always is — and a spec's own entry wins
 * the job over a same-named top-level one, the ordinary variable-precedence
 * GitLab already gives a job over the pipeline. `CHANT_GATE_SUMMARY` itself is
 * internal and always wins at the job over a same-named spec entry, so a
 * caller cannot point the gate block somewhere the `artifacts:` declaration
 * beside it does not also point.
 *
 * `reviewAgent` (#4544) splits the review in two, as on GitHub and Forgejo,
 * with GitLab's own shape (`./review-jobs.ts`). The review job runs in the
 * merge request pipeline, unsets every forge token variable and keeps the
 * review as its artifact. Its note job runs in a pipeline of the default
 * branch that a schedule starts with `CHANT_REVIEW_NOTES` set to `1`, checks
 * nothing out and posts each open merge request's review with the protected
 * `CHANT_FORGE_TOKEN`. The header says to create that schedule and protect
 * the token.
 */

import {
  assertGitlabEnvironment,
  CI_IMAGE,
  ciJobName,
  environmentDoc,
  fillCommand,
  gitlabIdTokens,
  gitlabRules,
  gitlabSetupScript,
  gitlabTags,
  assertRunnerLabels,
  nonEmpty,
  pushBranches,
} from "@intentius/chant/ci-jobs";
import { memberGitlabChanges, memberRepoPath, memberShellDir, resolveOpTrigger, scheduledOpArtifacts } from "@intentius/chant/lexicon";
import type {
  ComponentPipelineOptions as GenerateGitlabOpOptions,
  OpEnvironment,
  OpFindingMode,
  OpPipelineJob,
  OpPipelineResult as GenerateGitlabOpResult,
  OpTrigger,
  PipelineMember,
  ScheduledOpArtifact,
  ScheduledOpSpec,
} from "@intentius/chant/lexicon";

import { emitGitlabFile } from "./ci-jobs";
import { reviewModelSettings } from "@intentius/chant/op/activities/review-agent";
import { assertReviewSplit, GITLAB_REVIEW_NOTES_VAR, gitlabReviewJobs, REVIEW_DIR, reviewModelJobName, reviewNoteJobName } from "./review-jobs";
import { AGENT_ALERT_SCHEDULE, AGENT_DIR, AGENT_KEY_ENV, isFactTrigger, resolveAgentSpec } from "@intentius/chant/ci-agent";
import { gitlabDropModelKeys, modelKeyNames } from "@intentius/chant/ci-model-keys";
import { withGitlabForgeEnvironment } from "@intentius/chant/ci-gitlab-secrets";
import { activeProductWords, pipelineProduct } from "@intentius/chant/ci-product-words";
import { TRIGGER_GUARD_RULE, triggerPipelineWarnings } from "./trigger-pipeline-jobs";
import { gitlabAgentHeader, gitlabAgentJobs, gitlabAgentPrepareJobName, gitlabAgentPushJobName, gitlabAlertAgentRules, gitlabFactAgentRules,gitlabDriftArtifacts, gitlabDriftRunLines } from "./agent-jobs";
import { gitlabCommitHeader, gitlabCommitJobs, gitlabCommitPushJobName, gitlabFindingArtifacts, gitlabFindingRunLines } from "./commit-jobs";
import { COMMIT_DIR, resolveCommitSpec } from "@intentius/chant/ci-commit";
import { assertScheduledOpCloud, driftIsReported, scheduledOpUpdateJobName } from "@intentius/chant/scheduled-op-cloud";
import { mergeRequestJobName } from "@intentius/chant/ci-merge-request-job";
import { applyStage } from "@intentius/chant/ci-apply-stage";
import { gitlabTradeIdTokens, gitlabTradeLines, TRADE_SPEC_ENV } from "@intentius/chant/ci-identity";
import { CHANT_EXIT } from "@intentius/chant/exit-codes";

export type { GenerateGitlabOpOptions, GenerateGitlabOpResult };

/**
 * Default stage every generated job runs in, and the default base of the
 * generated file's name (#2293). Overridable via `options.opsStage` (and the
 * file name separately via `options.opsFileName`) — see
 * {@link GenerateGitlabOpOptions} (`ComponentPipelineOptions` in
 * `../../../../packages/core/src/lexicon.ts`).
 *
 * `"scheduled-ops"` before #2293: a constant from when this generator was
 * cron-only, left in place through #2084/#2256 even after every
 * merge-request and push job started sharing it, so a GitLab UI showed
 * `live-check`/`live-plan`/`live-apply`/`live-adopt` grouped under a stage
 * called "scheduled" and a consuming project's `include:` named a file that
 * said the opposite of what it held.
 */
const DEFAULT_STAGE = "ops";

/** The CI/CD variable a Pipeline Schedule sets to select which job it runs. */
const SELECTOR_VAR = "CHANT_SCHEDULED_OP";

/**
 * `chant run` returns 3 when a run stops at an unapproved gate; `--gated-exit
 * 0` maps that one outcome to success (#2243). `push` only — a cron watch or
 * a merge-request plan that stops at a gate is a signal, not noise on a merge.
 */
const GATED_EXIT_FLAG = ["--gated-exit", "0"];

/** The variable core's `writeGatedRunSummary` writes the pending-gate block to when the forge sets no step summary (#2256). */
const GATE_SUMMARY_VAR = "CHANT_GATE_SUMMARY";

/** How long a pending-gate artifact is worth keeping: long enough to outlive the approval it is waiting for. */
const GATE_ARTIFACT_EXPIRY = "30 days";

/** Refuse a blank `opsStage` (#2293): every job's `stage:` and the top-level `stages:` entry would otherwise be an empty string. */
function assertOpsStage(stage: string): void {
  if (stage.trim() === "") {
    throw new Error(
      `The gitlab Op generator's \`opsStage\` option is empty. Name the stage every generated job shares, ` +
        `or drop the option to keep the default "${DEFAULT_STAGE}".`,
    );
  }
}

/** Refuse a blank `opsFileName` (#2293): `main.ts` in a consuming project writes `result.files[].name` straight to disk. */
function assertOpsFileName(fileName: string): void {
  if (fileName.trim() === "") {
    throw new Error(
      `The gitlab Op generator's \`opsFileName\` option is empty. Name the generated file, or drop the ` +
        `option to derive it from \`opsStage\`.`,
    );
  }
}

/**
 * Refuse `findingMode: "comment"` on a trigger that has no merge request
 * (#2231, #2256). The mode's activity reads the merge request out of the
 * pipeline's own variables at run time, so a cron- or push-triggered job
 * carrying it would generate fine and then fail on every run. Refusing here
 * names the Op, the mode and the trigger at build time instead — the same
 * refusal github's generator makes, on the same terms.
 */
function assertTriggerSupportsMode(name: string, mode: OpFindingMode, trigger: OpTrigger): void {
  if (mode !== "comment" || trigger.kind === "pull_request") return;
  throw new Error(
    `Scheduled Op "${name}" has findingMode "comment", which posts its finding as a note on the merge ` +
      `request that triggered the run, but its trigger is "${trigger.kind}". A ${trigger.kind} pipeline has ` +
      `no merge request to post on. Give it a { kind: "pull_request" } trigger, or use findingMode "issue" ` +
      `or "merge-request".`,
  );
}

/**
 * The follow-up line an Op with an `environment` adds under its own header
 * line (#2257). The `environment:` key on the job binds it to the
 * environment; it cannot declare the approval rule, which is a project
 * setting, so the header says where that is set the same way it says where a
 * schedule is created.
 */
function environmentLine(environment: OpEnvironment): string {
  return (
    `#     deploys to environment "${environment.name}" — protect it under Settings > CI/CD >` +
    " Protected environments to require an approval before the job runs"
  );
}

/** The artifact path a push job's pending-gate block is written to (#2243, #2256). */
function gateSummaryPath(jobName: string): string {
  return `chant-gate-${jobName}.md`;
}

/** One line per Op in the generated file's header comment, naming what fires it. */
function headerLineFor(
  spec: ScheduledOpSpec,
  trigger: OpTrigger,
  jobName: string,
  mode: OpFindingMode,
): string {
  const tokenNote =
    mode === "report" ? "" : " — needs a GITLAB_TOKEN CI/CD variable (masked, scope: api)";
  switch (trigger.kind) {
    case "cron":
      return spec.gitlab?.scheduleRule !== undefined
        ? `#   ${jobName}: cron "${trigger.schedule}", a schedule that matches ${spec.gitlab.scheduleRule}, finding-mode ${mode}${tokenNote}`
        : `#   ${jobName}: cron "${trigger.schedule}", ${SELECTOR_VAR}="${spec.name}", finding-mode ${mode}${tokenNote}`;
    case "pull_request": {
      const onto = trigger.branches?.length ? trigger.branches.join(", ") : "any branch";
      return `#   ${jobName}: merge_request_event onto ${onto}, finding-mode ${mode}${tokenNote}`;
    }
    case "push": {
      const branches = pushBranches(trigger.branches);
      // #4169: GitLab cancels a waiting pipeline when a newer commit's starts, under the project's auto-cancel setting.
      const build =
        trigger.build === "newest"
          ? "; builds the newest commit and each ci/build/<sha> tag: keep Settings > CI/CD > Auto-cancel redundant pipelines on"
          : trigger.build === "every"
            ? "; builds every commit: turn Settings > CI/CD > Auto-cancel redundant pipelines off"
            : "";
      return (
        `#   ${jobName}: push to ${branches.join(", ")}, finding-mode ${mode}${tokenNote}` +
        ` — a gated apply stays green, its pending gate in the log and in ${gateSummaryPath(jobName)}${build}`
      );
    }
  }
}

/**
 * Synthesize one `.gitlab-ci.yml` job per Op, all in a single file (a GitLab
 * trigger is job-scoped — see the module doc). Wired into core's Op generate
 * mode via the gitlab lexicon plugin's `generateOpPipeline` (../plugin.ts).
 */
export function generateGitlabOpPipeline(
  ops: ScheduledOpSpec[],
  options: GenerateGitlabOpOptions = {},
): GenerateGitlabOpResult {
  const image = options.image ?? CI_IMAGE;
  const runCommand = options.runCommand ?? ["chant", "run", "{name}"];
  const beforeScript = options.beforeScript ?? [];
  const extraScript = options.extraScript ?? [];
  const stage = options.opsStage ?? DEFAULT_STAGE;
  assertOpsStage(stage);
  const baseFileName = options.opsFileName ?? `${stage}.gitlab-ci.yml`;
  assertOpsFileName(baseFileName);
  // A workspace member's file, jobs and resource groups carry its name
  // (#2542): the root .gitlab-ci.yml includes every member's file, and job
  // names share one namespace across them.
  const member = options.member;
  const fileName = member ? `${member.name}-${baseFileName}` : baseFileName;
  const jobPrefix = member ? `${member.name}-` : "";
  const changes = member ? memberGitlabChanges(member, member.fileDir ? `${member.fileDir}/${fileName}` : undefined) : undefined;
  const cdLine = member && member.dir !== "." && member.dir !== "" ? [`cd ${memberShellDir(member)}`] : [];

  const jobs: OpPipelineJob[] = [];
  const doc: Record<string, unknown> = { stages: [stage], ...nonEmpty("variables", options.variables) };

  const opLines: string[] = [];
  let anyCron = false;
  let anyReview = false;
  // The note job of each split review (#4544), emitted after the Op jobs.
  const noteJobs: string[] = [];
  const words = activeProductWords();
  const product = pipelineProduct();
  // GitLab hands a project's variables to every job, so each job that runs a merge request's code drops the model keys
  // the caller names and the ones this file's reviews and agents read.
  const modelKeys = modelKeyNames(options.modelKeys, ...ops.map((s) => [...(typeof s.reviewAgent === "object" ? [s.reviewAgent.keyEnv] : []), ...(s.agent ? [s.agent.keyEnv ?? AGENT_KEY_ENV] : [])]));

  /** A comment or fact agent's jobs, the one that decides before the ones after it. */
  const placeAgent = (jobName: string, prepare: Record<string, unknown> | undefined, agent: Record<string, unknown>, push: Record<string, unknown>): void => {
    doc[jobName] = agent;
    for (const [name, job] of [[gitlabAgentPrepareJobName(jobName), prepare], [gitlabAgentPushJobName(jobName), push]] as const) {
      if (!job) continue;
      doc[name] = job;
      noteJobs.push(name);
    }
  };

  for (const spec of ops) {
    const subject = `Scheduled Op "${spec.name}"`;
    // #4622: what the Op's job keeps after its run. A split review and a comment agent have no single job to keep it from.
    const artifacts = scheduledOpArtifacts(spec);
    if (artifacts.length > 0 && (spec.reviewAgent || spec.agent?.on === "comment")) {
      throw new Error(`${subject} sets artifacts, which a reviewAgent split or a comment agent does not keep; put them on a cron, push or pull_request Op.`);
    }
    // #4631: the job's cloud identities and the update on drift, checked before anything renders.
    assertScheduledOpCloud(spec);
    if (spec.update?.permissions && Object.keys(spec.update.permissions).length > 0) {
      throw new Error(`${subject}: update.permissions has no GitLab form; a GitLab job's token scopes are the project's (contents: write included: whether a job token may push is a project setting), and its cloud identity is update.cloud.`);
    }
    // #4616: GitLab picks a runner by tags.
    assertRunnerLabels(subject, "runner", spec.runner, "GitLab");
    const tags = gitlabTags(spec.runner);
    const setupScript = gitlabSetupScript(subject, spec.setup);
    // #4722: a comment commit job is its own pair of jobs, in a pipeline of the default branch; the spec's trigger is not read.
    if (spec.commit?.on === "comment") {
      if (spec.agent) throw new Error(`${subject} sets a comment commit job and an agent; a comment commit job is a pair of jobs of its own, so give the agent its own spec.`);
      if (spec.commit.mergeBase) throw new Error(`${subject} sets mergeBase on a comment commit job, which GitLab runs in a pipeline of the default branch that cannot read the merge request's target branch; use on: "check" with gitlabCheck, or merge the base by hand.`);
      const settings = resolveCommitSpec(spec.name, spec.commit, words.product);
      const jobName = jobPrefix + ciJobName(spec.name);
      jobs.push({ jobName, op: spec.name, trigger: { kind: "pull_request" }, findingMode: "report" });
      opLines.push(...gitlabCommitHeader(jobName, settings, spec.commit.tokenEnv));
      const { commit, push, run } = gitlabCommitJobs({
        jobName,
        stage,
        image,
        settings,
        ...(spec.runner !== undefined ? { runner: spec.runner } : {}),
        script: [...setupScript, ...beforeScript],
        modelKeys,
        ...(spec.commit.tokenEnv ? { tokenEnv: spec.commit.tokenEnv } : {}),
        ...(words.bin ? { bin: words.bin } : {}),
      });
      doc[jobName] = commit;
      doc[mergeRequestJobName(jobName)] = run!;
      const pushName = gitlabCommitPushJobName(jobName);
      doc[pushName] = push;
      noteJobs.push(mergeRequestJobName(jobName), pushName);
      continue;
    }
    // #5329, #5357: a fact agent is its own pair of jobs: an alert agent's in a pipeline the relay's trigger token starts, every one's in its schedule.
    if (spec.agent && isFactTrigger(spec.agent.on)) {
      const settings = resolveAgentSpec(spec.name, spec.agent, words.product);
      const jobName = jobPrefix + ciJobName(spec.name);
      const given = spec.trigger ?? (spec.schedule ? { kind: "cron" as const, schedule: spec.schedule } : undefined);
      if (spec.agent.on === "schedule" && !given) throw new Error(`${subject} sets a scheduled agent; give it a cron trigger, the schedule it runs on.`);
      const trigger = given ?? { kind: "cron" as const, schedule: AGENT_ALERT_SCHEDULE };
      const what = spec.agent.on === "alert" ? "an alert agent, which runs when the relay starts it and on a schedule" : spec.agent.on === "apply-failed" ? "a failed-apply agent, which runs on a schedule" : spec.agent.on === "verify-failed" ? "a failed-verify agent, which runs on a schedule" : "a scheduled agent, which runs on its cron";
      if (trigger.kind !== "cron") throw new Error(`${subject} sets ${what}; give it a cron trigger${spec.agent.on === "schedule" ? "" : " or none"}.`);
      anyCron = true;
      jobs.push({ jobName, op: spec.name, trigger, findingMode: "report" });
      opLines.push(...gitlabAgentHeader(jobName, settings, spec.agent.tokenEnv));
      const { prepare, agent, push } = gitlabAgentJobs({
        jobName,
        stage,
        image,
        settings,
        product,
        ...(spec.runner !== undefined ? { runner: spec.runner } : {}),
        script: [...setupScript, ...beforeScript],
        modelKeys,
        ...(spec.agent.tokenEnv ? { tokenEnv: spec.agent.tokenEnv } : {}),
        ...(words.bin ? { bin: words.bin } : {}),
        alertRules: spec.agent.on === "alert" ? gitlabAlertAgentRules(spec.name, SELECTOR_VAR) : gitlabFactAgentRules(spec.name, SELECTOR_VAR),
      });
      placeAgent(jobName, prepare, agent, push);
      continue;
    }
    // #4616: the comment agent is its own pair of jobs, in a pipeline of the default branch; the spec's trigger is not read.
    if (spec.agent?.on === "comment") {
      const settings = resolveAgentSpec(spec.name, spec.agent, words.product);
      const jobName = jobPrefix + ciJobName(spec.name);
      jobs.push({ jobName, op: spec.name, trigger: { kind: "pull_request" }, findingMode: "report" });
      opLines.push(...gitlabAgentHeader(jobName, settings, spec.agent.tokenEnv));
      const { prepare, agent, push } = gitlabAgentJobs({
        jobName,
        stage,
        image,
        settings,
        product,
        ...(spec.runner !== undefined ? { runner: spec.runner } : {}),
        script: [...setupScript, ...beforeScript],
        modelKeys,
        ...(spec.agent.tokenEnv ? { tokenEnv: spec.agent.tokenEnv } : {}),
        ...(words.bin ? { bin: words.bin } : {}),
      });
      placeAgent(jobName, prepare, agent, push);
      continue;
    }
    const declaredIdTokens = gitlabIdTokens(spec.name, spec.permissions);
    // #4631: a cloud trade takes an id token per cloud, beside the ones the spec declares.
    const chantIdTokens = spec.cloud ? { ...(declaredIdTokens ?? {}), ...gitlabTradeIdTokens(spec.cloud) } : declaredIdTokens;
    // #4753: the spec's own named tokens, beside chant's.
    const ownIdTokens = spec.gitlab?.idTokens;
    for (const name of Object.keys(ownIdTokens ?? {})) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`${subject}: gitlab.idTokens names "${name}", which is not a variable name`);
      if (chantIdTokens && name in chantIdTokens) throw new Error(`${subject}: gitlab.idTokens names ${name}, which chant declares for this job already`);
    }
    const idTokens = ownIdTokens && Object.keys(ownIdTokens).length > 0 ? { ...(chantIdTokens ?? {}), ...ownIdTokens } : chantIdTokens;
    const update = spec.update;
    const findingMode = spec.findingMode ?? "report";
    const trigger = resolveOpTrigger(spec);
    assertTriggerSupportsMode(spec.name, findingMode, trigger);
    // A split review (#4544): the merge request pipeline runs the model with no forge token, and a pipeline of the default branch posts.
    const split = Boolean(spec.reviewAgent);
    const reviewModel = reviewModelSettings(spec.name, spec.reviewAgent);
    if (split) assertReviewSplit(spec.name, trigger, findingMode, spec.permissions);
    // #5715: the review job declares no id_tokens; a token the spec names itself is refused rather than left out unsaid.
    if (split && ownIdTokens && Object.keys(ownIdTokens).length > 0) {
      throw new Error(`${subject} sets reviewAgent and gitlab.idTokens (${Object.keys(ownIdTokens).join(", ")}). The review job runs the change's code, so it holds no OIDC token.`);
    }
    if (trigger.kind === "cron") anyCron = true;
    const driftAgent = spec.agent?.on === "drift" ? resolveAgentSpec(spec.name, spec.agent, words.product) : undefined;
    if (driftAgent && (split || trigger.kind === "push")) {
      throw new Error(`${subject} sets a drift agent, which follows a drift check's run; give it a cron or pull_request trigger and no reviewAgent.`);
    }

    // #4722: a check commit job follows the Op's job in the merge request pipeline. Off by default on GitLab: the push token is a protected variable.
    const checkCommit = spec.commit?.on === "check" ? resolveCommitSpec(spec.name, spec.commit, words.product) : undefined;
    if (checkCommit && spec.commit?.gitlabCheck !== true) {
      throw new Error(`${subject} sets a check commit job, which is off on GitLab: its push token is a protected variable, which a merge request pipeline of an unprotected branch does not get. Set commit.gitlabCheck to true once the token reaches those pipelines, or use on: "comment".`);
    }
    if (checkCommit && (trigger.kind !== "pull_request" || split || driftAgent || update)) {
      throw new Error(`${subject} sets a check commit job, which follows the check's run on a merge request; give it a pull_request trigger and no reviewAgent, drift agent or update.`);
    }

    const jobName = jobPrefix + ciJobName(spec.name);
    jobs.push({ jobName, op: spec.name, trigger, findingMode });
    opLines.push(headerLineFor(spec, trigger, jobName, findingMode));
    if (split) {
      anyReview = true;
      opLines.push(
        (reviewModel
          ? `#     reviewAgent: the review job holds no forge token and no ${reviewModel.keyEnv}; ${reviewModelJobName(jobName)} runs the model with it and keeps the review; ${reviewNoteJobName(jobName)} posts it`
          : `#     reviewAgent: the review job holds no forge token and keeps its review as an artifact; ${reviewNoteJobName(jobName)} posts it`) +
          ` from a pipeline of the default branch started with ${GITLAB_REVIEW_NOTES_VAR}="1"`,
      );
    }
    if (spec.environment) {
      assertGitlabEnvironment(spec.name, spec.environment);
      opLines.push(environmentLine(spec.environment));
    }

    // A push job is the one a gate would otherwise paint red on every merge
    // (#2243). Every other trigger keeps the plain one-line invocation.
    if (spec.gitlab?.scheduleRule !== undefined && (trigger.kind !== "cron" || spec.gitlab.scheduleRule.trim() === "")) {
      throw new Error(`${subject}: gitlab.scheduleRule picks the pipeline schedule of a cron trigger, and is a non-empty rules: if: expression`);
    }
    const rules = spec.gitlab?.scheduleRule !== undefined ? [{ if: spec.gitlab.scheduleRule }] : gitlabRules(subject, trigger, { variable: SELECTOR_VAR, value: spec.name });
    const gated = trigger.kind === "push";
    const runParts = fillCommand(runCommand, spec.name);
    const invocation = gated ? [...runParts, ...GATED_EXIT_FLAG] : runParts;
    const gateSummary = gateSummaryPath(jobName);

    // Per-Op credentials (#2290): a spec's own `variables` merge into this
    // job's `variables:` block, the same block the gated apply's
    // `CHANT_GATE_SUMMARY` already occupies below — GATE_SUMMARY_VAR is
    // internal and listed last, so it always wins a name collision rather
    // than a caller being able to repoint the gate block's own artifact path.
    const jobVariables: Record<string, string> = {
      ...(spec.variables ?? {}),
      ...(spec.cloud ? { [TRADE_SPEC_ENV]: JSON.stringify(spec.cloud) } : {}),
      ...(gated ? { [GATE_SUMMARY_VAR]: gateSummary } : {}),
    };

    const rulesFor = changes && trigger.kind !== "cron" ? rules.map((r) => ({ ...r, changes })) : rules;
    if (split) {
      const { review, model, note } = gitlabReviewJobs({
        ...(reviewModel ? { model: reviewModel } : {}),
        product,
        modelKeys,
        name: spec.name,
        jobName,
        stage,
        image,
        rules: rulesFor,
        script: [...cdLine, ...setupScript, ...beforeScript, invocation.join(" "), ...extraScript],
        ...(spec.variables ? { variables: spec.variables } : {}),
        artifactDir: member ? memberRepoPath(member, REVIEW_DIR) : REVIEW_DIR,
        ...(trigger.kind === "pull_request" && trigger.branches?.length ? { branches: trigger.branches } : {}),
      });
      doc[jobName] = { ...review, ...(tags ? { tags } : {}), ...(spec.environment ? { environment: environmentDoc(spec.environment) } : {}) };
      if (model) {
        const modelName = reviewModelJobName(jobName);
        // The model's job keeps the environment its key is scoped to, not the Op's, which the review job names beside the change's code.
        doc[modelName] = { ...model, ...(tags ? { tags } : {}) };
        noteJobs.push(modelName);
      }
      const noteName = reviewNoteJobName(jobName);
      doc[noteName] = { ...note, ...(tags ? { tags } : {}) };
      noteJobs.push(noteName);
      continue;
    }

    // #4631: an update follows a drift check the same way the drift agent does, on the dotenv the run leaves.
    const flagsDrift = driftAgent !== undefined || update !== undefined;
    const runLines = flagsDrift ? gitlabDriftRunLines(invocation.join(" ")) : checkCommit ? gitlabFindingRunLines(invocation.join(" "), checkCommit.findings) : [invocation.join(" ")];
    const driftDir = member ? memberRepoPath(member, AGENT_DIR) : AGENT_DIR;
    doc[jobName] = {
      stage,
      image,
      ...(tags ? { tags } : {}),
      // GitLab's stand-in for github's per-Op concurrency group: queue the
      // next run rather than cancel the current one.
      resource_group: jobName,
      ...(idTokens ? { id_tokens: idTokens } : {}),
      ...(spec.environment ? { environment: environmentDoc(spec.environment) } : {}),
      ...nonEmpty("variables", jobVariables),
      ...(spec.gitlab?.cache !== undefined ? { cache: spec.gitlab.cache } : {}),
      // Drift that is reported shows as a warning on the job, and the pipeline passes (`ScheduledOpSpec.driftExit`).
      ...(driftIsReported(spec, words.product) ? { allow_failure: { exit_codes: [CHANT_EXIT.drift] } } : {}),
      rules: rulesFor,
      // #4631: the trade first, before any line of the checkout's code runs, and the token variables unset by it.
      script: [...(spec.cloud ? gitlabTradeLines() : []), ...(trigger.kind === "pull_request" ? gitlabDropModelKeys(modelKeys) : []), ...cdLine, ...setupScript, ...beforeScript, ...runLines, ...extraScript],
      // `when: always` because the run this publishes for is the green one: a
      // gated apply succeeds, and the block is the only thing that says a
      // human still has to act. A run that walked through its gate writes no
      // block, and GitLab reports the empty upload as a warning, not a failure.
      ...withKeptArtifacts(
        gated
          ? { when: "always", paths: [member ? memberRepoPath(member, gateSummary) : gateSummary], expire_in: GATE_ARTIFACT_EXPIRY }
          : flagsDrift
            ? gitlabDriftArtifacts(driftDir)
            : checkCommit
              ? gitlabFindingArtifacts(member ? memberRepoPath(member, COMMIT_DIR) : COMMIT_DIR)
              : undefined,
        artifacts,
        member,
      ),
    };
    if (checkCommit) {
      const name = `${jobName}-commit`;
      opLines.push(...gitlabCommitHeader(name, checkCommit, spec.commit?.tokenEnv));
      const { commit, push } = gitlabCommitJobs({
        jobName: name,
        stage,
        image,
        settings: checkCommit,
        ...(spec.runner !== undefined ? { runner: spec.runner } : {}),
        script: [...setupScript, ...beforeScript],
        modelKeys,
        ...(spec.commit?.tokenEnv ? { tokenEnv: spec.commit.tokenEnv } : {}),
        ...(words.bin ? { bin: words.bin } : {}),
        after: { job: jobName, rules: rulesFor },
      });
      doc[name] = commit;
      doc[gitlabCommitPushJobName(name)] = push;
      noteJobs.push(name, gitlabCommitPushJobName(name));
    }
    if (update) {
      // #4631: the update's own job, which alone holds the update's identity, after a run that found drift.
      const name = scheduledOpUpdateJobName(jobName);
      const traded = applyStage("gitlab", update.cloud).cloud;
      opLines.push(`#     update: ${name} runs \`${update.command}\` when ${jobName} exits with chant's drift code${update.cloud ? ", holding its own cloud identity" : ""}`);
      doc[name] = {
        stage,
        image,
        ...(tags ? { tags } : {}),
        needs: [{ job: jobName, artifacts: true }],
        ...(traded ? { id_tokens: gitlabTradeIdTokens(traded) } : {}),
        ...(update.environment ? { environment: environmentDoc(update.environment) } : {}),
        ...nonEmpty("variables", { ...(update.variables ?? {}), ...(traded ? { [TRADE_SPEC_ENV]: JSON.stringify(traded) } : {}) }),
        rules: rulesFor.map((r) => ({ ...(r as Record<string, unknown>), when: "always" })),
        script: [
          `if [ "\${CHANT_AGENT_DRIFT:-0}" != "1" ]; then echo "no drift, so the update does not run"; exit 0; fi`,
          ...(update.cloud ? gitlabTradeLines() : []),
          ...(trigger.kind === "pull_request" ? gitlabDropModelKeys(modelKeys) : []),
          ...cdLine,
          ...setupScript,
          ...beforeScript,
          update.command,
        ],
      };
      noteJobs.push(name);
    }
    if (driftAgent) {
      const name = `${jobName}-agent`;
      opLines.push(...gitlabAgentHeader(name, driftAgent, spec.agent?.tokenEnv));
      const { agent, push } = gitlabAgentJobs({
        jobName: name,
        stage,
        image,
        settings: driftAgent,
        product,
        ...(spec.runner !== undefined ? { runner: spec.runner } : {}),
        script: [...setupScript, ...beforeScript],
        modelKeys,
        ...(spec.agent?.tokenEnv ? { tokenEnv: spec.agent.tokenEnv } : {}),
        ...(words.bin ? { bin: words.bin } : {}),
        after: { job: jobName, rules: rulesFor },
        // #4619: a member's drift Op left the drift under the member's directory.
        ...(member ? { dir: memberRepoPath(member, AGENT_DIR) } : {}),
      });
      doc[name] = agent;
      doc[gitlabAgentPushJobName(name)] = push;
      noteJobs.push(name, gitlabAgentPushJobName(name));
    }
  }

  const headerLines = [
    `# chant Ops — one job per Op under stage "${stage}", each`,
    "# selected by its own rules:. A merge_request_event or push job needs no",
    "# setup; its rule fires on the event itself.",
  ];
  if (anyCron) {
    headerLines.push(
      "#",
      "# GitLab has no in-file cron. Create one Pipeline Schedule per cron Op",
      "# below (Settings > CI/CD > Schedules): set its cron to the value noted",
      `# here and its ${SELECTOR_VAR} CI/CD variable to the Op's name, so only`,
      "# that job runs on that schedule.",
    );
  }
  if (anyReview) {
    headerLines.push(
      "#",
      "# A reviewAgent Op's note job posts from a pipeline of the default branch,",
      `# never from the merge request's own. Create a Pipeline Schedule on the`,
      `# default branch with ${GITLAB_REVIEW_NOTES_VAR}="1", and make CHANT_FORGE_TOKEN`,
      "# (a token with the api scope) a protected, masked CI/CD variable so no",
      "# merge request pipeline gets it.",
    );
  }
  // #5329: the relay's trigger pipeline runs the project's own jobs too; the file says so, and the warnings name each unguarded one.
  const alertAgent = ops.some((s) => s.agent?.on === "alert");
  if (alertAgent) {
    headerLines.push(
      "#",
      "# An alert agent runs in a pipeline the relay starts with a pipeline",
      "# trigger token, and GitLab runs every job of .gitlab-ci.yml that a",
      "# trigger pipeline reaches, a deploy job too. Put this first in the",
      "# rules of each job of your own:",
      ...TRIGGER_GUARD_RULE.split("\n").map((l) => `#   ${l}`),
    );
  }
  headerLines.push("#", ...opLines);

  const yaml = emitGitlabFile(
    withGitlabForgeEnvironment([["stages", doc.stages], ...(doc.variables ? [["variables", doc.variables] as const] : []), ...jobs.map(({ jobName }) => [jobName, doc[jobName]] as const), ...noteJobs.map((name) => [name, doc[name]] as const)], product),
    headerLines,
  );

  const generated = new Set([...jobs.map((j) => j.jobName), ...noteJobs, ...Object.keys(doc)]);
  const warnings = alertAgent ? triggerPipelineWarnings(options.projectCi, generated, [fileName]) : [];
  return { files: [{ name: fileName, yaml }], jobs, ...(warnings.length > 0 ? { warnings } : {}) };
}

/**
 * The job's `artifacts:` with a scheduled Op's own artifacts joined in
 * (#4622). A GitLab job keeps one archive, so the entries' paths go beside
 * what chant keeps there already (the gate summary, the drift flag), under
 * the entry's name when there is one entry. The archive is kept as long as
 * the longest retention asked for, or for GitLab's default when an entry asks
 * for none. `{}` when there is nothing to keep.
 */
function withKeptArtifacts(
  own: Record<string, unknown> | undefined,
  kept: readonly ScheduledOpArtifact[],
  member: PipelineMember | undefined,
): { artifacts?: Record<string, unknown> } {
  if (kept.length === 0) return own ? { artifacts: own } : {};
  const paths = [...((own?.paths as string[] | undefined) ?? [])];
  for (const a of kept) for (const p of a.paths) {
    const at = member ? memberRepoPath(member, p) : p;
    if (!paths.includes(at)) paths.push(at);
  }
  const { expire_in: _ownExpiry, paths: _ownPaths, when: _ownWhen, ...rest } = own ?? {};
  const days = kept.every((a) => a.retentionDays !== undefined) ? Math.max(...kept.map((a) => a.retentionDays!)) : undefined;
  return {
    artifacts: {
      ...(kept.length === 1 ? { name: kept[0]!.name } : {}),
      when: "always",
      paths,
      ...rest,
      ...(days !== undefined ? { expire_in: `${days} days` } : {}),
    },
  };
}
