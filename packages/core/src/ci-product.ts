/**
 * `@intentius/chant/ci-product` (#4550): what a CI product built on chant's
 * pull request pipeline imports. terragucci and plywood pass their words
 * here and get the same jobs, the same note and the same statuses, in their
 * own words.
 *
 * A product feature-detects this entry until the chant release that carries
 * {@link CI_PRODUCT_FLOOR} is its floor: `productPipelineJobs`, `approveLine`
 * and `assertProductWords` present means the rest is too.
 */

import type { CiProductWords, CiProductWordsInput } from "./ci-product-words";
import type { ProductMcpHook } from "./cli/mcp/product-tools";
import type { ProductWaveHook } from "./op/op-waves-after-plan";
import { OTLP_EXPORTER_FLOOR } from "./otlp";
import { NEXT_RELEASE } from "./release-floors";

/**
 * The first chant with the product pipeline (#4550): the words, the
 * `pull-request` op-wave approval source, `runCommandInProcess(argv, {
 * words })`, the lexicons' `ciSetup`, and the member detail sections of the
 * note (#4573).
 */
export const CI_PRODUCT_FLOOR = "0.124.55";

export {
  activeProductWords,
  approveLine,
  CI_PRODUCTS,
  pipelineProduct,
  PRODUCT_AUDIT_KINDS,
  PRODUCT_CONFIG_WORDS,
  PRODUCT_RELEASE_ALIASES,
  PRODUCT_RELEASE_WORDS,
  productConfigProblems,
  productConfigWord,
  assertProductWords,
  CHANT_APPROVE_TEMPLATE,
  CHANT_NOTIFY_WAVE_TEMPLATE,
  CHANT_OVERRIDE_TEMPLATE,
  CHANT_REJECT_TEMPLATE,
  CHANT_WORDS,
  CI_PRODUCT_APPLY_MODES,
  CI_PRODUCT_COMMANDS,
  CI_PRODUCT_STAGES,
  CiProductWordsError,
  commandWord,
  commentLine,
  commitWordOf,
  isChantWords,
  notifyWaveLabel,
  overrideLine,
  rejectLine,
  parseProductComment,
  productActionFromEnv,
  PRODUCT_ACTION_ENV,
  PRODUCT_ACTION_EVENT_FLAG,
  productContext,
  productStatusContext,
  productWaveGate,
  productWordsProblems,
  resolveProductWords,
  setActiveProductWords,
  withProductWords,
  type ApproveLineInput,
  type RejectLineInput,
  type ProductConfigAlias,
  type ProductConfigAliasShape,
  type ProductConfigCase,
  type ProductConfigOptions,
  type ProductConfigProblem,
  type ProductConfigSection,
  type ProductConfigWord,
  type CiProductAlias,
  type CiProductApplyMode,
  type CiProductApproval,
  type CiProductCommand,
  type CiProductNotifyWords,
  type CiProductNotifyWordsInput,
  type CiProductStage,
  type CiProductWords,
  type CiProductWordsInput,
  type OverrideLineInput,
  type ParsedProductComment,
  type ProductCommentOptions,
  type ProductActionRequest,
} from "./ci-product-words";

/**
 * The first chant with the product config vocabulary (#5343):
 * `PRODUCT_CONFIG_WORDS`, one key and one set of value words per concept a
 * product sets, with the chant field each maps to and the aliases each
 * product accepts; `productConfigProblems`, which checks a product's config
 * against it; `PRODUCT_RELEASE_WORDS` for promote, rollback and redeploy;
 * and `PRODUCT_AUDIT_KINDS`. The reference page is
 * /chant/reference/ci-product-config/.
 */
export const PRODUCT_CONFIG_WORDS_FLOOR = NEXT_RELEASE;

/**
 * The first chant where `productConfigProblems` reads an alias inside a scope
 * the caller passes: sql-yodeler's `ci.login` set beside `ci.identity` is an
 * error naming both, as `oidc` beside `identity` is at the top level.
 */
export const PRODUCT_CONFIG_SCOPED_ALIASES_FLOOR = NEXT_RELEASE;

/**
 * The first chant with the plan's cost estimate (#5334): `ci.cost` in the
 * workspace declaration, read at base, which `pr-plan` and `pr-apply` run
 * over each member's plan document (`artifact.planJson` of `terraform-apply`
 * and `pulumi-up`), with the estimate as the report's and the note's `cost`
 * and the policy's `input.cost`; `PrPlanNote.cost` for a product's own plan
 * note; a wave's `holds.policy` reading `input.cost` beside `holds.cost`;
 * and `estimateCosts`, `costEstimateLines` and `policyCost`, which build the
 * same record for a product that plans by itself. The estimate only adds
 * approvals, and it is off until `ci.cost` or `holds.cost` is set.
 */
export const COST_ESTIMATE_FLOOR = NEXT_RELEASE;

/**
 * The first chant whose cost estimate runs on a redacted plan without the forge tokens (#5416):
 * `priceRuns`, and so `estimateCosts`, the plan note's `ci.cost`, an op wave's `holds.cost` and the
 * pulumi cost hold, hand the command a copy of the plan document with its sensitive values replaced
 * (`redactPlanJson`) and run it with the forge tokens left out of its environment (`costEnv`). A
 * product's `run wave` job uses `holds.cost` and needs no after-plan hook of its own. `redactEnv` and
 * `dropEnv` on a wave's `holds.cost` (and the terraform and pulumi presets) name more variables to
 * redact and to drop; they hold names, never values.
 */
export const COST_REDACTED_FLOOR = NEXT_RELEASE;

/**
 * The first chant whose cost estimate reads `redactEnv`, `dropEnv` and the forge tokens in a run's own
 * environment as well as the job's (#5433): `CostRun.env` on `priceRuns`, and an op wave's `holds.cost`
 * passes each run the `env` its product's `runHooks.beforePlan` gave it, so a value a product sets per
 * run is replaced in the plan copy and left out of the command's environment. A product whose run hooks
 * give no `env` gets the hold it had.
 */
export const COST_RUN_ENV_FLOOR = NEXT_RELEASE;
export {
  COST_ESTIMATE_FORMATS,
  COST_REDACTED,
  costEnv,
  redactPlanJson,
  costEstimateLines,
  costEstimateOf,
  costEstimateProblems,
  estimateCosts,
  planJsonOf,
  policyCost,
  priceRuns,
  readCostEstimate,
  signedAmount,
  type CostEstimate,
  type CostEstimateExec,
  type CostEstimateFormat,
  type CostEnvOptions,
  type CostEstimateSettings,
  type CostFigures,
  type CostRun,
  type MemberCost,
  type PolicyCost,
} from "./cost-estimate";
export { estimatePrSet, prCostRuns, prLoopCostAt, type PrLoopCost } from "./components/pr-cost";

