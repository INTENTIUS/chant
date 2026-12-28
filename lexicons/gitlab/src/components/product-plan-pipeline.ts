/**
 * The product plan pipeline on GitLab CI (#4799): the merge request plan
 * jobs of a product whose plan step runs its own plan verb, written from
 * `ProductPipelineOptions` with no component graph. A product calls it in
 * process and writes the YAML, or adds its own jobs to the entries first.
 *
 * Each plan job (`plan`, or `<target>-plan`) runs in the merge request's
 * pipeline, drops the forge tokens before any of the change's code runs
 * (#4295), runs the target's write probe and the plan verb with the
 * target's variables, and keeps `.chant/pr` as its artifact, with the
 * product's own `artifacts` paths and reports beside it (#5004). GitLab hands
 * every job the project's CI/CD variables, so a target's credentials stay
 * apart only by the variables' protection and environment scope, as the
 * pull request loop's do.
 *
 * The note job (`plan-note`, or `<target>-plan-note`) runs in a pipeline of
 * the target branch started with `CHANT_PLAN_NOTES=1` (#4328): `pr-post
 * --open --member <target>` asks GitLab for each open merge request's
 * `<target>-plan` job and posts the note and status from its artifact,
 * a `PrReport` or a product's plan note hand-off.
 *
 * With `forks: "skip"` the plan jobs run only for a merge request from the
 * project itself.
 *
 * With `evidence` (#4870) each plan job has `<plan job>-evidence`, which
 * signs its `plan` and `policy` checks with the runner key in the named
 * CI/CD variable, and pushes them to `refs/notes/chant/evidence`, where the
 * ref gate (#4867) reads them. It runs in the plan notes pipeline, before
 * the note jobs (#4914), for every open merge request's settled plan job,
 * from its artifact: a merge request pipeline is built from the change's
 * own files, so none of its jobs may hold the key. The job names the
 * `chant-evidence` environment, which the key's variable is scoped to, and
 * the note job ends each note with the checks it signed.
 *
 * With `replan` (#4899) the note-commands job (`noteCommands`) starts a
 * pipeline of the target branch for a plan comment, with the comment
 * preview's variables, and the re-plan jobs (`replan`, or
 * `<target>-replan`) whose target the comment names run in it: each drops
 * the forge tokens, checks out the merge request's head, and plans; the
 * job after it posts the note.
 *
 * With `productPlan.trade` (#4963) the plan and re-plan jobs' scripts
 * trade the job's OIDC token first, before the re-plan checks out the
 * head; with `replan: { notAffected }` the re-plan's note job reads the
 * comment's argument again and passes it to `pr-post --not-affected`.
 *
 * With `locks: "plan"` and `productPlan.reach` (#4979) the `lock` job runs
 * in the plan notes pipeline, at the target branch's commit: `chant lock
 * --reach --open` locks what each open merge request from the project
 * reaches, by the product's reach line, and releases the locks of one that
 * is no longer open. With `noteCommands`, `/<product> lock` and
 * `/<product> unlock` start a pipeline of the target branch whose
 * `comment-lock` or `comment-unlock` job keeps or releases them.
 */