/**
 * The first chant with the scored change risk (#5325): `ci.risk` in the
 * workspace declaration, read at base, which `pr-plan` and `pr-apply` score
 * over the change set from its deletes, replacements, disruption classes,
 * destructive migration classes, members and environments reached, graph
 * dependents, the review's level and the answers to `ci.risk.questions`,
 * with the record as the report's and the note's `risk`, the stored change
 * set's `risk` and the policy's `input.risk`; a wave's and a stage gate's
 * `holds.risk`, which over `approveAbove` holds the wave and adds its
 * `quorum` rules; an Op gate's `approval.risk`, which puts the record in
 * Cedar's `context.changeRisk` and counts a permit only from a proven human;
 * the review agent's `questions` and answers; and `scoreChangeRisk`,
 * `changeRiskLines` and `CHANGE_RISK_WEIGHTS` for a product that plans by
 * itself. The score only adds approvals, and it is off until `ci.risk`,
 * `holds.risk` or `approval.risk` is set.
 */
export const CHANGE_RISK_FLOOR = NEXT_RELEASE;
export {
  CHANGE_RISK_CONTEXT_KEY,
  CHANGE_RISK_HALF,
  CHANGE_RISK_LEVEL_FROM,
  CHANGE_RISK_REVIEW_VALUES,
  CHANGE_RISK_VERSION,
  CHANGE_RISK_WEIGHTS,
  changeRiskContext,
  changeRiskLevel,
  changeRiskLines,
  changeRiskProblems,
  changeRiskQuorum,
  destructiveMigrationClasses,
  graphDependents,
  scoreChangeRisk,
  type ChangeRisk,
  type ChangeRiskContext,
  type ChangeRiskFacts,
  type ChangeRiskLevel,
  type ChangeRiskQuestion,
  type ChangeRiskReason,
  type ChangeRiskSettings,
} from "./change-risk";
export { prLoopRiskAt, prRiskDependents, scorePrSet, type PrLoopRisk } from "./components/pr-risk";

export { driftNotifyFields, NOTIFY_MESSAGE_WORDS_FLOOR, productNotifySource, productNotifyWords, productSendOptions, type DriftNotifyInput } from "./notify-product";

/** The first chant with `chant notify relay` and the notify relay buttons (#4611). */
export const NOTIFY_RELAY_FLOOR = "0.124.55";

/**
 * The first chant whose product pipeline has the comment preview
 * (`previewComment`, `build --pr-loop --preview-comment`) and whose
 * `components pr-plan` takes `--target` (#4620). A product feature-detects
 * `prCommentPreviewJob` and this constant together.
 */
export const PR_PREVIEW_FLOOR = "0.124.55";
export {
  decideRelayClick,
  handleRelayRequest,
  NOTIFY_RELAY_POINTS_FLOOR,
  relayPrincipalFor,
  RELAY_ENV,
  slackRelayClick,
  slackSignature,
  startRelayServer,
  teamsRelayClick,
  teamsSignature,
  verifySlackRequest,
  verifyTeamsRequest,
  type RelayAnswer,
  type RelayClick,
  type RelayDeps,
  type RelayPending,
  type RelayRequest,
  type RelayResponse,
  type RelaySettings,
} from "./notify-relay";
export {
  componentWaveOutputsFile,
  componentWaveSteps,
  componentWavesSpec,
  productAgentSpec,
  productAlertAgent,
  productApplyFailedAgent,
  productCommand,
  productScheduleAgent,
  productVerifyFailedAgent,
  productDriftAgent,
  productPipelineJobs,
  productWavesSpec,
  productWavesSpecFile,
  PRODUCT_WAVES_SPEC_DIR,
  type ComponentWaveStepOptions,
  type ComponentWaveSteps,
  type ComponentWavesSpecOptions,
  type ProductAgentOptions,
  type ProductPipelineJobs,
  type ProductPipelineOptions,
} from "./components/product-pipeline";
export { prActionJob, PR_ACTION_JOB, prApplyComment, prCommentLockJobs, prCommentPreviewJob, prLoopSetup, engineSetupLines, withProductBin, type PrActionJob, type PrActionJobOptions, type PrCommentLockJob, type PrCommentPreviewJob } from "./components/pr-pipeline";

/**
 * The product plan (#4799): `productPipelineJobs(forge, env, { words,
 * productPlan })` runs the product's plan verb in place of `pr-plan`, one
 * plan job and one plan-note job per target, each with only its target's
 * variables and secrets and an optional write probe, and `pr-post` posts the
 * plan note hand-off the verb wrote (`planNoteHandoff`, `PR_PLAN_NOTE_FILE`
 * in `@intentius/chant/pr-plan-note`). The forge lexicons render the
 * workflow in process with no component graph: `generateProductPlanPipeline`
 * (github), `generateForgejoProductPlanPipeline` (forgejo) and
 * `generateGitlabProductPlanPipeline` (gitlab), each under
 * `components/product-plan-pipeline`. A product feature-detects on this
 * floor.
 */
export const PRODUCT_PLAN_FLOOR = "0.124.86";
export { productPlanJobs, PR_PLAN_NOTE_WORDS_ENV, type ProductPlanJob, type ProductPlanOptions, type ProductPlanTarget } from "./components/product-plan";
export { planNoteHandoff, PR_PLAN_NOTE_FILE, type PrPlanNoteHandoff } from "./pr-plan-note";

/**
 * The first chant whose product plan carries the plan-job steps beside the plan verb and the note job's own lines (#4899, #4931): `productPlan.login` and a target's `login` (ci-login) with the job's OIDC token, `idTokens`, `pending`, `controlRead`, `setup` steps, job-level `env`, `report`, `concurrency`, the comment re-plan `replan`, and `noteSteps`; a hand-off's `marker` kept under the note words' `productMarker`; and the note job's notices and overdue Ops under a hand-off's counts.
 */
export const PRODUCT_PLAN_STEPS_FLOOR = "0.124.88";
export { PLAN_ARGUMENT_ENV, PLAN_NOTE_NOTICES_ENV, type ProductPlanReplanJob, type ProductPlanSetupStep } from "./components/product-plan";

/**
 * The first chant whose `parseProductComment` takes `leaveCommit` and that has `commitWordOf` (#4890): a comment job that is not the commit job leaves every comment for a commit word to it, a malformed one included, so the comment gets one reply.
 */
export const COMMENT_LEAVES_COMMIT_FLOOR = "0.124.88";

/**
 * The first chant with the comment job on GitHub and Forgejo and the replies to commands no job runs (#4946): `commentJob` in the product pipeline (`chant components pr-comment`, `answerProductComment` in `@intentius/chant/ci-comment-commands`), which replies to a refusal and to a command the pipeline runs no job for, and with waves on merge starts a merged pull request's apply again; the words' `replies` and an alias's `refuse`, which the GitLab note poll reads too, as `chantNoteRuns`' `members`; `retryApply`; and `locks: "plan"` in GitHub's and Forgejo's product plan, with the lock, unlock and comment lock jobs.
 */
export const COMMENT_COMMANDS_FLOOR = "0.124.89";
export { answerProductComment, answeredElsewhere, COMMENT_JOBS_ENV, commentRuns, PR_COMMENT_JOB, RERUN_APPLY_JOBS, rerunApplyJobs, type CommentJobs, type CommentOutcome, type CommentRuns, type AnswerCommentOptions } from "./ci-comment-commands";
export { forkReply, memberReply, notRunReply } from "./ci-comment-replies";
export type { CiProductCommentReplies } from "./ci-product-words";
export { productCommentJob, type ProductCommentJob } from "./components/product-pipeline";

/**
 * The first chant whose product plan locks what a change reaches (#4979): `productPlan.reach`, a reach line the lock job runs at the target branch's commit with `chant lock --reach` (`@intentius/chant/lifecycle/reach-locks`), on GitHub, Forgejo and GitLab, where the lock job runs in the plan notes pipeline with `--open` beside the comment lock and unlock jobs; and whose comment job answers a re-plan comment with flags the product plan's re-plan cannot take (`noPlanFlags`).
 */
export const PRODUCT_PLAN_REACH_LOCKS_FLOOR = "0.124.89";
export { LOCK_REACH_ENV, reachedTargets, reachOpen, type Reached, type ReachInput } from "./lifecycle/reach-locks";
export { productPlanReachLock, type ProductPlanReachLock } from "./components/product-plan";
export { planFlagsReply } from "./ci-comment-commands";
/** INTENTIUS/terragucci#1461: comment commands limited to logins and teams on GitHub and Forgejo. */
export { COMMENT_ALLOW_COMMANDS, COMMENT_ALLOW_ENV, COMMENT_ALLOW_TOKEN_ENV, TeamReadError, commentAllowProblems, decideCommentAllow, type CommentAllow, type CommentAllowCommand, type CommentAllowDecision, type CommentAllowReads } from "./ci-comment-allow";
export { COMMENT_ALLOW_FLOOR } from "./release-floors";

/**
 * The first chant whose comment job stops a merged pull request's re-run at a wave (#4979): `/<product> apply wave-<n>` writes a stop for the merge commit on `chant/lifecycle` (`_waves/<op>.stops.json`, `@intentius/chant/op/wave-stop`) before GitHub's re-run or Forgejo's dispatch, and `chant run wave` leaves each wave after n waiting (exit 3).
 */
export const WAVE_STOP_FLOOR = "0.124.89";
export { setWaveStop, waveStopAt, waveStopLine, type WaveStop } from "./op/wave-stop";

/**
 * The first chant whose Op waves run before merge (#4984): `wavesBeforeMerge` in the product pipeline, where the comment job (GitHub, Forgejo) or the note poll (GitLab) decides `/<product> apply [wave-<n>]` on an open pull request (`decideWavesBeforeMerge`, `@intentius/chant/op/before-merge-decide`), records the head and its digest on `chant/lifecycle` (`_waves/<op>.before-merge.json`) and starts the waves for it; the generators' `beforeMerge`, whose guard admits that head alone, whose jobs check it out and read the base from the default branch, and whose `before-merge-done` job merges and releases the locks (`chant run wave --merge`); `waveJobs.<wave>.prelude`; the GitLab note poll's wave stop (`chantNoteRuns`' `waves`); a re-plan word that never starts with `-`; and the terraform lexicon's reach helpers (`@intentius/chant-lexicon-terraform/reach`).
 */
export const WAVES_BEFORE_MERGE_FLOOR = "0.124.90";
export { BEFORE_MERGE_DIGEST_ENV, BEFORE_MERGE_DONE_JOB, BEFORE_MERGE_HEAD_ENV, BEFORE_MERGE_PR_ENV, beforeMergeDigest, beforeMergePath, beforeMergeProblems, WAVES_BASE_ENV, type BeforeMergeDecision, type BeforeMergeRecord, type OpWavesBeforeMerge } from "./op/before-merge";
export { decideWavesBeforeMerge, defaultPipelineFiles, type WavesBeforeMergeJobs } from "./op/before-merge-decide";
export type { ProductWavesBeforeMerge } from "./components/product-pipeline";

/**
 * The first chant whose Op waves post the apply statuses (#4987): the generators' `applyStatus`, a job `apply-status-<n>` after each wave at the default branch's commit that posts `<product>/apply` on the commit the waves applied (a before-merge run's decided head) with `chant run wave --apply-status` (`@intentius/chant/op/apply-status`), and the product pipeline's `applyStatus`; whose product plan takes `staleNotes`, each target's note carrying the target branch's commit and a `stale-notes` job beside wave 1 on a push marking each target's note (`pr-post --stale` with one `--member` per target); whose `productPipelineJobs` returns `waves.pipeline` for the generators; and whose GitLab reach line reaches the lock and note-commands jobs unexpanded (`expand: false`).
 */
export const WAVES_APPLY_STATUS_FLOOR = "0.124.90";
export { applyStatusJobName, opWaveApplyStatus, postOpWaveApplyStatus, type OpWaveApplyStatus, type OpWavesApplyStatus } from "./op/apply-status";

/**
 * The first chant whose before-merge waves never run the change's code beside a write token (#4987): with `beforeMerge` each wave is a plan job (the change's code, a checkout with no credentials kept, a read-only token; GitLab drops `CHANT_FORGE_TOKEN` and the job token), a gate job at the default branch with the token, an applying job on the saved plan with no write token, and a record job at the default branch that writes the run records (`chant run wave --phase plan|gate|apply|record`, `@intentius/chant/op/op-waves-split`). A `rest` wave is refused with `beforeMerge`.
 */
export const WAVES_BEFORE_MERGE_SPLIT_FLOOR = "0.124.90";
export { opWaveSplitJobs, type OpWavePhase, type OpWaveSplitJob } from "./op/op-waves-split";