import { assertGitlabBranch, CI_IMAGE, GITLAB_FULL_HISTORY, GITLAB_MERGE_REQUEST_SOURCE, gitlabPushRule, gitlabWavesBranches, gitlabTags } from "@intentius/chant/ci-jobs";
import { GITLAB_DROP_JOB_TOKENS, gitlabHeldIdTokens } from "@intentius/chant/ci-handover";
import { gitlabDropModelKeys, pipelineModelKeys } from "@intentius/chant/ci-model-keys";
import { LOCK_REACH_ENV } from "@intentius/chant/lifecycle/reach-locks";
import { gitlabTradeLines, OIDC_REQUEST_VARS, TRADE_SPEC_ENV } from "@intentius/chant/ci-identity";
import { GITLAB_NOTE_COMMANDS_VAR, GITLAB_PLAN_NOTES_VAR, PR_NOTE_COMMANDS_JOB, PR_PLAN_NOTE_JOB, PR_STALE_JOB, prLoopJobStage, prLoopRunner, prLoopSetup, pullRequestCheckout, type PrLoopJob } from "@intentius/chant/components/pr-pipeline";
import { productPipelineJobs, type ProductPipelineJobs, type ProductPipelineOptions } from "@intentius/chant/components/product-pipeline";
import {
  GITLAB_REPLAN_COMMENT_VAR,
  GITLAB_REPLAN_PR_VAR,
  GITLAB_SAME_PROJECT_IF,
  gitlabReplanArgumentLines,
  gitlabReplanCommentIf,
  planVerbLines,
  productPlanReportDir,
  productPlanWorkflowFile,
  productPlanWorkflowName,
  REPLAN_JOB,
  REPLAN_NOTE_JOB,
  type ProductPlanJob,
  type ProductPlanOptions,
} from "@intentius/chant/components/product-plan";
import { emitGitlabFile } from "./ci-jobs";
import { refusedWaveGitlabJobs } from "./refused-wave-jobs";
import { beforeMergeGitlabJobs, GITLAB_SCHEDULE_RULE, GITLAB_SCRUB_ORIGIN, gitlabActionJob, gitlabActionRule, gitlabApplyJob, gitlabApplyPrRule, prEnvGitlabJobs } from "./pr-side-jobs";
import { gitlabCheckJobs, gitlabOpenEvidenceJob, withCheckStages } from "./pr-check-jobs";
import { opWavesPostsApprovalStatus } from "@intentius/chant/op/op-waves";
import { opWavesRestWave } from "@intentius/chant/op/op-waves-follow-on";
import { GITLAB_AGENT_RULE } from "./agent-jobs";
import { gitlabCommitRule } from "./commit-jobs";
import { mergeGitlabStages } from "@intentius/chant/ci-own-jobs";
import { generateGitlabOpPipeline } from "./generate-op-pipeline";
import { generateGitlabOpWavesPipeline, gitlabBeforeMergeRule, gitlabFollowOnRule } from "./generate-op-waves-pipeline";
import { GITLAB_APPROVAL_STATUS_RULE, gitlabFileStages, gitlabPipelineRules, gitlabPlainScheduleRule } from "./workflow-rules";

/** What {@link generateGitlabProductPlanPipeline} takes: the product pipeline's options with `productPlan`, and how the jobs are set up. */
export interface GitlabProductPlanPipelineOptions extends ProductPipelineOptions {
  productPlan: ProductPlanOptions;
  /** The image every job runs in. Default chant's CI image, which gets the engine setup lines. */
  image?: string;
  /** Lines after the setup in every job, such as the product's install. */
  beforeScript?: string[];
  /** Lines after the plan verb. */
  extraScript?: string[];
  /** Comment lines above the document, `#` included. */
  header?: string[];
  /** The plan jobs' `cache:` (#4899): GitLab's own for what a GitHub plan job restores with a `uses` setup step. */
  cache?: unknown;
  /**
   * The text of each file the root includes that this pipeline does not know
   * of: a promotion pipeline's promote and recheck jobs, a scheduled Op's
   * file. The root's `workflow: rules` admit each pipeline a job of theirs
   * runs in, and no other, and its `stages:` name theirs. The waves, the agent and the commit jobs of this
   * pipeline's own options need no text here.
   */
  includedFiles?: readonly string[];
}

/** The product plan pipeline: its YAML, its top-level entries in order, the product pipeline's jobs, and the file it goes in. */
export interface GitlabProductPlanPipeline {
  yaml: string;
  entries: Array<[string, unknown]>;
  jobs: ProductPipelineJobs;
  /** The file to write the YAML to, from the repository root (#5003): `productPlan.workflowFile`, or `.gitlab/<workflow>.gitlab-ci.yml`. */
  path: string;
}

/**
 * A job's variables with the reach line kept as written (#4987): GitLab
 * expands `$VAR` in a variable's value when the job starts, so a reach
 * line that reads `$BASE_SHA` and `$HEAD_SHA` (which `chant lock --reach`
 * and the note poll set for each merge request) would reach the job with
 * them already empty. `expand: false` keeps the line literal.
 */
export function gitlabUnexpandedReach(env: Record<string, string>): Record<string, string | { value: string; expand: false }> {
  const line = env[LOCK_REACH_ENV];
  return line === undefined ? env : { ...env, [LOCK_REACH_ENV]: { value: line, expand: false } };
}

/**
 * The jobs beside the plan that the merge request loop has too (#5709),
 * from the renderers it uses (`./pr-side-jobs.ts`): the apply before merge
 * and the record, the stale notes when no waves pipeline marks them, the
 * action job and the merge request environment's jobs. Each runs on its
 * stage's runner. `rules` are the pipelines they need besides the plan's.
 * A member's jobs take its name first, but for the action job, one for the
 * project, as in the merge request loop.
 */
function gitlabSideEntries(
  env: string,
  options: GitlabProductPlanPipelineOptions,
  jobs: ProductPipelineJobs,
  o: { image: string; beforeScript: string[]; extraScript: string[]; target: string; onMergeRequest: string },
): { stages: string[]; rules: string[]; entries: Array<[string, Record<string, unknown>]> } {
  const { image, beforeScript, extraScript, target, onMergeRequest } = o;
  const loop = { ...options, words: jobs.words };
  const onPush = gitlabPushRule(target);
  const stages: string[] = [];
  const rules: string[] = [];
  const entries: Array<[string, Record<string, unknown>]> = [];
  const member = options.member ? { name: options.member, dir: "." } : undefined;
  const named = (job: string): string => (member ? `${member.name}-${job}` : job);
  const add = (stage: string, rule: string, name: string, job: Record<string, unknown>): void => {
    if (!stages.includes(stage)) stages.push(stage);
    if (rule !== onMergeRequest && !rules.includes(rule)) rules.push(rule);
    const t = gitlabTags(prLoopRunner(options, prLoopJobStage(name, member?.name)));
    entries.push([name, { ...job, ...(t ? { tags: t } : {}) }]);
  };
  const early = jobs.applyBeforeMerge;
  // The pushed commit of the target branch: none of a merge request's code is here.
  if (jobs.stale) add(PR_STALE_JOB, onPush, named(PR_STALE_JOB), { stage: PR_STALE_JOB, image, rules: [{ if: onPush }], variables: jobs.stale.env, script: [...beforeScript, jobs.stale.command] });
  const applySide = (job: PrLoopJob, rule: string): void =>
    add(job.jobName, rule, named(job.jobName), gitlabApplyJob(job, { env, stage: job.jobName, image, rules: [{ if: rule }], loop, ...(member ? { member } : {}), script: [...prLoopSetup(image, options.engineSetup), ...beforeScript, ...(job.checkout ?? []), ...(job.setup ?? []), ...(job.build ?? []), job.run.command] }));
  if ((early || options.productPlan.recordOnMerge) && jobs.record) applySide(jobs.record, onPush);
  if (early) {
    for (const { name, job } of beforeMergeGitlabJobs(early.phases ?? [], { env, stage: early.jobName, image, rule: gitlabApplyPrRule(target), loop, ...(member ? { member } : {}), named, enter: [], beforeScript, extraScript: [] })) add(early.jobName, gitlabApplyPrRule(target), name, job);
    for (const { name, job } of refusedWaveGitlabJobs({ env, image, stage: early.jobName, rule: gitlabApplyPrRule(target), loop, ...(member ? { member } : {}), named, enter: [], beforeScript })) add(early.jobName, gitlabApplyPrRule(target), name, job);
  }
  if (jobs.action) add(jobs.action.jobName, gitlabActionRule(target), jobs.action.jobName, gitlabActionJob(jobs.action, { env, image, beforeScript, loop, ...(member ? { member } : {}), rule: gitlabActionRule(target) }));
  if (options.prEnvironment) {
    const made = prEnvGitlabJobs(image, beforeScript, extraScript, [], loop, member, named, onMergeRequest, jobs.noteCommands?.schedule).jobs as Record<string, Record<string, unknown>>;
    for (const [name, job] of Object.entries(made)) add(job.stage as string, name === named("env-sweep") ? GITLAB_SCHEDULE_RULE : onMergeRequest, name, job);
  }
  return { stages, rules, entries };
}

/**
 * The pushes that start the waves on a merge (#5709), which the root file's
 * `workflow: rules` admit: GitLab reads one root file, and its rules decide
 * for the waves file it includes too. The target branch, and each branch
 * the waves run from; with `mergeWorkflow`, the target branch, for the
 * promotion pipeline rendered elsewhere. None when no waves run on a merge.
 */