/**
 * The first chant whose split before-merge waves take a `step` spec, Forgejo's hand-off, holds on other gates and one approval per wave (#4992): the plan job saves each run's step plan, the gate job leases the rows they change (no heartbeat; the decision names the lease) before it spends the approval, the applying job plans its runs again through the step and applies each whose digest the decision holds, and the record job writes the release records and lets go of the rows; a hook in the plan or apply job that holds the wave on another gate reads it with no write token and leaves its pending fact to the gate or record job; on Forgejo the plan and applying jobs hand their files on as job outputs (`packJs`), never through the artifact upload, and the gate and record jobs keep them as the artifacts; the plan job names no environment on GitHub (a wave's `planEnvironment` when set; on GitLab it prepares it), so the environment's reviewers are asked once. A `rest` wave splits from {@link WAVES_BEFORE_MERGE_REST_FLOOR} on.
 */
export const WAVES_BEFORE_MERGE_STEP_FLOOR = "0.124.90";
export type { OpWaveSavedStep, OpWaveSplitHandoff, OpWaveSplitLease } from "./op/op-waves-run";

/**
 * The first chant whose split waves run a product's own process in every job (#4994): the product wave hook's `hooks` (`runChantInProcess(["run", "wave", ..., "--phase", <phase>], words, { wave: { afterPlan, capabilities, hookExec, runHooks, hooks } })`, `RunOpWaveOptions.inProcessHooks`) serves a spec hook by its name in the process of whichever job runs it, plan, gate or applying job or the one-job shape, in place of a command that called back over a socket; `opWaveProductStateDir` is where the plan job's code keeps what the later jobs read; a `record: true` hold in the plan job is spent by the gate job for a re-run of the hook at the wave's commit (an applied line with `rerun.head`), which the next run's plan job runs and its gate job finishes (`holdsFinished`); and `waveJobs.<wave>.artifact.path` takes a list and `waveJobs.<wave>.gate` gives the gate job a report and an artifact, so a product's own upload steps go through chant's Forgejo hand-off.
 */
export const WAVES_PRODUCT_HOOKS_FLOOR = "0.124.90";
export type { OpWaveHandedFinished, OpWaveInProcessHook, OpWaveInProcessHookCall } from "./op/op-waves-run";
export { opWaveProductStateDir } from "./op/op-waves-split";

/**
 * The first chant whose split before-merge waves take a `rest` wave (#4992): its four jobs run one wave per run, the wave `CHANT_WAVES_WAVE` names (their own by default), and its record job, once the run applied and the plan found another wave, starts the waves workflow again for it (GitHub and Forgejo: a dispatch with the inputs `wave` and the decision's `pr`, `head` and `digest`, or a push's `commit`; GitLab: a pipeline with the same variables, with `CHANT_FORGE_TOKEN`), whose guard admits it as the same decided head; the jobs of the waves before it do not run in that follow-on; the record job's note (`rest-wave.json` beside the outcomes, `@intentius/chant/op/op-waves-follow-on`) tells `before-merge-done`, the control dispatch and the apply status that a run which started a follow-on is not the last.
 */
export const WAVES_BEFORE_MERGE_REST_FLOOR = "0.124.90";

/**
 * The first chant whose rest wave's record job records each follow-on it starts on `chant/lifecycle` before it starts it (#4998): `_waves/<op>.follow-on.json` keeps, per decided head or pushed commit, the wave started, the run that started it, the decision (`pr`, `digest`) or the `commit`, and the outcomes of every run of the chain so far; the guard admits a follow-on only for the wave that record names, so a wave started by hand past it is refused; and the last run's control dispatch, apply status and `before-merge-done` add up the outcomes of every run of the chain (the note's `chain`), so a chain whose last wave changed nothing reports `applied`.
 */
export const WAVES_FOLLOW_ON_RECORD_FLOOR = "0.124.90";

/**
 * The first chant whose product plan takes `watches`, the product's own scheduled jobs the note job's `pr-post` checks for having stopped with the job's token (#4888), and whose `checkOverdueOps` and `overdueOpsAt` take a product's `logPrefix` and `label`.
 */
export const PRODUCT_PLAN_WATCHES_FLOOR = "0.124.88";
export { PLAN_WATCHES_ENV, watchesForTarget } from "./op/schedule-overdue";

/**
 * The first chant whose product plan's `watches` take `targets` (#4988): a watch scoped to those targets is checked by their notes alone, and the note of another target checks neither it nor the discovered Op of its name (`watchesForTarget`).
 */
export const PRODUCT_PLAN_WATCH_TARGETS_FLOOR = "0.124.90";

/**
 * The first chant whose product plan takes `record` (#4899): the plan step writes the plan job's run record into the hand-off, and the note job keeps it as Op `pr-plan` on `chant/lifecycle` with `pr-post --record-run <plan job>` (`--open` on GitLab), as `chant ci run plan --in-place` records `pr-plan`'s.
 */
export const PRODUCT_PLAN_RECORD_FLOOR = "0.124.88";
export { PLAN_RUN_OP, PLAN_RUN_RECORD_FILE, readPlanRunRecord } from "./pr-plan-record";

/**
 * The first chant whose product plan carries what terragucci's and sql-yodeler's plan jobs did themselves (#4963, #4951): `trade` (a plan's or a target's) before the checkout, `replan: { dispatch, reply, notAffected }` (a re-plan from `workflow_dispatch`, a reply to a comment no other job takes, `pr-post --not-affected`), `previousMarker` (`CHANT_PLAN_PREVIOUS_MARKER`), `noteSteps.pullRequest`, a `PrReport`'s `marker`, and a hand-off of the product's own note text (`planBodyHandoff`).
 */
export const PRODUCT_PLAN_REPLAN_FLOOR = "0.124.89";
export { gitlabReplanArgumentLines, PREVIOUS_MARKER_JS, replanDecideJs, type ProductPlanReplanOptions } from "./components/product-plan";
export { planBodyHandoff, PLAN_BODY_LIMIT, type PrPlanBodyHandoff } from "./pr-plan-note";

/**
 * The first chant whose note job compares the plan's subject with the previous note's (#4972), on GitHub, Forgejo and GitLab: a plan note hand-off's `subject` (`PrPlanSubject`, an id and named parts) is kept in the note, and `pr-post` adds the note words' `sinceLast` line, naming the parts added, gone and changed (`subjectParts`), when the previous note kept another id. The plan job reads no note, and `previousMarker` is deprecated.
 */