function mergePushRules(options: GitlabProductPlanPipelineOptions, jobs: ProductPipelineJobs, target: string): string[] {
  if (options.productPlan.mergeWorkflow) return [gitlabPushRule(target)];
  if (!jobs.waves || options.applyMode === "release") return [];
  return [...new Set([target, ...gitlabWavesBranches(jobs.waves.spec).map((b) => b.operand)])].map(gitlabPushRule);
}

/**
 * The pipelines the included files' jobs run in besides a merge's push, each
 * under its job's own rule: the agent and the commit jobs, which the note
 * poll starts with the merge request; the waves' follow-on, before-merge,
 * resume and approval status pipelines; and what `includedFiles` holds.
 */
function includedRules(options: GitlabProductPlanPipelineOptions, jobs: ProductPipelineJobs): string[] {
  const out: string[] = [];
  if (jobs.agent) out.push(GITLAB_AGENT_RULE);
  for (const commit of jobs.commits ?? []) out.push(gitlabCommitRule(commit));
  const waves = jobs.waves;
  if (waves) {
    const branches = gitlabWavesBranches(waves.spec).map((b) => b.operand);
    if (waves.beforeMerge) {
      out.push(...branches.map(gitlabBeforeMergeRule));
      if (opWavesRestWave(waves.spec) !== undefined) out.push(...branches.map(gitlabFollowOnRule));
    }
    if (waves.spec.resume) out.push(gitlabPlainScheduleRule(waves.pipeline.noteSchedule));
    if (opWavesPostsApprovalStatus(waves.spec)) out.push(GITLAB_APPROVAL_STATUS_RULE);
  }
  for (const text of options.includedFiles ?? []) out.push(...gitlabPipelineRules(text));
  return out;
}

/**
 * The stages of the files the root includes: the waves, the agent and the
 * commit jobs, rendered here for their stages alone, then `includedFiles`.
 * GitLab takes the root's `stages:` over an included file's, and refuses a
 * job whose stage the root does not name.
 */
function includedStages(options: GitlabProductPlanPipelineOptions, jobs: ProductPipelineJobs): string[] {
  const texts: string[] = [];
  if (jobs.waves) texts.push(...generateGitlabOpWavesPipeline(jobs.waves.spec, { specFile: jobs.waves.specFile, ...jobs.waves.pipeline }).files.map((f) => f.yaml));
  for (const { spec } of [...(jobs.agent ? [jobs.agent] : []), ...(jobs.commits ?? [])]) texts.push(...generateGitlabOpPipeline([spec]).files.map((f) => f.yaml));
  return [...texts, ...(options.includedFiles ?? [])].map(gitlabFileStages).reduce<string[]>((all, stages) => mergeGitlabStages(all, stages), []);
}

/** The product plan pipeline on GitLab CI (#4799): a plan job and a plan-note job per target. */
export function generateGitlabProductPlanPipeline(env: string, options: GitlabProductPlanPipelineOptions): GitlabProductPlanPipeline {
  const { image: given, beforeScript = [], extraScript = [], header = [], cache, includedFiles: _included, ...pipeline } = options;
  const image = given ?? CI_IMAGE;
  if (options.branch !== undefined) assertGitlabBranch("The merge-request pipeline", options.branch);
  const jobs = productPipelineJobs("gitlab", env, pipeline);
  const plans = jobs.productPlan!;
  const plan = options.productPlan;
  const target = options.branch ? JSON.stringify(options.branch) : "$CI_DEFAULT_BRANCH";
  const onMergeRequest = plan.forks === "skip" ? `${GITLAB_MERGE_REQUEST_SOURCE} && ${GITLAB_SAME_PROJECT_IF}` : GITLAB_MERGE_REQUEST_SOURCE;
  // #4328: the notes are posted from a pipeline of the target branch, never from the merge request's own.
  const onPlanNotes = `$CI_PIPELINE_SOURCE =~ /^(schedule|web|api|trigger)$/ && $${GITLAB_PLAN_NOTES_VAR} == "1" && $CI_COMMIT_BRANCH == ${target}`;
  // #4899: the note-commands job starts a pipeline of the target branch for a re-plan comment, as for the comment preview.
  const replans = plans.filter((p) => p.replan);
  const onReplan = replans.length > 0 ? `$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $${GITLAB_REPLAN_PR_VAR} =~ /^[0-9]+$/ && $CI_COMMIT_BRANCH == ${target}` : undefined;
  const notes = jobs.noteCommands;
  // #5038: the poll's job, stage and schedule, the product's or chant's.
  const notesJob = notes?.jobName ?? PR_NOTE_COMMANDS_JOB;
  const notesStage = notes?.stage ?? notesJob;
  const notesWhen = notes?.schedule ?? { variable: GITLAB_NOTE_COMMANDS_VAR, value: "1" };
  const onNotes = notes ? `$CI_PIPELINE_SOURCE =~ /^(schedule|web|api|trigger)$/ && $${notesWhen.variable} == ${JSON.stringify(notesWhen.value)} && $CI_COMMIT_BRANCH == ${target}` : undefined;
  const tags = (runner: (typeof plans)[number]["runner"]): Record<string, unknown> => {
    const t = gitlabTags(runner);
    return t ? { tags: t } : {};
  };
  // #4931: the OIDC tokens the login and the product's command read.
  const idTokens = (p: ProductPlanJob): Record<string, unknown> => (p.idTokens ? { id_tokens: Object.fromEntries(Object.entries(p.idTokens).map(([v, aud]) => [v, { aud }])) } : {});
  // #4963: the trade, the script's first lines after the control read; GitLab's id_tokens come with p.idTokens.
  const tradeVars = (p: ProductPlanJob): Record<string, string> => (p.trade ? { [TRADE_SPEC_ENV]: JSON.stringify(p.trade) } : {});
  const tradeLines = (p: ProductPlanJob): string[] => (p.trade ? gitlabTradeLines() : []);
  // #5715: the tokens the login or the plan verb reads wait in shell variables no child of the setup lines gets, and are
  // exported again after them. The login unsets its own; the verb keeps the product's own idTokens, which it asked for.
  const held = (p: ProductPlanJob) => gitlabHeldIdTokens(Object.keys(p.idTokens ?? {}).filter((v) => !(p.trade && (OIDC_REQUEST_VARS as readonly string[]).includes(v))));
  // #4899: the control read, before any of the change's code runs; its token goes with it.
  const controlLines = (p: ProductPlanJob): string[] => (p.control ? [p.control.script, "unset CHANT_CONTROL_READ_TOKEN"] : []);
  // #5709: a CI/CD variable reaches every job, so the plan jobs drop the control repo's tokens with the forge tokens.
  const dropControl = (p: ProductPlanJob): string[] => (p.noteControl ? [`unset ${p.noteControl.drop.join(" ")}`] : []);
  // As every project variable does, the model keys reach the plan jobs, which run the merge request's code.
  const modelKeys = pipelineModelKeys(options);
  const dropModelKeys = gitlabDropModelKeys(modelKeys);
  // The lines after the checkout and before the plan verb (#4899, #4931): the product's run steps, the setup lines, the login and the probe.
  // GitLab has no actions, so a uses step is left out; the generator's cache is GitLab's.
  const middle = (p: ProductPlanJob): string[] => [
    ...(p.setup ?? []).flatMap((st) => (st.run !== undefined ? [st.run] : [])),
    ...prLoopSetup(image, options.engineSetup),
    ...beforeScript,
    ...held(p).give,
    ...(p.login ?? []).flatMap((st) => st.run),
    ...(p.writeProbe ? [p.writeProbe] : []),
  ];
  const interruptible = plan.concurrency?.cancelInProgress ? { interruptible: true } : {};
  // #4935: the check job beside the plans, its evidence job after them, and the ref gate's status after the notes.
  const checkEntries = gitlabCheckJobs({
    image,
    setup: [...prLoopSetup(image, options.engineSetup), ...beforeScript],
    beforeScript,
    // The check job holds no credentials, so a fork's merge request runs it too; with forks: "skip" its hooks are not signed for (#4914).
    onMergeRequest: GITLAB_MERGE_REQUEST_SOURCE,
    onPlanNotes,
    unset: [...(options.evidence?.runnerKeySecret ? [options.evidence.runnerKeySecret] : []), ...modelKeys],
    ...(jobs.check ? { check: jobs.check } : {}),
    ...(jobs.refGate ? { refGate: jobs.refGate } : {}),
  });
  // #4979: with reach, the lock job in the plan notes pipeline, and the comment lock and unlock jobs in a pipeline of the target branch each starts.
  const reach = jobs.reachLock;
  // #5709: a member's jobs take its name first, as in the merge request loop; the note poll and the action job are the project's.
  const named = (job: string): string => (options.member ? `${options.member}-${job}` : job);
  const commentLocks = reach ? (jobs.locks ?? []).map((job) => ({ job, rule: `$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $${job.gitlabVar} =~ /^[0-9]+$/ && $CI_COMMIT_BRANCH == ${target}` })) : [];
  // #5709: the jobs beside the plan that the pull request loop has too, each with the rule its pipeline starts under.
  const side = gitlabSideEntries(env, options, jobs, { image, beforeScript, extraScript, target, onMergeRequest });
  const stagesBefore = [
    ...(plans.some((p) => p.evidence) ? ["plan", "evidence", PR_PLAN_NOTE_JOB] : ["plan", PR_PLAN_NOTE_JOB]),
    ...(reach ? [reach.jobName] : []),
    ...(notes ? [notesStage] : []),
    ...commentLocks.map((c) => c.job.jobName),
    ...(replans.length > 0 ? [REPLAN_JOB, REPLAN_NOTE_JOB] : []),
    ...side.stages,
  ];
  const admitted = [
    ...new Set([
      onMergeRequest,
      ...mergePushRules(options, jobs, target),
      onPlanNotes,
      ...(onReplan ? [onReplan] : []),
      ...(onNotes ? [onNotes] : []),
      ...commentLocks.map((c) => c.rule),
      ...side.rules,
      ...includedRules(options, jobs),
    ]),
  ];
  const entries: Array<[string, unknown]> = [
    ["workflow", { name: plan.workflow ?? productPlanWorkflowName(env, options.member), rules: admitted.map((rule) => ({ if: rule })) }],
    // #4870: the evidence jobs sign each plan job's checks, in a stage of their own after the plans.
    ["stages", mergeGitlabStages(withCheckStages(stagesBefore, checkEntries, PR_PLAN_NOTE_JOB), includedStages(options, jobs))],
    ["variables", { CHANT_ENV: env, ...GITLAB_FULL_HISTORY }],
  ];
  for (const p of plans) {
    entries.push([
      p.jobName,
      {
        stage: "plan",
        image,
        ...tags(p.runner),
        rules: [{ if: onMergeRequest }],
        ...interruptible,
        // #4899: with record, the record line reads its op, environment and labels.
        variables: { ...(p.jobEnv ?? {}), ...p.env, ...(p.record?.env ?? {}), ...tradeVars(p) },
        ...idTokens(p),
        ...(cache !== undefined ? { cache } : {}),
        // #4295: the merge request's code runs in this job, so its shell drops the forge tokens first.
        script: [...controlLines(p), ...tradeLines(p), ...held(p).hold, GITLAB_DROP_JOB_TOKENS, ...dropModelKeys, ...dropControl(p), ...middle(p), ...planVerbLines(p), ...extraScript],
        // #5004: the product's own paths and reports beside the report directory, such as the merge request widget's terraform report.
        artifacts: {
          name: p.artifact,
          when: "always",
          paths: [productPlanReportDir(p), ...(p.artifacts?.paths ?? [])],
          ...(p.artifacts?.reports ? { reports: p.artifacts.reports } : {}),
        },
      },
    ]);
  }
  // #4914: the evidence jobs run in the plan notes pipeline, before the note jobs, for every open merge request.
  for (const p of plans) {
    if (!p.evidence) continue;
    entries.push(gitlabOpenEvidenceJob(p.evidence, { image, runner: p.noteRunner, beforeScript, onPlanNotes }));
  }
  for (const p of plans) {
    entries.push([
      p.noteJobName,
      {
        stage: PR_PLAN_NOTE_JOB,
        image,
        ...tags(p.noteRunner),
        // #4914: a signing job that failed leaves the notes to post, without the checks line.
        rules: [p.evidence ? { if: onPlanNotes, when: "always" } : { if: onPlanNotes }],
        ...(Object.keys(p.post.env).length > 0 ? { variables: p.post.env } : {}),
        script: [...beforeScript, ...(p.noteControl ? [p.noteControl.script] : []), p.post.command],
      },
    ]);
  }
  if (reach) {
    // The target branch's commit: the reach line reads each merge request's change as data from git, and runs none of its code. One at a time.
    entries.push([named(reach.jobName), { stage: reach.jobName, image, ...tags(reach.runner), resource_group: named(reach.jobName), rules: [{ if: onPlanNotes }], variables: gitlabUnexpandedReach(reach.env), script: [...beforeScript, reach.command] }]);
  }
  entries.push(...checkEntries);
  if (notes && onNotes) {
    // The target branch's commit: the job reads the notes as data through the API and runs none of a merge request's code. One poll at a time.
    // #4984: with waves, the poll is told their op and count (a wave stop on a retry) and the waves before merge, in CHANT_COMMENT_JOBS.
    entries.push([notesJob, { stage: notesStage, image, ...tags(notes.runner), resource_group: notesJob, ...(notes.env ? { variables: gitlabUnexpandedReach(notes.env) } : {}), rules: [{ if: onNotes }], script: [...beforeScript, notes.command] }]);
  }
  // #4979: `/<product> lock` keeps the locks the lock job took, `/<product> unlock` releases them, each at the target branch's commit.
  for (const { job, rule } of commentLocks) {
    entries.push([named(job.jobName), { stage: job.jobName, image, ...tags(job.runner), rules: [{ if: rule }], variables: job.env, script: [...beforeScript, job.line] }]);
  }
  for (const p of replans) {
    const r = p.replan!;
    // The comment's one word after the command, which the rule already held to plain characters.
    const argument = gitlabReplanArgumentLines(r);
    entries.push([
      r.jobName,
      {
        stage: REPLAN_JOB,
        image,
        ...tags(p.runner),
        rules: [{ if: `${onReplan} && (${gitlabReplanCommentIf(r, p.target)})` }],
        variables: { ...(p.jobEnv ?? {}), ...p.env, ...(p.record?.env ?? {}), BASE_SHA: "$CI_COMMIT_SHA", PR_NUMBER: `$${GITLAB_REPLAN_PR_VAR}`, ...tradeVars(p) },
        ...idTokens(p),
        ...(cache !== undefined ? { cache } : {}),
        // A pipeline of the target branch holds the protected tokens, so the job drops them before it checks out the merge request's head.
        // #4963: the trade first, before the head is checked out.
        script: [
          ...controlLines(p),
          ...tradeLines(p),
          ...held(p).hold,
          GITLAB_DROP_JOB_TOKENS,
          ...dropModelKeys,
          ...dropControl(p),
          "unset CHANT_RUNNER_KEY",
          pullRequestCheckout("gitlab"),
          // The ledger while the clone can still fetch it: a plan reads the gate ledger from the local branch.
          "git fetch -q --no-tags origin '+refs/heads/chant/lifecycle:refs/heads/chant/lifecycle' 2>/dev/null || true",
          GITLAB_SCRUB_ORIGIN,
          ...argument,
          ...middle(p),
          ...planVerbLines(r.command !== undefined ? { ...p, command: r.command } : p),
          ...extraScript,
        ],
        artifacts: { name: r.artifact, when: "always", paths: [productPlanReportDir(p)] },
      },
    ]);
  }
  for (const p of replans) {
    const r = p.replan!;
    entries.push([
      r.noteJobName,
      {
        stage: REPLAN_NOTE_JOB,
        image,
        ...tags(p.noteRunner),
        needs: [{ job: r.jobName, artifacts: true }],
        rules: [{ if: `${onReplan} && (${gitlabReplanCommentIf(r, p.target)})`, when: "always" }],
        variables: r.post.env,
        // The target branch's commit: the job's own clone, where none of the merge request's code runs.
        // #4963: with notAffected, the argument the re-plan was narrowed to, read again from the comment.
        script: [...beforeScript, ...(p.noteControl ? [p.noteControl.script] : []), ...(r.post.setup ?? []), ...(r.notAffected ? gitlabReplanArgumentLines(r) : []), r.post.command],
      },
    ]);
  }
  for (const [name, job] of side.entries) {
    if (entries.some(([k]) => k === name)) throw new Error(`the ${name} job's name is another job's of the pipeline`);
    entries.push([name, job]);
  }
  // #5038: the note poll's name, the product's, is no other job's.
  if (notes && entries.filter(([k]) => k === notesJob).length > 1) throw new Error(`noteCommandsJob.jobName ${JSON.stringify(notesJob)} is another job's name in the pipeline`);
  return { yaml: emitGitlabFile(entries, header), entries, jobs, path: productPlanWorkflowFile("gitlab", env, plan, options.member) };
}