export const PRODUCT_PLAN_SUBJECT_FLOOR = "0.124.89";
export { PLAN_SUBJECT_LIMIT, planSubjectProblem, sinceLastLine, subjectChanges, type PrPlanSubject, type PrPlanSubjectPartWords } from "./pr-plan-note";

/**
 * The first chant whose product plan keeps a product's own names (#5003): `workflowFile` (the generators' `path`), `jobNames` (the plan, note, re-plan and re-plan note jobs, with `{target}`), `statusContext` (which `pr-post --context`, the pending step, the stale job and the apply before merge use) and `reportDir` (`{output}`, the hand-off, the artifact's path and `pr-post --output`), and whose `pr-post --open` finds a plan job of the product's name (`--plan-job`).
 */
export const PRODUCT_PLAN_NAMES_FLOOR = "0.124.91";
export { productPlanContext, productPlanReportDir, productPlanWorkflowFile, productPlanWorkflowName } from "./components/product-plan";

/**
 * The first chant whose GitLab product plan job keeps a product's own artifacts beside the report directory (#5004): `productPlan.artifacts: { paths, reports }`, as `artifacts:paths` and `artifacts:reports`, such as terragucci's `terraform` report for the merge request's widget, with `{target}` and `{output}` filled. GitHub and Forgejo refuse it.
 */
export const PRODUCT_PLAN_ARTIFACTS_FLOOR = "0.124.91";

/**
 * The first chant whose GitHub and Forgejo product plan, after a `login` or with `idTokens`, starts every step after the checkout but the login's without `ACTIONS_ID_TOKEN_REQUEST_URL` and `ACTIONS_ID_TOKEN_REQUEST_TOKEN` (#5021), as after a `trade`: the setup, the probe and the plan step, in the plan and the re-plan job, so the change's code can request no token. A product's own `idTokens` leave them in the plan step, whose verb requests them.
 */
export const PRODUCT_PLAN_LOGIN_TOKENS_FLOOR = "0.124.92";

/**
 * The first chant whose pull request jobs on GitHub and Forgejo name the pull request's head, `github.event.pull_request.head.sha`, where `github.sha` named the merge preview (#5020): the product plan's pending step (`CHANT_PENDING_SHA`), the note job's `HEAD_SHA` (the product plan's, the pull request loop's and the product pipeline's) and the `env-post` job's. `pr-post --head <head>` takes a report, a plan note hand-off or a run record for the head or for the run's merge preview the plan job checked out (`plannedForHead`), so a product's plan verb may write its hand-off for either.
 */
export const PR_HEAD_SHA_FLOOR = "0.124.92";

/**
 * The first chant whose Op waves generators keep a product's own names (#5022): `jobNames` (every job they write: a wave's, deciding, share and job group jobs, a split wave's plan, gate, apply and record jobs, the policy and evidence jobs, the apply status, stale, before-merge done and control jobs; `needs:`, `if:`, `{job}` and `--from-job` follow it), `stageNames` (GitLab), `artifactNames` (the outcome, decision, saved plan and check claims artifacts, and the pattern a wave job downloads the earlier outcomes with), `workflowFile` (the generators' file and the follow-on's dispatch), `runIf` (the jobs go in the product's own workflow, each running on a push it admits or a before-merge or follow-on dispatch, with its own permissions; on GitLab joined to every rule) and `dispatchInputs` (the dispatch inputs' names, which the comment job's dispatch and the follow-on use), with `buildForgejoOpWavesDoc` for the Forgejo jobs, and whose product pipeline's `wavesBeforeMerge` takes `workflowFile` and `dispatchInputs`.
 */
export const OP_WAVES_NAMES_FLOOR = "0.124.92";

/**
 * The first chant whose product pipeline names its comment job and its waves' jobs as the product does (#5027): `commentJob: { jobName }` (default `comment`, such as terragucci's `apply-comment`), refused when another job of the workflow has the name, and `wavesJobNames`, the Op waves generators' `jobNames`, which `waves.pipeline` carries to the generator and `waves.jobs` takes, and under which the comment job's re-run of a merged pull request's apply looks for the waves' jobs (`CHANT_COMMENT_JOBS` `applyJobs`, `rerunApplyJobs`), so terragucci's `apply-wave-<k>`, `-share-<n>`, group jobs and `apply-rest` run again. Without them the job is `comment` and the re-run looks for `RERUN_APPLY_JOBS`, as before.
 */
export const PRODUCT_JOB_NAMES_FLOOR = "0.124.92";

/**
 * The first chant whose Op waves run from the repository's default branch by the name the forge gives it at run time (#5032): the spec's `defaultBranch: true`, with or without `branches` beside it. Every job's guard admits the default branch (GitLab's `CI_DEFAULT_BRANCH`; on GitHub and Forgejo `CHANT_DEFAULT_BRANCH`, which each guarded job sets from `github.event.repository.default_branch`) and the named branches, every GitLab rule matches `$CI_DEFAULT_BRANCH` (the push's, the before-merge and the follow-on pipelines', the evidence, status, control and stale-notes jobs'), the GitHub and Forgejo jobs' `if:` names it when the product gives no `runIf`, and the stand-down counts a newer commit on it. Without it the waves run from `branches`, default `main`, as before.
 */
export const OP_WAVES_DEFAULT_BRANCH_FLOOR = "0.124.93";

/**
 * The first chant whose Op waves generators take `firstWaveNeeds` (#5032): the product's own jobs, such as terragucci's `check`, that the first wave's own or deciding job (and before merge its plan job, and on GitLab its policy job) needs, so a push that fails the product's check applies nothing. GitHub and Forgejo: each must pass, or, in a dispatched run, not have run, and it goes with `runIf`; GitLab: optional needs, each to pass. Absent, the jobs render as before.
 */
export const OP_WAVES_FIRST_WAVE_NEEDS_FLOOR = "0.124.93";

/**
 * The first chant whose notify config takes `relayName` (#5033): the relay's name as people mention it in Teams, a plain value, which `sendNotify` (and so a wave's and a drift notice's messages) passes to the Teams card over the product's words' own, so a waiting wave's card spells out `reply @<name> approve <token>`. Without it the messages are as before.
 */
export const NOTIFY_RELAY_NAME_FLOOR = "0.124.93";

/**
 * The first chant whose Op waves resume keeps a product's names (#5034): `resumeWorkflowFile` names the GitHub and Forgejo resume workflow's file (such as terragucci's `terragucci-resume.yml`; default `<spec>-resume.yml`, refused on GitLab and when it is the waves' own file), and `jobNames` is called for the resume job with the role `resume` (GitHub and Forgejo `resume`, GitLab `<spec>-resume` by default). Without them the files render as before.
 */
export const OP_WAVES_RESUME_NAMES_FLOOR = "0.124.93";

/**
 * The first chant whose Op waves before merge take `beforeMerge.environment` (#5037): the forge environment the job after the last wave runs in, so a merge token scoped to it reaches that job alone (GitLab `environment: { name, action: access }`, GitHub `environment: <name>`; Forgejo refuses it), with the product pipeline's `wavesBeforeMerge.environment` carried through `waves.pipeline`. Without it the job is as before.
 */
export const WAVES_BEFORE_MERGE_ENVIRONMENT_FLOOR = "0.124.93";

/**
 * The first chant whose GitLab note poll keeps a product's names (#5038): the product pipeline's `noteCommandsJob` gives its job's name (default `note-commands`), its stage (default the job's name) and the variable and value a pipeline schedule starts it with (default `CHANT_NOTE_COMMANDS=1`), such as terragucci's `comments` job and `TERRAGUCCI_SCHEDULE=comments`, rendered in the job, its stage, its rule, its resource group and the workflow's rules. Refused on GitHub and Forgejo, without `noteCommands`, and on a name another job has. Without it the pipeline is as before.
 */
export const NOTE_POLL_NAMES_FLOOR = "0.124.93";

/**
 * The first chant whose Op waves generators take `commandToken` (#5044), GitHub and Forgejo: the jobs that run only the default branch's code (a push's wave, deciding, share and job group jobs; a split wave's gate and record jobs) hand their command step the job's token as `GITHUB_TOKEN`, so the spec's `respond` posts a refused wave's diff and a failed apply's triage and a product's hooks can read the forge, and ask for `permissions` beside chant's own. A split wave's plan and applying jobs never get it; GitLab refuses it. Without it no wave job holds a token, as before.
 */
export const OP_WAVES_COMMAND_TOKEN_FLOOR = "0.124.94";

/**
 * The first chant whose GitLab Op waves generator takes `cache` (#5045): the `cache:` entry or entries of each job that runs the wave's command (the wave's own, deciding, share and job group jobs, the policy job, a split wave's plan and applying jobs), such as terragucci's Terragrunt sources and providers cache. The gate and record jobs take none; GitHub and Forgejo refuse it, since a wave's `setup` step does this there. Without it no wave job has a cache, as before.
 */
export const OP_WAVES_GITLAB_CACHE_FLOOR = "0.124.94";

/**
 * The first chant whose Op waves generators take `controlGroup` and `resumeGroup` (#5053): the control job's group (GitHub and Forgejo `concurrency` with `cancel-in-progress: false`, GitLab `resource_group`), with `{commit}` standing for the commit it tells the control repo about, so a push's run and a resume's run send one dispatch per commit; and the GitLab resume job's `resource_group`. Without them neither job has a group, as before.
 */
export const OP_WAVES_GROUPS_FLOOR = "0.124.94";
export { opWavesArtifacts, opWavesCommandToken, opWavesControlGroup, opWavesDispatchInputs, opWavesGitlabCache, opWavesNamer, opWavesResumeGroup, opWavesResumeWorkflowFile, opWavesWorkflowFile, type OpWavesArtifactNames, type OpWavesCommandToken, type OpWavesDispatchInput, type OpWavesJobNames, type OpWavesJobRef, type OpWavesJobRole, type OpWavesStageNames, type OpWavesStageRef } from "./op/op-waves-names";

/**
 * Day-2 actions in the product pipeline (#4654): the `action` comment
 * command counted as answered by the product's own workflow
 * (`productPipelineJobs(forge, env, { words, actions: true })`), or the
 * pipeline's own action job (`actionJob`, `build --pr-loop --action-job`),
 * which answers the comment and a dispatch with a member and an action
 * input, and runs the product's action verb with `--from-event`. The verb
 * reads what was asked with `productActionFromEnv`. A product
 * feature-detects on this floor.
 */
export const PRODUCT_ACTIONS_FLOOR = "0.124.58";
export { CI_SERVICES_FLOOR, engineServices, githubServices, gitlabServices, serviceWaitLine, servicesJobEnv, type CiService } from "./components/ci-services";
export { renderPrNote, prStatusContext, prApproveCommand, prApproveCommands, prApproveTargets, prMergeSentence, type PrMemberDetail } from "./pr-loop";
export { upsertPlanNote } from "./pr-post";

/**
 * The approval status before merge (#4630): under a `pr-review` wave, the
 * op waves generators add a job that posts `<product>/approval` on each
 * open pull request's head. A product feature-detects on
 * `APPROVAL_STATUS_FLOOR`.
 */
export const APPROVAL_STATUS_FLOOR = "0.124.56";
/**
 * The approval status for `pull-request` waves too (#4630, 2026-10-28
 * ruling): the generators add the record-plans and approval-status jobs for
 * a spec whose waves take the pull request's own approval, and the status
 * reads that approval's coverage of each wave's change set. A product such
 * as plywood, whose waves all take `approval: pull-request`, feature-detects
 * on this floor.
 */
export const APPROVAL_STATUS_PULL_REQUEST_FLOOR = "0.124.56";
export { opWavesPostsApprovalStatus } from "./op/op-waves";
export { approvalStatusOf, headWaveHolds, postApprovalStatus, postOpenApprovalStatuses, type ApprovalStatus, type ApprovalStatusInput } from "./op/approval-status";

/**
 * Responses to pipeline events (#4629): a refused wave's diff, a failed
 * apply's triage and the pull request description check, in the product's
 * words. `productPipelineJobs(forge, env, { words, respond, decide })` turns
 * them on and off; a product feature-detects on `CI_RESPOND_FLOOR`.
 */
export const CI_RESPOND_FLOOR = "0.124.56";

/**
 * `chant build --pr-loop` carries `--merge auto --merge-token-env <VAR>
 * [--merge-method <m>]` (#4636), `--respond <list>`, `--decide-backend` and
 * `--decide-model` (#4629) into the generated pull request jobs. Before it
 * the build parsed them and wrote jobs without them; a product that writes
 * its pull request jobs with the build feature-detects on this floor.
 */
export const PR_LOOP_BUILD_FLAGS_FLOOR = "0.124.56";

/**
 * A repository's own jobs in the generated pipeline file (#4769):
 * `mergeOwnJobs` adds a map of jobs (or `readOwnJobsFile`'s) after chant's
 * and refuses a name chant's file has or a GitLab keyword; `keepOwnJobs`
 * carries over the old file's jobs that run neither `chant` nor the
 * product's bin. `chant build --components --generate <forge> --own-jobs
 * <file>` and `--keep-own-jobs` do the same on the build line. A product
 * feature-detects on `OWN_JOBS_FLOOR`.
 */
export {
  GITLAB_RESERVED_JOB_NAMES,
  GITLAB_TOP_KEYWORDS,
  isGeneratedJob,
  jobBlocks,
  jobNames,
  keepOwnJobs,
  mergeOwnJobs,
  OWN_JOB_NAME,
  OWN_JOBS_FLOOR,
  OWN_JOBS_FORGES,
  OWN_JOBS_LINE,
  OwnJobsError,
  ownJobsOf,
  ownJobsProblems,
  ownJobsYAML,
  readOwnJobsFile,
  GITLAB_ROOT_FILE,
  gitlabRootFile,
  type GitlabRoot,
  type GitlabRootOptions,
  type KeepOwnJobsOptions,
  type MergeOwnJobsOptions,
  type OwnJobsForge,
} from "./ci-own-jobs";

/**
 * The Forgejo generators write a workflow-level run group a product asks for
 * (#4771): `runGroup: "pull-request"` on the components pipeline (`chant
 * build --components --generate forgejo --run-group pull-request`) and
 * `runGroup: "commit"` on an op waves spec (its `options`, or `chant run
 * --generate forgejo --spec <file> --run-group commit`). A workflow with a
 * group of its own keeps it, and GitHub and GitLab files are unchanged. A
 * product feature-detects on this floor.
 */
export const FORGEJO_RUN_GROUP_FLOOR = "0.124.77";
export { RUN_GROUP_KEYS, type RunGroupKey } from "./lexicon";

/**
 * `chant build --pr-loop` takes the control repo (#4772): `--control <repo>`
 * and `--control-setting <key>=<value>` (op, member, readTokenSecret, and
 * the rest of the control settings) are the pull request loop's `control`,
 * so the note job the build writes reads the control repo's records itself,
 * the step `productPipelineJobs(...).post.control` returns. A product that
 * writes its pipeline with the build feature-detects on this floor.
 */
export const PR_LOOP_CONTROL_FLOOR = "0.124.77";
export {
  CI_RESPOND_DEFAULTS,
  CI_RESPOND_ENV,
  CI_RESPONSES,
  parseRespondList,
  renderRefusedDiff,
  renderTriage,
  respondList,
  resolveResponses,
  type CiRespondEvent,
  type CiResponses,
  type DescriptionFinding,
  type FailedApply,
  type RefusedDiff,
} from "./ci-respond";
export { refusedNote, respondDescription, respondOpWave, respondPrApply, triageOfOpWave, triageOfPrReport, refusedOfOpWave, refusedOfPrReport } from "./ci-respond-run";
export {
  WAVE_REFUSED_SUMMARY_FLOOR,
  WAVE_SUMMARY_COMMAND,
  WAVE_SUMMARY_ENV,
  WAVE_SUMMARY_TIMEOUT_MINUTES,
  WAVE_SUMMARY_TRIGGER,
  renderRefusedSummary,
  resolveWaveSummarySpec,
  summarizeRefusedWave,
  waveSummaryEnv,
  waveSummaryPrompt,
  waveSummarySettingsFromEnv,
  type WaveSummaryDeps,
  type WaveSummaryOutcome,
  type WaveSummarySettings,
  type WaveSummarySpec,
} from "./ci-respond-summary";

/**
 * Run one chant command line in this process with the product's words
 * (ruling C): what a product's bin calls for every command its verbs map
 * onto, and for the `chant ...` lines the generated jobs run through it. The
 * CLI loads on the first call, so importing this entry stays light.
 *
 * `cwd` is the directory the line runs in. It is the process's working
 * directory while the line runs and is put back after, so run one line with
 * a `cwd` at a time.
 */
export async function runChantInProcess(argv: string[], words: CiProductWordsInput | CiProductWords, options: { mcp?: ProductMcpHook; wave?: ProductWaveHook; cwd?: string } = {}): Promise<number> {
  const { runCommandInProcess } = await import("./cli/main");
  const run = (): Promise<number> => runCommandInProcess(argv, { words, ...(options.mcp ? { mcp: options.mcp } : {}), ...(options.wave ? { wave: options.wave } : {}) });
  if (options.cwd === undefined) return run();
  const was = process.cwd();
  process.chdir(options.cwd);
  try {
    return await run();
  } finally {
    process.chdir(was);
  }
}

/**
 * The agent job (#4616): `productPipelineJobs(forge, env, { words, agent })`
 * returns the agent's Op spec, and `productDriftAgent` the `agent` of a
 * scheduled drift Op; `chant run --generate` writes both. Feature-detect on
 * `CI_AGENT_FLOOR`.
 */
export { CI_AGENT_FLOOR, agentForbiddenPaths, type AgentSettings, type OpAgentSpec } from "./ci-agent";

/**
 * Agent jobs from a production alert (#5329): `productAlertAgent` returns the
 * alert agent's Op spec, and the relay (`chant notify relay`) reads the
 * alert sources and records the facts. Feature-detect on `AGENT_ALERT_FLOOR`.
 */
export { AGENT_ALERT_FLOOR, ALERT_SOURCES, DATADOG_PAYLOAD_TEMPLATE, HONEYCOMB_PAYLOAD_TEMPLATE, type AlertRecord, type AlertSource } from "./ci-agent-alert";
export { AGENT_JOIN_WINDOW_MINUTES } from "./agent-facts";

/**
 * Agent jobs from a failed apply and on a schedule (#5357):
 * `productApplyFailedAgent` and `productScheduleAgent` return the agents'
 * Op specs; an apply job records its failure for the agent with
 * `CHANT_AGENT_FACTS=apply-failed` and the relay key (chant's own wave and
 * `pr-apply` jobs, or `chant agent apply-failed` in a product's own job),
 * and `opWavesAgentFactsEnv` gives a product's wave jobs those variables.
 * Every agent's settings are checked against the default branch. Feature-
 * detect on `AGENT_FACT_TRIGGERS_FLOOR`.
 */
export { AGENT_FACT_TRIGGERS_FLOOR, AGENT_FACTS_ENV, AGENT_FACTS_TRIGGERS, APPLY_FAILED_ERROR_MAX, agentFactsOn, opWavesAgentFactsEnv, recordApplyFailed, type AgentFactsOption, type AgentFactsTrigger, type ApplyFailedRecord } from "./ci-agent-triggers";

/**
 * Agent jobs from a failed verify or soak (#5339): `productVerifyFailedAgent`
 * returns the agent's Op spec. A pipeline's promote jobs and wave jobs record
 * the facts with `agentFacts: { triggers: ["verify-failed"] }` (a failing soak
 * check, a failed verify step), and a rollback the stage requested stands.
 * Feature-detect on `VERIFY_FAILED_AGENT_FLOOR`.
 */
export { VERIFY_FAILED_AGENT_FLOOR, VERIFY_FAILED_OUTPUT_MAX, VERIFY_STEP_KINDS, isVerifyStep, recordVerifyFailed, type VerifyFailedRecord } from "./ci-agent-verify-failed";

/**
 * The agent guard (#4770): a Claude Code PreToolUse hook on Bash and a
 * wrapper per engine binary that refuse an agent's apply, approve or
 * override. A product passes its words (its name, the refusal) and rules
 * (engines, their refused subcommands and flags, its own refused commands)
 * to `installAgentGuard`, and `agentGuard` checks a command line in process
 * with the same rule. Feature-detect on `AGENT_GUARD_FLOOR`.
 */
export {
  AGENT_GUARD_FLOOR,
  agentGuard,
  agentGuardScript,
  agentGuardWrapper,
  CLAUDE_SETTINGS_LOCAL,
  CLAUDE_SETTINGS_SHARED,
  agentGuardSettings,
  installAgentGuard,
  withAgentGuardHook,
  type AgentGuard,
  type AgentGuardEngine,
  type AgentGuardInstall,
  type AgentGuardInstallOptions,
  type AgentGuardRules,
  type AgentGuardSpec,
  type AgentGuardVerdict,
  type AgentGuardWords,
} from "./agent-guard";

/**
 * After-plan hooks in a wave job's process (#4614): `runChantInProcess(["run",
 * "wave", ...], words, { wave: { afterPlan, capabilities } })`, or
 * `runOpWave({ afterPlan })` from `@intentius/chant/op`. Feature-detect on
 * `OP_WAVE_AFTER_PLAN_FLOOR`.
 */
export { OP_WAVE_AFTER_PLAN_FLOOR } from "./op/runtime";
/** The first chant whose after-plan hooks get the wave's change risk as `risk` (#5422), the shape `input.risk` has. */
export { OP_WAVE_AFTER_PLAN_RISK_FLOOR } from "./op/op-waves-after-plan";
export type { OpWaveAfterPlanHook, OpWaveAfterPlanResult, OpWaveAfterPlanRun, OpWaveAfterPlanWave, ProductWaveEnd, ProductWaveHook } from "./op/op-waves-after-plan";

/**
 * The standing pending gates waiting on a plan digest, with the pull request
 * a `pr-<n>` gate belongs to (#4607): what a product's approve verb reads so
 * a person types only the digest. Feature-detect on `pendingGatesByPlan`;
 * the ledger's git code loads on its first call. `parseRequiresList` checks
 * a product's `apply.requires` before it becomes `pr-apply --requires`.
 */
export { pendingGatesByPlan, pullRequestOfOp, standingPendingByPlan, type PendingGateByPlan, type PendingGatesByPlanOptions } from "./lifecycle/gate-pending-by-plan";
export { parseRequiresList, PR_APPLY_REQUIRES, type PrApplyRequire } from "./pr-requires";
/**
 * Every standing fact waiting for approval in an environment (#5480): op
 * waves, pipeline stages, components and the Op ledgers a product names,
 * each with the digest it binds and its approve line. Feature-detect on
 * `PENDING_APPROVALS_FLOOR`.
 */
export { approveArgv, pendingApprovals, pendingApprovalsIn, PENDING_APPROVALS_FLOOR, type PendingApproval, type PendingApprovalKind, type PendingApprovalsInput, type PendingApprovalsLedger, type PendingApprovalsSelect } from "./lifecycle/pending-approvals";

/**
 * Telemetry and MCP (#4555). A product's bin configures the exporter once
 * with its prefix (`configureOtlp({ prefix })`, or leaves it to its words),
 * and passes its MCP tools as `runChantInProcess(["serve", "mcp"], words, {
 * mcp: hook })`. Feature-detect on `configureOtlp` and
 * `PRODUCT_MCP_HOOK_FLOOR`: present means both are.
 */
export const PRODUCT_MCP_HOOK_FLOOR = OTLP_EXPORTER_FLOOR;
export type { ProductMcpContext, ProductMcpHook } from "./cli/mcp/product-tools";

/**
 * The `--propose` tier (chant#4655): `runChantInProcess(["serve", "mcp",
 * "--read-only", "--propose"], words, { mcp: hook })`, or `propose: true` on
 * the hook, serves the read-only server's tools plus the product tools that
 * declare `forgeWrite: true` on their `McpToolContribution`, tools that open
 * a pull request or a comment and do nothing else. A product's own tool and
 * hook types widen from `readOnly: true` to `readOnly: true` or `forgeWrite:
 * true` for these, and its hook gains `propose?: boolean`. Feature-detect on
 * `PRODUCT_MCP_PROPOSE_FLOOR`: on an older chant the read-only server drops a
 * `forgeWrite` tool, and `--propose` is not a flag it parses.
 *
 * `tools/list` gives each tool's MCP annotations from `MCP_TOOL_ANNOTATIONS_FLOOR`
 * on (chant#4823): `readOnly: true` and `forgeWrite: true` set `readOnlyHint`
 * and `destructiveHint`, and a contribution's `annotations` add the rest.
 */
export { MCP_TOOL_ANNOTATIONS_FLOOR, PRODUCT_MCP_PROPOSE_FLOOR, PRODUCT_TOOL_PROPOSE_WORDS } from "./cli/mcp/product-tools";
/** #5047: the Op waves keep the stopped-apply record (`approvals.remainder`, `approvals.spendStanding`), in place of a product's own. */
export { OP_WAVES_REMAINDER_FLOOR } from "./release-floors";
export { OP_WAVES_SPLIT_RESUME_FLOOR } from "./release-floors";
export { OP_WAVES_REMAINDER_PARITY_FLOOR } from "./release-floors";
/** #5061: the waves before merge lock and unlock on a comment by the reach line. */
export { WAVES_BEFORE_MERGE_LOCKS_FLOOR } from "./release-floors";
export type { McpToolContribution, ToolAnnotations } from "./mcp/types";
export {
  activeOtlp,
  configureOtlp,
  OTLP_EXPORTER_FLOOR,
  RunEventTrace,
  traceLink,
  type CapabilityTraceFacts,
  type CapabilityTraceSpan,
  type OtlpExporter,
} from "./otlp";
