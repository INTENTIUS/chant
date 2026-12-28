/**
 * The jobs of a generated pull-request pipeline (#3183): a plan job on every
 * pull request and, on every push to the target branch, a record job, or an
 * apply job when the pipeline opts into apply on merge (#4168).
 *
 * Each forge's generator (the github, gitlab and forgejo lexicons) adds its
 * own triggers, permissions and artifact handling; the commands and the
 * values they read from the forge live here so the three cannot disagree.
 *
 * - The plan job runs `chant components pr-plan` against the pull request's
 *   target commit. It writes nothing to `chant/lifecycle` and holds no forge
 *   token, since it runs the pull request's code (#4295): it writes the note
 *   and the status into its report with `--no-status`, and the `plan-note`
 *   job after it posts them with `chant components pr-post`
 *   ({@link prLoopPostJob}, ../ci-handover.ts).
 * - The record job (#4168 step 1, the default) runs `chant components
 *   pr-record` against the commit the push replaced. It plans the same
 *   members on the merged commit, stores the change set and writes the merge
 *   record, `_merges/<commit>.json` on `chant/lifecycle`. It applies nothing:
 *   a release that carries the commit deploys it. It needs write access to
 *   `chant/lifecycle`. One record runs at a time per environment.
 * - With `applyOnMerge` the apply job takes the record job's place. It runs
 *   `chant components pr-apply` against the commit the
 *   push replaced, finds the pull request that merged the pushed commit
 *   through the forge, and applies only when an approval stands for the
 *   digest it plans. With `requireReview` (off by default since #4168, on
 *   under the `review-rules` security group) the approver must also have
 *   approved the pull request on the forge. It needs write access
 *   to `chant/lifecycle`, to record the pending fact when the gate stops it.
 *   One apply runs at a time per environment.
 *
 * The apply job passes `--resume` (#3543) with a record path outside the
 * report directory, and each forge keeps that file in its CI cache under a
 * key that names the environment, the member and the pushed commit
 * (`prApplyRecordKey`). A re-run of a failed apply job restores it and
 * finishes the approved set under the same approval; the record itself is
 * checked against the pull request's gate, the commit, the selection and
 * the ledger before it counts (`pr-apply --resume`, #3464).
 *
 * Measuring the push from the commit it replaced works for merge commits,
 * squash merges and rebase merges alike, and every job measures from the
 * merge base of that commit and its own head (`resolveMergeBase`).
 *
 * With `events` (#4007) both commands pass `--events-json`, so the job log
 * carries the run-event stream, and keep a copy of it under the report
 * directory through `CHANT_RUN_EVENTS_DIR`, so the report artifact carries
 * it too. With `reportUrl` both pass `--report-url`, which copies the report,
 * the change set and the events where a reader outside CI can fetch them;
 * the job's own environment brings the credentials an `s3://` URL needs.
 * The record job passes the same flags as the apply.
 *
 * With `build` (#4088) both jobs run the project's build and `chant lint`
 * before their command, and fail on an error. A `cfn-deploy` member's plan
 * and apply read the built template, so a project with one needs it. The
 * build is `chant build --env <env>`, or `buildCommand` when the templates
 * come from several builds (`npm run build`).
 *
 * With `waveGate` (#4003) the apply runs a wave at a time: `pr-apply
 * --wave-gate <gate>`, each wave planned after the one before it applied. A
 * generator writes one apply job per wave of the component graph
 * (`prLoopWaveJobs`), job `apply-wave-<k>` passing `--wave <k>` and needing
 * the job before it, and the attempt record carries the approved set from
 * one job to the next. A wave whose plan the approved change set covers
 * applies under the pull request's approval; one whose plan moved stops at
 * `<gate>-wave-<k>` (exit 3), and re-running its job after the approval
 * carries on. `chant ci serve` runs the one apply job, which runs the waves
 * in order until one stops.
 *
 * Each generated job runs its command through `chant ci run plan|apply
 * --in-place` (#4156, `PrLoopJob.run`), so a forge job writes the same run
 * record the chant runner does: Op `pr-plan` or `pr-apply`, signed with
 * the runner key when `evidence.runnerKeySecret` names the secret that puts
 * it in `CHANT_RUNNER_KEY`, and naming the forge's run as its `runOrigin`. `ci run` runs `command` in the job's own
 * checkout with the job's environment, less the key. The plan passes
 * `--no-push`, so it still writes nothing to the remote `chant/lifecycle`.
 * The plan job gets no `CHANT_RUNNER_KEY` (#4328): it runs the pull request's
 * code, and a key in the job's environment is one that code could read and
 * sign with, whatever `ci run` leaves out of its steps. Its record is
 * unsigned.
 *
 * In a workspace member (#3465) both commands run in the member's directory
 * and pass `--member <name>`, so the member's gate (`pr-<number>-<member>`),
 * note and statuses stay apart from every other member's on the same pull
 * request. They still measure the whole change: a file outside the member
 * that one of its units reaches selects that unit.
 */

import { PLAN_JOB_NAMES, PREVIEW_JOB_NAMES } from "./plan-job-names";
import type { ForgeKind } from "../pr-forge";
import { PR_APPLY_GATE } from "../pr-loop";
import { parseRequiresList } from "../pr-requires";
import { CI_IMAGE, GITHUB_JOB_TOKEN, githubSecret, PR_ENV_IDENTITY_DEFAULT, PR_ENV_IDENTITY_MODES, PR_ENV_REPORT_DIR, type CiRunner, type PrEnvIdentityMode } from "../ci-jobs";
import { FORGE_TOKEN_VARS, GIT_READ_TOKEN_ENV, withoutForgeTokens } from "../ci-handover";
import { assertApplyRuntime, type OpWaveRuntime } from "../op/op-waves";
import { OIDC_REQUEST_VARS } from "../ci-identity";
import { parallelismProblem } from "../parallelism";
import { EMPTY_TREE_SHA } from "./changed-files";
import { layerWaves } from "../gated-waves";
import type { DriverComponent } from "./driver";
import type { GatedWavePipelineOptions } from "./gated-wave-pipeline";
import type { CloudTradeSpec, PipelineCloudIdentity } from "../ci-identity";
import { commandWord, commentLine, PRODUCT_ACTION_ENV, PRODUCT_ACTION_EVENT_FLAG, resolveProductWords, type CiProductWords, type CiProductWordsInput } from "../ci-product-words";
import { CHANT_EXIT } from "../exit-codes";
import type { ControlTarget } from "../control/dispatch";
import { CI_RESPOND_ENV, respondList, type CiResponses } from "../ci-respond";
import { NEXT_RELEASE } from "../release-floors";
import { opWavesAgentFactsEnv, type AgentFactsOption } from "../ci-agent-triggers";
import { REFUSED_WAVE_DIR, REFUSED_WAVE_DIR_ENV, waveSummaryJobEnv, type WaveSummarySpec } from "../ci-respond-summary-env";
import type { PipelineEvidence } from "../ci-evidence-jobs";
import type { PrCheckJobOptions } from "./pr-checks";
import { environmentSetJobInputs, resolveEnvironmentSet, type EnvironmentSets } from "./environment-sets";

/** The variable `chant ci run` reads its runner key from (`RUNNER_KEY_ENV` in ../workspace/ci-green.ts). */
const RUNNER_KEY_ENV = "CHANT_RUNNER_KEY";

/** Where both jobs write their reports, kept as a CI artifact. */
export const PR_LOOP_REPORT_DIR = ".chant/pr";

/**
 * The attempt record the apply job resumes from (#3543), relative to the
 * directory the job runs in. It sits outside `PR_LOOP_REPORT_DIR`, so the
 * report artifact never carries it: it holds the outputs the members read.
 */
export const PR_APPLY_RECORD = ".chant/pr-resume/pr-apply.json";

/**
 * The parts of an apply before merge, in order, each a job of its own
 * (`pr-apply --before-merge --phase <phase>`, ../cli/handlers/pr-apply-phases.ts).
 * `plan` and `apply` run the pull request's code and hold no forge token that
 * writes; the others run the target branch's.
 */
export const PR_APPLY_PHASES = ["check", "plan", "gate", "apply", "record"] as const;
export type PrApplyPhase = (typeof PR_APPLY_PHASES)[number];

/** Each phase's job. */
export const PR_APPLY_PHASE_JOBS: Readonly<Record<PrApplyPhase, string>> = { check: "apply-check", plan: "apply-plan", gate: "apply-gate", apply: "apply", record: "apply-record" };

/** What a listing calls the job of a phase: `apply before merge` for the one that applies, `apply before merge, plan` and so on for the rest. */
export function prApplyPhaseTitle(job: string): string {
  const phase = PR_APPLY_PHASES.find((p) => PR_APPLY_PHASE_JOBS[p] === job);
  return phase && phase !== "apply" ? `apply before merge, ${phase}` : "apply before merge";
}

/** Where a phase leaves what the next ones read, relative to the directory it runs in. */
export function prApplyPhaseDir(phase: PrApplyPhase): string {
  return `.chant/pr-apply/${phase}`;
}

/** The variable the check job names the pull request's head in, and the one the gate job lets the apply job start with. Each is a line of its job's `vars.env`. */
export const PR_APPLY_HEAD_VAR = "CHANT_APPLY_HEAD";
export const PR_APPLY_APPROVED_VAR = "CHANT_APPLY_APPROVED";

/** Refuse {@link PrLoopPipelineOptions.applyRuntime} for a member below the repository's root: a machine runs the project at the root of its clone. */
export function assertApplyRuntimeAtRoot(options: Pick<PrLoopPipelineOptions, "applyRuntime">, member: { name: string; dir: string } | undefined): void {
  if (options.applyRuntime && member && member.dir !== "." && member.dir !== "") {
    throw new Error(`applyRuntime starts a machine that runs the project at the root of its clone, and member ${member.name} is in ${member.dir}; leave applyRuntime out, and its apply runs in the forge's job`);
  }
}

/** The run a machine makes for an environment's apply before merge: one name for every pull request, so its identity can be bound to it. */
export function prApplyMachineOp(env: string): string {
  return `pr-apply-${env}`;
}

/** The ref a forge keeps pull request `pr`'s head under. */
export function pullRequestHeadRef(forge: ForgeKind, pr: number | string): string {
  return forge === "gitlab" ? `refs/merge-requests/${pr}/head` : `refs/pull/${pr}/head`;
}

/**
 * The image the pull-request pipeline runs in when the caller sets none. The
 * full `node` image has git, which both jobs measure the change with;
 * `PR_LOOP_SETUP` adds OpenTofu on top of it. A caller who sets `image`
 * brings both and gets no setup lines.
 */
export const PR_LOOP_IMAGE = CI_IMAGE;

/** Installs OpenTofu into `PR_LOOP_IMAGE`. */
export const PR_LOOP_SETUP = [
  "command -v tofu >/dev/null 2>&1 || (curl -fsSL https://get.opentofu.org/install-opentofu.sh -o /tmp/install-opentofu.sh && sh /tmp/install-opentofu.sh --install-method standalone)",
];

/**
 * The setup lines for a pipeline running in `image`: the install when it is
 * the default image, none otherwise. `engine` is the lines the project's
 * lexicons give (#4550, `LexiconPlugin.ciSetup`, {@link engineSetupLines}):
 * Pulumi or plunge for a Pulumi member, OpenTofu for a Terraform one. Absent,
 * OpenTofu, as before.
 */
export function prLoopSetup(image: string, engine?: readonly string[]): string[] {
  if (image !== PR_LOOP_IMAGE) return [];
  return engine && engine.length > 0 ? [...engine] : PR_LOOP_SETUP;
}

/**
 * Join the setup lines each lexicon gives (#4550), each line once, in the
 * order the lexicons come. A project whose lexicons give none gets none, and
 * {@link prLoopSetup} then falls back to OpenTofu.
 */
export function engineSetupLines(perLexicon: ReadonlyArray<readonly string[] | undefined>): string[] {
  return [...new Set(perLexicon.flatMap((lines) => lines ?? []))];
}

/**
 * Where the jobs keep their run-event files with `events` (#4007), as
 * `CHANT_RUN_EVENTS_DIR`: inside the report directory, so the report
 * artifact carries them.
 */
export const PR_LOOP_EVENTS_DIR = `${PR_LOOP_REPORT_DIR}/run-events`;

/**
 * An Azure Pipelines macro for a pipeline variable (#5350): `$(NAME)`, which
 * a step's `env:` maps in. A secret variable reaches a script only this way.
 */
export function azureMacro(name: string): string {
  return `$(${name})`;
}

/**
 * The options of the pull request loop the Azure Pipelines generator writes
 * (#5350): the plan on a pull request's build validation run, the
 * `plan-note` job after it, the record on a push to the target branch, the
 * stale marking and the comment-command poll. Every other option is
 * refused by name, so a pipeline never says it does what it does not.
 */
export const AZURE_PR_LOOP_OPTIONS: ReadonlySet<string> = new Set([
  "gate", "branch", "events", "reportUrl", "build", "buildCommand", "words", "engineSetup", "variables", "secrets",
  "parallelism", "refresh", "staleNotes", "noteCommands", "respond", "decide", "runners", "requireRunnerStart", "commentTargets",
]);

/** Why the Azure Pipelines pull request loop has no `key`, for the refusal. */
function azureLoopRefusal(key: string): string {
  if (key === "applyOnMerge" || key === "waveGate") return `${key}: an Azure Pipelines pull request loop records on merge, and a release deploys; it has no apply on merge`;
  if (key === "applyBeforeMerge" || key === "applyRequires" || key === "applyMerge") return `${key}: an Azure Pipelines pull request loop has no apply before merge`;
  return `${key} has no Azure Pipelines form in the pull request loop`;
}

/** Refuse each pull request loop option the Azure Pipelines generator does not write (#5350). */
export function assertAzurePrLoop(options: PrLoopPipelineOptions): void {
  for (const [key, value] of Object.entries(options)) {
    if (AZURE_PR_LOOP_OPTIONS.has(key)) continue;
    if (value === undefined || value === false || (typeof value === "object" && value !== null && Object.keys(value).length === 0)) continue;
    throw new Error(`--generate azure-devops: ${azureLoopRefusal(key)}`);
  }
}

/**
 * The line an Azure Pipelines build validation run sets `BASE_SHA` with
 * (#5350): the run checks out the pull request's merge commit, whose first
 * parent is the target branch's commit it merged with.
 */
export const AZURE_PR_BASE = 'BASE_SHA="$(git rev-parse --verify "HEAD^1^{commit}")" && export BASE_SHA';

/** The apply's flags about whose approval counts. */
const reviewFlags = (o: Pick<PrLoopPipelineOptions, "requireReview" | "countAuthorApprovals">): string[] => [
  ...(o.requireReview === true ? ["--require-review"] : []),
  ...(o.countAuthorApprovals === true ? ["--count-author-approvals"] : []),
];

/** The `prLoop` generator option (`ComponentPipelineOptions.prLoop`). */
export interface PrLoopPipelineOptions {
  /** The gate the apply waits on. Default `pr-apply`. */
  gate?: string;
  /**
   * The branch pull requests target and merges land on. Default `main` on
   * GitHub and Forgejo; on GitLab, the project's default branch.
   */
  branch?: string;
  /** Count an approval only from someone who approved the pull request on the forge. Default false (#4168): review rules are opt-in. */
  requireReview?: boolean;
  /** Count an approval of the plan by someone who wrote or pushed the change. Default false. `requireReview` overrides it. */
  countAuthorApprovals?: boolean;
  /** The job on merge (apply, or record since #4168) has `chant ci run` refuse to start without a runner-start statement for it (`--require-runner-start`, #4147), as under the `isolated-runners` security group (#4168). Default false. */
  requireRunnerStart?: boolean;
  /**
   * Apply the approved plan on merge (#4168), as every pull-request pipeline
   * did before #4168: the apply job in place of the record job. Default
   * false, so a merge deploys nothing. `waveGate` needs it.
   */
  applyOnMerge?: boolean;
  /**
   * Apply an open pull request before it merges (#4301, ws-106): the apply
   * job runs `pr-apply --before-merge` at the pull request's head, started
   * by a `/chant apply` comment on GitHub and Forgejo, or on GitLab by a
   * pipeline of the target branch with `CHANT_APPLY_PR` set. A merge still
   * records. `pr-apply` refuses unless the declaration at base sets
   * `ci.workflow: "apply-before-merge"`. It takes neither `applyOnMerge`,
   * `waveGate` nor `build`.
   */
  applyBeforeMerge?: boolean;
  /**
   * The requires checks the apply before merge asks (#4607): a product's
   * `apply.requires`, passed as `pr-apply --requires <list>`. Absent: all
   * four. Only with `applyBeforeMerge`.
   */
  applyRequires?: readonly string[];
  /**
   * Merge the pull request once its update before merge applied (#4636):
   * `pr-apply --merge auto --merge-token-env <tokenEnv>`. The token is the
   * merge's alone: on GitHub and Forgejo the job maps it from the secret of
   * that name, on GitLab it is a protected variable the project sets. Only
   * with `applyBeforeMerge`.
   */
  applyMerge?: { tokenEnv: string; method?: "merge" | "squash" | "rebase" };
  /**
   * Apply before merge on an op runtime in place of the forge's runner: the
   * `apply` job runs the target branch's code and starts a machine, which
   * checks out the approved commit and applies the approved plan with the
   * identity its profile gives it. The job trades for `cloud` alone, the
   * identity that starts the machine. Only with `applyBeforeMerge`, for a
   * project at the root of its repository.
   */
  applyRuntime?: OpWaveRuntime;
  /**
   * Stream each job's run events (#4007): `--events-json` on both commands,
   * and `CHANT_RUN_EVENTS_DIR` set to {@link PR_LOOP_EVENTS_DIR}. Default false.
   */
  events?: boolean;
  /**
   * Copy each job's report, change set and events to this `s3://` or
   * `file://` URL (#4007, `--report-url`), under `<pr>/<commit>/`. It is
   * passed in double quotes, so it may name a variable the job expands,
   * such as `$CHANT_REPORT_URL`.
   */
  reportUrl?: string;
  /**
   * Build and lint before `pr-plan` and before `pr-apply` (#4088): the build
   * line, then `chant lint`, each failing the job on an error. A `cfn-deploy`
   * member reads the built template, so a project with one sets this. The
   * build line is `chant build --env <env>` unless `buildCommand` names
   * another. Default false.
   */
  build?: boolean;
  /**
   * The shell line that builds the project in place of `chant build --env
   * <env>`, for a project whose templates come from several builds, such as
   * `npm run build`. Setting it turns `build` on.
   */
  buildCommand?: string;
  /**
   * A gate per wave on merge (#4003): the apply runs `pr-apply --wave-gate
   * <waveGate>`, a wave at a time, and a generator writes one apply job per
   * wave. Set from `--wave-gate` beside `--pr-loop` ({@link prLoopWithWaves}).
   */
  waveGate?: string;
  /**
   * The plan and apply cloud identities (#4296), from `ci.identity.cloud`
   * resolved for the pipeline's environment and member
   * (`resolveCloudIdentity` in ../ci-identity.ts). The plan job trades its
   * OIDC token for the plan identity before the checkout, the record job
   * for the plan identity, and the apply jobs for the apply identity.
   * Absent: no job requests an OIDC token.
   */
  identity?: PipelineCloudIdentity;
  /**
   * Which GitHub-shaped forge the workflow is for. Set by the forgejo
   * generator, which reuses the github one; a caller never needs to.
   */
  forge?: "github" | "forgejo";
  /**
   * An environment per open pull request (#4298, `ci.prEnvironment`): an
   * `env-up` job on each opened, updated or reopened pull request, an
   * `env-down` job when it closes, and an `env-sweep` job on a schedule
   * ({@link prEnvJobs}). Set from `--pr-env` beside `--pr-loop`. Default false.
   */
  prEnvironment?: boolean;
  /**
   * The environment jobs' own command lines (#5709), for a product that
   * plans and applies its environments with a verb of its own, written on
   * `prEnvUp`, `prEnvDown` and `prEnvSweep` (./pr-env-run.ts) with the
   * product's adapter. Each is one shell line in place of the job's `chant
   * components pr-env` line, and reads the same variables ({@link
   * PrEnvJob.command}). `{output}` is the report directory. `up` runs the
   * change's code with no forge token, so it hands its report and record on
   * in that directory, as `pr-env up --no-push` does. Absent: chant's.
   *
   * With `prEnvironmentIdentity: "plan-then-apply"` a product that gives
   * `up` gives `plan` too, `prEnvUp` with `planOnly`, and both take the
   * approval of `$HEAD_SHA` (`approval: "head"`). `check` runs
   * `prEnvCheck` on the plan's report and writes `<PR_ENV_APPROVED_VAR>=true`
   * or `=false` to `PR_ENV_APPROVED_FILE`. chant's `check` reads
   * `pr-env-plan.json` in the report directory.
   */
  prEnvironmentCommands?: PrEnvCommands;
  /**
   * When the environment's jobs take the apply identity
   * (`ci.prEnvironment.identity`). Default `plan-then-apply`: `env-plan` runs
   * the change's code with the plan identity, `env-check` asks whether a
   * person approved that head commit with that plan, and `env-up` starts,
   * with the apply identity, only then. `apply`: `env-up` alone, which takes
   * the apply identity before the approval is read.
   */
  prEnvironmentIdentity?: PrEnvIdentityMode;
  /**
   * `ci.locks: plan` (#4293, #4327): a `lock` job after the plan that runs
   * `chant lock --from-report`, and an `unlock` job when the pull request
   * closes that runs `chant unlock`. Both check out the target branch's
   * commit, so neither runs the change's code. Set from the declaration at
   * base; GitHub and Forgejo only. Absent: neither job.
   */
  locks?: "plan";
  /**
   * `ci.lockGrain: repo` (#4552): one apply at a time in the repository.
   * GitHub's apply jobs share the concurrency group `chant-apply-repo`,
   * GitLab's the resource group of that name, and Forgejo's take the lock
   * tag `refs/tags/chant-apply-lock` in the apply step (./repo-lock.ts). Set
   * from the declaration at base. Absent: per environment and member.
   */
  lockGrain?: "repo";
  /**
   * The cloud identity a pull request environment's jobs take (#4330), from
   * `ci.identity.cloud` (`resolvePrEnvCloudIdentity` in ../ci-identity.ts):
   * the apply identity of a rule that names the pull request environments.
   * env-up, env-down and env-sweep trade their OIDC token for it before the
   * checkout, and env-up's later steps start without the token variables.
   * Absent: they request no OIDC token.
   */
  prEnvIdentity?: CloudTradeSpec;
  /** The plan identity of the same rule, which env-plan trades for. Absent: env-plan requests no OIDC token. */
  prEnvPlanIdentity?: CloudTradeSpec;
  /**
   * The product's words (#4550, `@intentius/chant/ci-product`): the comment
   * a job answers, and with `bin` the command every job runs in place of
   * `chant`, whose bin passes the rest to chant in process with the words.
   * The statuses and the note take the words in the running job, from the
   * bin. Absent: chant's.
   */
  words?: CiProductWordsInput | CiProductWords;
  /** The engine install lines of the project's lexicons (#4550), for {@link prLoopSetup}. */
  engineSetup?: string[];
  /**
   * The control repo (#4568, `@intentius/chant/ci-control`): after the last
   * apply on merge succeeds, a `control-dispatch` job tells the control
   * repo this member applied, and the control repo runs its dependents.
   * The job maps the target's secret into `CHANT_CONTROL_TOKEN` for its one
   * step; on GitLab, where a CI/CD variable reaches every job, the plan job
   * unsets it with the forge tokens. `sentCheck` and `markSent` are the
   * product's shell lines that find and set the commit's control status.
   * Needs `applyOnMerge` or `waveGate`; ignored under `applyBeforeMerge`,
   * which applies no default branch.
   */
  control?: { target: ControlTarget; sentCheck?: string; markSent?: string };
  /**
   * A comment preview (#4620): `/<product> <plan word>` on a pull request
   * plans its head again in a job that holds only a read token, and a job
   * after it posts the note ({@link prCommentPreviewJob}). The words must
   * name a `plan` command. Set from `--preview-comment` beside `--pr-loop`.
   * Default false.
   */
  previewComment?: boolean;
  /**
   * The names of the comment preview's two jobs (#5709), with
   * `previewComment`: `comment-preview` (the default) keeps
   * `comment-preview` and `comment-preview-note`, which a repository's
   * branch protection may already ask for; `replan` names them `replan` and
   * `replan-note`, the names the product plan gives the same jobs
   * (./plan-job-names.ts).
   */
  previewJobNames?: "comment-preview" | "replan";
  /**
   * The action job (#4654): `/<product> <action word> <member> <action>` on
   * an issue or pull request, or a dispatch of the workflow with the two
   * inputs ({@link prActionJob}), runs the product's action verb at the
   * target branch's commit under its gated request. GitHub and Forgejo only.
   * The words must name an `action` command and a `bin`. Set from
   * `--action-job` beside `--pr-loop`. Default off.
   */
  actionJob?: boolean | PrActionJobOptions;
  /**
   * Where the pull request loop's jobs run (#4625), by stage: `plan` for the
   * plan and the comment preview, `apply` for the apply jobs, the record
   * job and a pull request environment's up, down and sweep, and `default`
   * for every other job (the note jobs, the lock jobs, the control
   * dispatch) and for a stage left out. A plywood `runners` key maps
   * `preview` onto `plan` and `up` onto `apply`. Absent: the forge's
   * default runner.
   */
  runners?: PrLoopRunners;
  /**
   * Variables for the jobs that plan or apply (#4625): the plan, the
   * comment preview, the apply and the record. Values as the forge reads
   * them; a name of a forge token or a token request variable is refused.
   */
  variables?: Record<string, string>;
  /**
   * Secrets passed to the same jobs (#4625), as `{ <variable>: <secret> }`:
   * the repository secret named `<secret>` as `<variable>`. GitHub and
   * Forgejo map `secrets.<secret>`; GitLab, where every job has the CI/CD
   * variables, maps `$<secret>` when the names differ. The plan job still
   * drops the forge tokens before the change's code runs, and a passed name
   * of a forge token is refused.
   */
  secrets?: Record<string, string>;
  /**
   * The config and secret sets per environment (#5348,
   * ./environment-sets.ts), resolved for the pipeline's environment. The
   * plan job gets the set's config and its record, and no secret, since it
   * runs the pull request's code. The apply and record jobs get the config,
   * the forge secrets as passed secrets, and the store secrets read after
   * the job's login, with the identity `identity` gives this environment.
   * A set's value replaces a `variables` or `secrets` entry of the same
   * name. An environment the sets do not name is refused. Absent: the jobs
   * get no set.
   */
  environmentSets?: EnvironmentSets;
  /**
   * How many members of a wave the plan job plans at once (#4625): `pr-plan
   * --parallelism <n>`, on the plan and the comment preview. Absent: all of
   * a wave's members at once.
   */
  parallelism?: number;
  /**
   * The plan narrows to the `--target` addresses of the preview comment
   * (#4626): `pr-plan --comment-targets`, which reads the comment from
   * {@link PREVIEW_COMMENT_ENV}. {@link prCommentPreviewJob} sets it on its
   * own plan; a caller never needs to.
   */
  commentTargets?: boolean;
  /**
   * The plan and the comment preview refresh each step's state first
   * (#4627): `pr-plan --refresh`, pulumi/actions' `refresh`. A member whose
   * capability cannot is refused by name. Default false.
   */
  refresh?: boolean;
  /**
   * Stale marking (#4628): the plan note carries the target branch's commit
   * it was posted against, and a `stale-notes` job on each push to the
   * target branch marks every open pull request's note posted against
   * another commit stale, naming the plan comment under `previewComment`,
   * and sets its plan status back to pending ({@link prStaleJob}). Set
   * from `--stale-notes` beside `--pr-loop`. Default false.
   */
  staleNotes?: boolean;
  /**
   * GitLab's comment commands (#4785): GitLab starts no pipeline on a note,
   * so a job of the target branch's pipeline, started by a schedule with
   * `CHANT_NOTE_COMMANDS=1`, polls the merge requests' notes and starts the
   * jobs the commands ask for ({@link prNoteCommandsJob}). Refused on GitHub
   * and Forgejo, which start a workflow on a comment. Set from
   * `--note-commands` beside `--pr-loop`. Default off.
   */
  noteCommands?: boolean;
  /**
   * The responses to pipeline events (#4629, ../ci-respond.ts), from
   * `chant build --pr-loop --respond <list>`: the apply job and the
   * plan-note job carry the list as `CHANT_RESPOND`. Absent, or every event
   * at its default: neither job sets it.
   */
  respond?: CiResponses;
  /**
   * The model run of `wave-refused: summary` (#5335): with that response an
   * apply on merge carries these settings as `CHANT_WAVE_SUMMARY_*` and the
   * model's key (on GitHub and Forgejo from the secret of its name). An
   * apply before merge runs the change's code and carries neither: the
   * `apply-model` and `apply-summary` jobs do the summary's work
   * (`./refused-wave-jobs.ts`). Read only with
   * `respond["wave-refused"]: "summary"`.
   */
  waveSummary?: WaveSummarySpec;
  /**
   * GitLab: the CI/CD variables that hold AI provider keys, such as a
   * product's review and agent keys (`../ci-model-keys.ts`). Each job that
   * runs the merge request's code unsets them first, with the summary's key
   * and a product's `agent` key. The apply before merge is one of those
   * jobs, so a refused wave's summary has jobs of its own. GitHub and Forgejo hand a
   * secret to the step that names it, and their files are unchanged.
   */
  modelKeys?: readonly string[];
  /**
   * The facts the apply job records for an agent (#5357): with this set a
   * failed apply carries `CHANT_AGENT_FACTS` and the relay key (on GitHub
   * and Forgejo from the secret of its name), as a wave job does with the
   * same option. Absent: the job carries neither.
   */
  agentFacts?: AgentFactsOption;
  /**
   * The decide service the description check asks (#4629), from
   * `--decide-backend` and `--decide-model`: the plan-note job passes both
   * to `pr-post`. Needed with `respond.description: "check"`.
   */
  decide?: { backend: string; model: string };
  /**
   * The pipeline's runner identity (#4935, as #4870's `PipelineEvidence`):
   * the plan-note job signs the plan job's `plan` and `policy` checks from
   * its report before it posts, with the runner key from the named secret or
   * (#4869) keyless from the job's OIDC identity. On GitLab a
   * `<plan job>-evidence` job after the plan job signs from its artifact.
   * With `checkJob`, the `check-evidence` job signs each passed hook. Set
   * from `--evidence-runner-key-secret`, or `--evidence-identity oidc` with
   * an optional `--evidence-audience`. Absent: nothing is signed, and every
   * job is as before. #4964: a workspace member's pipeline plans that member
   * alone, so it signs `plan:<member>` and `policy:<member>`
   * (`memberEvidenceCheck`), which the `refs` rule names for each member.
   */
  evidence?: PipelineEvidence;
  /**
   * The check job (#4935, ./pr-checks.ts): `chant ci check --base <base>` on
   * the pull request's commit, with no forge token, runner key or OIDC token
   * while the hooks run. Set from `--check-job`. #4964: an object gives the
   * job service containers, variables, lines before the check and its own
   * report directory (`PrCheckJobOptions`). In a workspace member's pipeline
   * it runs in the member's directory: the top level's hooks and the
   * member's, each signed by its own name, the same for every member that
   * runs it.
   */
  checkJob?: boolean | PrCheckJobOptions;
  /**
   * The ref gate's status job (#4935, ./pr-checks.ts): `chant workspace
   * ref-gate status` for the pull request's commit, after the note and the
   * check evidence, so `chant/ref-gate` can be a required status. Set from
   * `--ref-gate-status`. #4964: in a member's pipeline it decides the whole
   * update against the one rule, as the root's does, and sets the one
   * status (`prRefGateJob`).
   */
  refGateStatus?: boolean;
}

/** The check job's own settings from `checkJob` (#4964): undefined when there is no check job, `{}` for `true`. */
export function checkJobOptions(checkJob: boolean | PrCheckJobOptions | undefined): PrCheckJobOptions | undefined {
  return checkJob === true ? {} : checkJob ? checkJob : undefined;
}

/** The `CHANT_RESPOND` value of `respond` (#4629), or undefined when every event is at its default. Throws on a description check with no decide service. */
export function prLoopRespondEnv(options: Pick<PrLoopPipelineOptions, "respond" | "decide">): Record<string, string> {
  if (options.respond?.description === "check" && !options.decide) throw new Error("respond.description: check asks a decide service, so the pipeline needs decide: { backend, model }");
  const list = options.respond ? respondList(options.respond) : "";
  return list ? { [CI_RESPOND_ENV]: list } : {};
}

/**
 * The first chant whose pull request loop takes `waveSummary` and `agentFacts` from `chant build --pr-loop` (#5399): `--wave-summary`, `--agent-facts` and `--agent-facts-key-env` put the refused-wave summary's settings and the failed-apply facts' relay key on the apply job, as a wave job carries them.
 */
export const PR_LOOP_AGENT_SETTINGS_FLOOR = NEXT_RELEASE;

/** The variable the comment preview's plan reads the comment from (#4626); never a shell argument. */
export const PREVIEW_COMMENT_ENV = "CHANT_PREVIEW_COMMENT";

/** Where the pull request loop's jobs run, by stage (#4625). */
export interface PrLoopRunners {
  plan?: CiRunner;
  apply?: CiRunner;
  default?: CiRunner;
}

/** A pull request loop job's stage for its runner (#4625). */
export type PrLoopRunnerStage = keyof PrLoopRunners;

/** The runner of `stage` (#4625): the stage's own, else `default`, else undefined for the forge's default. */
export function prLoopRunner(options: Pick<PrLoopPipelineOptions, "runners">, stage: PrLoopRunnerStage): CiRunner | undefined {
  return options.runners?.[stage] ?? options.runners?.default;
}

/**
 * The runner stage of a pull request loop job by its name (#4625), with a
 * workspace member's `<member>-` prefix taken off first: the plan and the
 * comment preview plan; the apply jobs, the record job and a pull request
 * environment's up, down and sweep apply; every other job runs on the
 * default.
 */
export function prLoopJobStage(name: string, member?: string): PrLoopRunnerStage {
  const bare = member && name.startsWith(`${member}-`) ? name.slice(member.length + 1) : name;
  // #4935: the check job runs the change's code, as the plan does.
  if (bare === PLAN_JOB_NAMES.plan || bare === PR_COMMENT_PREVIEW_JOB || bare === PLAN_JOB_NAMES.replan || bare === "check" || bare === PR_ENV_PLAN_JOB || bare === PR_APPLY_PHASE_JOBS.plan) return "plan";
  if (bare === "apply" || bare === "record" || bare === PR_ACTION_JOB || /^apply-wave-\d+$/.test(bare) || bare === "env-up" || bare === "env-down" || bare === "env-sweep") return "apply";
  return "default";
}

/**
 * The variables and passed secrets of the jobs that plan or apply (#4625),
 * as the forge spells them. Throws on a name the loop sets itself or a
 * forge token, which the plan must be able to drop.
 */
export function prLoopPassedEnv(forge: ForgeKind, options: Pick<PrLoopPipelineOptions, "variables" | "secrets">): Record<string, string> {
  const reserved = new Set<string>([...FORGE_TOKEN_VARS, ...OIDC_REQUEST_VARS, "BASE_SHA", "PR_NUMBER", "HEAD_SHA", "GREEN_SHA", "CHANT_RUN_EVENTS_DIR", "CHANT_RUNNER_KEY", PR_APPLY_HEAD_VAR, PR_APPLY_APPROVED_VAR]);
  const out: Record<string, string> = {};
  const name = /^[A-Za-z_][A-Za-z0-9_]*$/;
  for (const [key, value] of Object.entries(options.variables ?? {})) {
    if (!name.test(key)) throw new Error(`the pull request jobs' variable ${JSON.stringify(key)} is not a variable name`);
    if (reserved.has(key)) throw new Error(`the pull request jobs' variable ${key} is one the jobs set or drop themselves; give it another name`);
    out[key] = value;
  }
  for (const [key, secret] of Object.entries(options.secrets ?? {})) {
    if (!name.test(key) || !name.test(secret)) throw new Error(`the passed secret ${JSON.stringify(key)}: ${JSON.stringify(secret)} must map a variable name to a secret name`);
    if (reserved.has(key)) throw new Error(`the passed secret ${key} is a name the jobs set or drop themselves, and the plan job drops the forge tokens before the change's code runs; pass it under another name`);
    if (key in out) throw new Error(`${key} is both a variable and a passed secret of the pull request jobs; give one`);
    if (forge === "gitlab") {
      if (key !== secret) out[key] = `$${secret}`;
    } else if (forge === "azure-devops") out[key] = azureMacro(secret);
    else out[key] = githubSecret(secret);
  }
  return out;
}

/** The lock job's step names and commands (#4327), shared by the GitHub-shaped generators. */
export const PR_LOCK_JOB = "lock";
export const PR_UNLOCK_JOB = "unlock";

/**
 * `chant lock --from-report` for the plan's report in {@link PR_LOOP_REPORT_DIR}; reads `PR_NUMBER` and `HEAD_SHA`.
 * With a product's `bin` (its words), the line runs through it, as the comment lock jobs do
 * (INTENTIUS/plywood#22): a product's job image need not carry `chant` on PATH.
 */
export function prLockCommand(forge: ForgeKind, bin?: string, dir: string = PR_LOOP_REPORT_DIR): string {
  // #5003: a product plan's report directory.
  return withProductBin(["chant", "lock", "--from-report", `${dir}/pr-plan.json`,"--pr", '"$PR_NUMBER"', "--head", '"$HEAD_SHA"', "--stage", "plan", "--forge", forge].join(" "), bin);
}

/** `chant unlock` for the pull request that closed; reads `PR_NUMBER`. */
export const PR_UNLOCK_COMMAND = 'chant unlock --pr "$PR_NUMBER"';

/** {@link PR_UNLOCK_COMMAND} through a product's `bin`, as {@link prLockCommand} takes it. */
export function prUnlockCommand(bin?: string): string {
  return withProductBin(PR_UNLOCK_COMMAND, bin);
}

/** The job answering `/<product> lock` (#4588). */
export const PR_COMMENT_LOCK_JOB = "comment-lock";
/** The job answering `/<product> unlock` (#4588). */
export const PR_COMMENT_UNLOCK_JOB = "comment-unlock";

/** The GitLab variables a pipeline of the target branch is started with to lock or unlock a merge request (#4588), as `CHANT_APPLY_PR` applies one. */
export const GITLAB_LOCK_PR_VAR = "CHANT_LOCK_PR";
export const GITLAB_UNLOCK_PR_VAR = "CHANT_UNLOCK_PR";

/** A comment lock or unlock job (#4588): the comment it answers, its command, and the values the command reads. */
export interface PrCommentLockJob {
  jobName: typeof PR_COMMENT_LOCK_JOB | typeof PR_COMMENT_UNLOCK_JOB;
  /** Which comment command it answers. */
  command: "lock" | "unlock";
  /** The comment, `/<product> <word>`. */
  comment: string;
  /** The command line. Reads `$PR_NUMBER`. */
  line: string;
  /** The values it reads, as the forge spells them. On GitLab `PR_NUMBER` comes from {@link GITLAB_LOCK_PR_VAR} or {@link GITLAB_UNLOCK_PR_VAR}. */
  env: Record<string, string>;
  /** On GitLab, the variable a pipeline of the target branch is started with. */
  gitlabVar?: string;
}

/**
 * The comment lock and unlock jobs (#4588), under `ci.locks: plan` when the
 * words name the `lock` and `unlock` commands. `/<product> lock` runs `chant
 * lock --keep`, which keeps the locks the pull request's plan took until it
 * closes; `/<product> unlock` runs `chant unlock`, which releases them. Both
 * run at the target branch's commit, so no code of the change runs, and
 * GitHub asks for a commenter who can write as it does for the apply
 * comment. GitLab starts no pipeline on a note, so there each job runs in a
 * pipeline of the target branch started with {@link GITLAB_LOCK_PR_VAR} or
 * {@link GITLAB_UNLOCK_PR_VAR} set to the merge request's iid.
 */
export function prCommentLockJobs(forge: ForgeKind, options: Pick<PrLoopPipelineOptions, "locks" | "words"> = {}): PrCommentLockJob[] {
  if (options.locks !== "plan") return [];
  if (forge === "azure-devops") throw new Error("ci.locks: plan has no Azure Pipelines jobs; the pull request loop there takes no locks");
  const words = resolveProductWords(options.words);
  const github = forge !== "gitlab";
  const out: PrCommentLockJob[] = [];
  for (const command of ["lock", "unlock"] as const) {
    const comment = commentLine(words, command);
    if (!comment) continue;
    const gitlabVar = command === "lock" ? GITLAB_LOCK_PR_VAR : GITLAB_UNLOCK_PR_VAR;
    const line = command === "lock" ? ["chant", "lock", "--keep", "--pr", '"$PR_NUMBER"', "--forge", forge].join(" ") : PR_UNLOCK_COMMAND;
    out.push({
      jobName: command === "lock" ? PR_COMMENT_LOCK_JOB : PR_COMMENT_UNLOCK_JOB,
      command,
      comment,
      line: withProductBin(line, words.bin),
      env: github ? { PR_NUMBER: "${{ github.event.issue.number }}", GITHUB_TOKEN: GITHUB_JOB_TOKEN } : { PR_NUMBER: `$${gitlabVar}` },
      ...(github ? {} : { gitlabVar }),
    });
  }
  return out;
}

/** The job answering the action comment and the action dispatch (#4654). */
export const PR_ACTION_JOB = "action";
/** The merge request whose note asked for an action (#5709), beside {@link PRODUCT_ACTION_ENV}'s member and action. */
export const GITLAB_ACTION_PR_VAR = "CHANT_ACTION_PR";
/** The id of the note that asked for an action (#5709): the action job reads the note from GitLab again, and its author is the requester. */
export const GITLAB_ACTION_NOTE_VAR = "CHANT_ACTION_NOTE";

/** The action job's settings (#4654). */
export interface PrActionJobOptions {
  /** The dispatch inputs' names. Default the words' member noun (`stack`, `root`) and `action`. */
  inputs?: { member?: string; action?: string };
}

/** The action job (#4654): what starts it, what it runs, and the values it reads. */
export interface PrActionJob {
  jobName: typeof PR_ACTION_JOB;
  /** The comment it answers, `/<product> <action word>`, followed by a member and an action. */
  comment: string;
  /** The dispatch inputs, by role: the member's input name and the action's. */
  inputs: { member: string; action: string };
  /**
   * The command line: the product's action verb with
   * {@link PRODUCT_ACTION_EVENT_FLAG}, which reads the comment or the inputs
   * from {@link PRODUCT_ACTION_ENV}. A run that waits for an approval exits
   * with chant's `waiting` code; {@link script} turns that into a green job.
   */
  command: string;
  /** The step's script: the command, with chant's `waiting` exit taken as success, since a pending approval is the expected first answer. */
  script: string;
  /** The values it reads, as the forge spells them. */
  env: Record<string, string>;
}

const INPUT_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;

/**
 * The action job (#4654), with `actionJob`: one job that answers the
 * product's action comment and a dispatch of the workflow with a member and
 * an action. It runs at the target branch's commit (an `issue_comment` run's
 * checkout) or the dispatched ref, never a pull request's head, and runs the
 * product's own action verb, which asks for the gated request and runs the
 * action once an approval counts. The comment and the inputs reach the verb
 * as variables ({@link PRODUCT_ACTION_ENV}), never as shell text.
 *
 * GitLab starts no pipeline on a note (#5709), so there the job runs in a
 * pipeline of the target branch started with the member and the action in
 * {@link PRODUCT_ACTION_ENV}'s variables: by the note poll (`noteCommands`),
 * which read them from the note and checked its author's role, or by a
 * person from the pipeline form. Those variables are the inputs, so
 * `inputs` names nothing there. The poll's token starts the pipeline, so
 * `GITLAB_USER_LOGIN` names the token's owner. The job's first line asks
 * GitLab who wrote the note ({@link GITLAB_ACTION_NOTE_VAR}, `chant
 * components pr-notes --requester`) and puts that login in its place, so
 * the note's author is the requester, whose own approval never counts. The
 * job stops when GitLab does not name the author.
 *
 * Undefined without `actionJob`. Throws on Azure DevOps; for words that name
 * no `action` command or no `bin`, since
 * chant has no action verb of its own; and for input names that are not
 * plain names or are the same.
 */
export function prActionJob(forge: ForgeKind, options: Pick<PrLoopPipelineOptions, "actionJob" | "words"> = {}): PrActionJob | undefined {
  if (!options.actionJob) return undefined;
  if (forge === "azure-devops") throw new Error("the action job runs on GitHub, Forgejo and GitLab; on Azure DevOps, run the product's action verb from a pipeline of its own");
  const words = resolveProductWords(options.words);
  const typed = commandWord(words, "action");
  if (typed === undefined) throw new Error(`--action-job answers /${words.product} <action command>, and the words name no action command; name one in the words' commands, or drop --action-job`);
  if (!words.bin) throw new Error("--action-job runs the product's action verb, and the words name no bin; chant has no action verb of its own");
  const given = options.actionJob === true ? {} : options.actionJob.inputs ?? {};
  const inputs = { member: given.member ?? words.noun[0], action: given.action ?? "action" };
  for (const [role, name] of Object.entries(inputs)) {
    if (!INPUT_NAME.test(name)) throw new Error(`the action job's ${role} input is a plain name, not ${JSON.stringify(name)}`);
  }
  if (inputs.member === inputs.action) throw new Error(`the action job's two inputs need two names, and both are ${inputs.action}`);
  const command = withProductBin(["chant", typed, PRODUCT_ACTION_EVENT_FLAG].join(" "), words.bin);
  if (forge === "gitlab") {
    return {
      jobName: PR_ACTION_JOB,
      comment: `/${words.product} ${typed}`,
      inputs: { member: PRODUCT_ACTION_ENV.member, action: PRODUCT_ACTION_ENV.action },
      command,
      // The runner's shell stops at a failed line, so the exit is taken in one.
      script: [
        `CHANT_ACTION_BY="$(${withProductBin("chant components pr-notes --forge gitlab --requester", words.bin)})" || exit 1`,
        `export GITLAB_USER_LOGIN="$CHANT_ACTION_BY"; unset GITHUB_ACTOR GITHUB_TRIGGERING_ACTOR`,
        `if [ -n "\${${GITLAB_ACTION_PR_VAR}:-}" ]; then export PR_NUMBER="$${GITLAB_ACTION_PR_VAR}"; fi`,
        `code=0; ${command} || code="$?"; if [ "$code" -eq ${CHANT_EXIT.waiting} ]; then echo "The action waits for an approval."; exit 0; fi; exit "$code"`,
      ].join("\n"),
      env: {},
    };
  }
  return {
    jobName: PR_ACTION_JOB,
    comment: `/${words.product} ${typed}`,
    inputs,
    command,
    script: ["set +e", command, 'code="$?"', `if [ "$code" -eq ${CHANT_EXIT.waiting} ]; then echo "The action waits for an approval."; exit 0; fi`, 'exit "$code"'].join("\n"),
    env: {
      [PRODUCT_ACTION_ENV.comment]: "${{ github.event.comment.body }}",
      [PRODUCT_ACTION_ENV.member]: `\${{ github.event.inputs.${inputs.member} }}`,
      [PRODUCT_ACTION_ENV.action]: `\${{ github.event.inputs.${inputs.action} }}`,
      PR_NUMBER: "${{ github.event.issue.number }}",
      GITHUB_TOKEN: GITHUB_JOB_TOKEN,
    },
  };
}

/** The job answering `/<product> <plan word>` (#4620). */
export const PR_COMMENT_PREVIEW_JOB = PREVIEW_JOB_NAMES.replan;
/** The job that posts the comment preview's note and status (#4620). */
export const PR_COMMENT_PREVIEW_NOTE_JOB = PREVIEW_JOB_NAMES.replanNote;
/** The job that polls GitLab's merge request notes for comment commands (#4785). */
export const PR_NOTE_COMMANDS_JOB = "note-commands";
/** The variable a schedule (or a person) starts a pipeline of the target branch with to run the note-commands job (#4785). */
export const GITLAB_NOTE_COMMANDS_VAR = "CHANT_NOTE_COMMANDS";

/**
 * The note-commands job's command (#4785): `chant components pr-notes
 * --forge gitlab`, with a flag for each job the pipeline has that a command
 * starts. Azure Pipelines (#5350) starts no run on a pull request comment
 * either, so it polls with `--forge azure-devops`. Undefined without
 * `noteCommands`; refused on GitHub and Forgejo, which start a workflow on
 * a comment. `agentJob` is the product pipeline's `agent` on GitLab: the poll
 * starts its jobs with the note's id, whose author is the requester.
 * `commitJobs` is its `commits`, each word with the pattern of its argument.
 */
export function prNoteCommandsJob(forge: ForgeKind, options: Pick<PrLoopPipelineOptions, "noteCommands" | "previewComment" | "applyBeforeMerge" | "applyOnMerge" | "waveGate" | "locks" | "actionJob" | "branch" | "words"> & { agentJob?: boolean; commitJobs?: ReadonlyArray<{ word: string; pattern?: string }> } = {}): { command: string } | undefined {
  if (!options.noteCommands) return undefined;
  if (forge !== "gitlab" && forge !== "azure-devops") throw new Error(`--note-commands polls the merge request notes of GitLab and the pull request threads of Azure DevOps, and ${forge} starts a workflow on a comment; drop --note-commands`);
  const words = resolveProductWords(options.words);
  const command = [
    "chant", "components", "pr-notes", "--forge", forge,
    ...(options.branch ? ["--branch", JSON.stringify(options.branch)] : []),
    ...(options.previewComment ? ["--preview-comment"] : []),
    ...(options.applyBeforeMerge ? ["--apply-before-merge"] : []),
    ...(options.applyOnMerge || options.waveGate ? ["--apply-on-merge"] : []),
    ...(options.locks === "plan" ? ["--locks"] : []),
    ...(options.actionJob ? ["--action-job"] : []),
    ...(options.agentJob ? ["--agent-job"] : []),
    ...(options.commitJobs ?? []).flatMap((c) => ["--commit-job", c.pattern === undefined ? c.word : `'${`${c.word}=${c.pattern}`.replace(/'/g, `'\\''`)}'`]),
  ].join(" ");
  return { command: withProductBin(command, words.bin) };
}

/** The GitLab variable a pipeline of the target branch is started with to preview a merge request again (#4620). */
export const GITLAB_PREVIEW_PR_VAR = "CHANT_PREVIEW_PR";
/** The variable the GitHub-shaped preview job's checkout script reads the pull request's head ref from (#4620). */
export const PREVIEW_REF_ENV = "CHANT_PREVIEW_REF";
/** The preview job's output that carries the commit it checked out, set before any of the change's code runs (#4620). */
export const PREVIEW_HEAD_OUTPUT = "head";

/** The comment preview's two jobs (#4620): the plan at the pull request's head, and the post after it. */
export interface PrCommentPreviewJob {
  /** {@link PR_COMMENT_PREVIEW_JOB}, or `replan` with `previewJobNames: "replan"`. */
  jobName: string;
  /** {@link PR_COMMENT_PREVIEW_NOTE_JOB}, or `replan-note`. */
  noteJobName: string;
  /** The comment it answers, `/<product> <plan word>`. */
  comment: string;
  /**
   * The plan job's command, as the pull request's plan job runs it, with
   * `PR_NUMBER` from the comment (or {@link GITLAB_PREVIEW_PR_VAR}) and
   * `BASE_SHA` left to {@link base}.
   */
  plan: PrLoopJob;
  /** The shell line that sets `BASE_SHA` to the target branch's commit, run after the checkout. */
  base: string;
  /**
   * GitHub and Forgejo: the ref the checkout script fetches through
   * {@link PREVIEW_REF_ENV}. GitLab: the line that checks out the merge
   * request's head, in the job's own clone.
   */
  head: { ref: string } | { line: string };
  /** The post job's command, the values it reads, and on GitLab the line that finds the head it posts for. */
  post: { command: string; env: Record<string, string>; setup?: string[] };
  /** On GitLab, the variable a pipeline of the target branch is started with. */
  gitlabVar?: string;
}

/**
 * The comment preview (#4620), with `previewComment`: `/<product> <plan
 * word>` on an open pull request runs the plan job's `pr-plan` again at the
 * pull request's head, in a job that holds only a read token and drops it
 * before the change's code runs, as the plan job does (#4295). The job after
 * it checks out the target branch's commit, takes the report back and posts
 * the note and the plan status with `pr-post`, as `plan-note` does.
 *
 * On GitHub the commenter must be able to write, as for the lock and unlock
 * comments (#4588); Forgejo's payload says nothing of the commenter. GitLab
 * starts no pipeline on a note, so there both jobs run in a pipeline of the
 * target branch started with {@link GITLAB_PREVIEW_PR_VAR} set to the merge
 * request's iid. The plan job unsets the forge tokens before it checks out
 * the merge request's head, and the post job finds that head again with `git
 * ls-remote`; a report for another head is refused by `pr-post`.
 *
 * Undefined without `previewComment`. Throws when the words name no `plan`
 * command, since no comment would start the job.
 */
export function prCommentPreviewJob(forge: ForgeKind, env: string, options: PrLoopPipelineOptions = {}, member?: string): PrCommentPreviewJob | undefined {
  if (!options.previewComment) return undefined;
  if (forge === "azure-devops") throw new Error("--preview-comment has no Azure Pipelines job; a plan comment there runs the pull request's build validation again");
  const words = resolveProductWords(options.words);
  const comment = commentLine(words, "plan");
  if (!comment) throw new Error(`--preview-comment answers /${words.product} <plan command>, and the words name no plan command; name one in the words' commands, or drop --preview-comment`);
  // The plan job's own command: the apply side's options never reach it, so they are left out here.
  const { applyBeforeMerge: _early, applyRuntime: _runtime, applyRequires: _requires, applyMerge: _merge, applyOnMerge: _onMerge, respond: _respond, decide: _decide, ...planSide } = options;
  // #4626: the comment's --target addresses narrow the preview, read from the comment in a variable.
  const [plan] = prLoopJobs(forge, env, { ...planSide, commentTargets: true }, member);
  const github = forge !== "gitlab";
  const prNumber = github ? "${{ github.event.issue.number }}" : `$${GITLAB_PREVIEW_PR_VAR}`;
  // GitLab: whoever starts the target-branch pipeline passes the comment as CHANT_PREVIEW_COMMENT, a pipeline variable every job has.
  const fromComment = (jobEnv: Record<string, string>): Record<string, string> => {
    const { BASE_SHA: _base, ...rest } = jobEnv;
    return github ? { ...rest, PR_NUMBER: prNumber, [PREVIEW_COMMENT_ENV]: "${{ github.event.comment.body }}" } : { ...rest, PR_NUMBER: prNumber, BASE_SHA: "$CI_COMMIT_SHA" };
  };
  const branch = options.branch ?? "main";
  const base = github
    ? `BASE_SHA="$(git rev-parse --verify "refs/remotes/origin/${branch.replace(/"/g, "")}^{commit}")" && export BASE_SHA`
    : 'BASE_SHA="$CI_COMMIT_SHA" && export BASE_SHA';
  const postCommand = withProductBin(
    [
      "chant", "components", "pr-post", "--pr", '"$PR_NUMBER"', "--head", '"$HEAD_SHA"',
      "--env", env, "--output", PR_LOOP_REPORT_DIR, "--forge", forge,
      ...(member ? ["--member", member] : []),
      ...(github ? ["--result", '"$PLAN_RESULT"'] : []),
      // #4628: the target branch's commit the preview measured from, for the note's tip line.
      ...(options.staleNotes ? ["--tip", '"$TIP_SHA"'] : []),
    ].join(" "),
    words.bin,
  );
  const names = options.previewJobNames === "replan" ? PLAN_JOB_NAMES : PREVIEW_JOB_NAMES;
  const tipEnv: Record<string, string> = options.staleNotes ? { TIP_SHA: github ? "${{ github.sha }}" : "$CI_COMMIT_SHA" } : {};
  return {
    jobName: names.replan,
    noteJobName: names.replanNote,
    comment,
    plan: { ...plan!, env: fromComment(plan!.env), run: { ...plan!.run, env: fromComment(plan!.run.env) } },
    base,
    head: github ? { ref: `refs/pull/${prNumber}/head` } : { line: pullRequestCheckout("gitlab") },
    post: github
      ? {
          command: postCommand,
          env: {
            PR_NUMBER: prNumber,
            HEAD_SHA: `\${{ needs.${names.replan}.outputs.${PREVIEW_HEAD_OUTPUT} }}`,
            PLAN_RESULT: `\${{ needs.${names.replan}.result }}`,
            ...tipEnv,
            GITHUB_TOKEN: GITHUB_JOB_TOKEN,
          },
        }
      : {
          command: postCommand,
          env: { PR_NUMBER: prNumber, ...tipEnv },
          setup: ['HEAD_SHA="$(git ls-remote origin "refs/merge-requests/$PR_NUMBER/head" | cut -f1)" && export HEAD_SHA'],
        },
    ...(github ? {} : { gitlabVar: GITLAB_PREVIEW_PR_VAR }),
  };
}

/** One job's command and the forge values it reads, as environment variables for its step. */
export interface PrLoopJob {
  /** `plan`, `apply` or `record` (#4168). */
  jobName: "plan" | "apply" | "record";
  /** The command line. Reads `$BASE_SHA` and, for the plan, `$PR_NUMBER`. */
  command: string;
  /**
   * Values the command reads, by variable name, as the forge spells them:
   * `${{ ... }}` expressions on GitHub and Forgejo, GitLab's predefined
   * variables on GitLab.
   */
  env: Record<string, string>;
  /** Shell lines to run before the command, to settle values the forge may leave unusable. */
  setup?: string[];
  /**
   * Shell lines a generated job runs first, before `setup`, to check out the
   * commit it works on (#4168 step 9): the apply checks out the newest green
   * commit. `chant ci run` and `ci serve` already run the job at that commit,
   * so they skip these.
   */
  checkout?: string[];
  /** With `build` (#4088): the build line and the lint line, run in this order before the command. */
  build?: string[];
  /** With `waveGate` (#4003): the wave a generated apply job runs, 1-based. */
  wave?: number;
  /**
   * The branch an apply job takes its green commit from (#4168 step 9). A
   * wave after the first checks out the commit wave 1 took, which the job
   * receives as `GREEN_SHA` (#4221).
   */
  greenBranch?: string;
  /**
   * What the generated job runs in place of `command` (#4156): `chant ci run
   * <job> --in-place` with the same environment, gate, forge, events and
   * report URL, which runs `command` and records the run. `env` is the
   * job's `env` and, on GitHub and Forgejo with `evidence.runnerKeySecret`,
   * `CHANT_RUNNER_KEY` from the secret it names, except for the plan, which
   * runs the pull request's code (#4328). GitLab hands its CI/CD variables
   * to a job itself, so there the key is a protected variable, which a merge
   * request pipeline never gets, and the record job unsets it.
   */
  run: { command: string; env: Record<string, string> };
  /** Where the job runs (#4625), from the loop's `runners`: the plan's or the apply's, else `default`. Absent: the forge's default. */
  runner?: CiRunner;
  /**
   * An apply before merge as a pipeline runs it, a job for each phase in
   * order. `command` and `run` are the whole of it in one process, for a
   * person or `chant ci serve`; no generator writes them.
   */
  phases?: PrApplyPhaseJob[];
}

/** One job of an apply before merge ({@link PR_APPLY_PHASES}). */
export interface PrApplyPhaseJob {
  phase: PrApplyPhase;
  jobName: string;
  command: string;
  /** The record: the command `chant ci run apply --phase record` runs and records the run of. */
  inner?: string;
  /** Values the command reads, as the forge spells them. `HEAD_SHA` is the commit the check job named. */
  env: Record<string, string>;
  /** The job checks out the pull request's head, so it holds no forge token that writes, no kept checkout token and no model key. */
  runsChange: boolean;
  /** The job's cloud identity: the plan's, the apply's, or the one that starts a machine. */
  identity?: { spec: CloudTradeSpec; which: "plan" | "apply" };
  /** Shell lines before the command, such as the environment's secret fetch. */
  setup?: string[];
}

/** The lines `build` (#4088) runs before a job's command: the build, then the lint. Empty without the option. */
export function prLoopBuildLines(env: string, options: PrLoopPipelineOptions = {}): string[] {
  if (!options.build && !options.buildCommand) return [];
  return [options.buildCommand ?? `chant build --env ${env}`, "chant lint"];
}

/**
 * The jobs for `forge`: plan, apply and record, in that order. A generator
 * writes the plan and, on merge, {@link prLoopMergeJob}'s choice of the
 * other two. `member` is the workspace member the pipeline is generated for;
 * the commands then run in its directory, so `--output` is relative to it.
 */
export function prLoopJobs(forge: ForgeKind, env: string, options: PrLoopPipelineOptions = {}, member?: string): PrLoopJob[] {
  const ado = forge === "azure-devops";
  if (ado) assertAzurePrLoop(options);
  const gate = options.gate ?? PR_APPLY_GATE;
  const early = options.applyBeforeMerge === true;
  if (early && options.applyOnMerge) throw new Error("--apply-before-merge applies an open pull request and a merge records, so it takes no --apply-on-merge; pass one of them");
  if (early && options.waveGate) throw new Error("--apply-before-merge applies the pull request's plan in one job, so it takes no --wave-gate");
  if (early && (options.build || options.buildCommand)) throw new Error("--apply-before-merge runs no build before its requires checks, so it takes no --pr-build or --pr-build-command yet");
  if (options.applyRequires && !early) throw new Error("--requires names the checks of an apply before merge, so it needs --apply-before-merge");
  const asked = options.applyRequires ? parseRequiresList(options.applyRequires) : undefined;
  if (asked && "error" in asked) throw new Error(asked.error);
  const requires = early && asked ? ["--requires", asked.checks.join(",")] : [];
  if (options.applyMerge && !early) throw new Error("--merge auto merges a pull request after its update before merge, so it needs --apply-before-merge");
  if (options.applyMerge && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(options.applyMerge.tokenEnv)) throw new Error(`the merge token variable ${JSON.stringify(options.applyMerge.tokenEnv)} is not a variable name`);
  const runtime = options.applyRuntime;
  if (runtime !== undefined) {
    if (!early) throw new Error("applyRuntime is where an apply before merge runs, so it needs applyBeforeMerge; a wave names its own runtime");
    assertApplyRuntime("the apply before merge", "applyRuntime", runtime);
  }
  // #4636: the merge after the update, with its own token.
  const merge = early && options.applyMerge ? ["--merge", "auto", "--merge-token-env", options.applyMerge.tokenEnv, ...(options.applyMerge.method ? ["--merge-method", options.applyMerge.method] : [])] : [];
  const common = [
    "--env", env, "--gate", gate, "--output", PR_LOOP_REPORT_DIR, "--forge", forge,
    ...(member ? ["--member", member] : []),
    ...(options.events ? ["--events-json"] : []),
    ...(options.reportUrl ? ["--report-url", JSON.stringify(options.reportUrl)] : []),
  ];
  const github = forge === "github" || forge === "forgejo";
  const buildLines = prLoopBuildLines(env, options);
  const build = buildLines.length > 0 ? { build: buildLines } : {};
  // #5348: the environment's config and secret set; the plan job gets its config and record alone.
  const set = options.environmentSets && !ado ? resolveEnvironmentSet(options.environmentSets, env) : undefined;
  const setForge = forge as Exclude<ForgeKind, "azure-devops">;
  const setInputs = set ? environmentSetJobInputs(set, setForge) : undefined;
  // A name the set gives, a secret included, replaces the pipeline's entry in every job, the plan's too.
  const mine = new Set(set ? [...set.config, ...set.secrets].map((v) => v.name) : []);
  const passed = (inputs: { variables: Record<string, string>; secrets: Record<string, string> } | undefined): Record<string, string> => {
    if (!inputs) return prLoopPassedEnv(forge, options);
    const keep = (map: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(Object.entries(map ?? {}).filter(([k]) => !mine.has(k)));
    return prLoopPassedEnv(forge, { variables: { ...keep(options.variables), ...inputs.variables }, secrets: { ...keep(options.secrets), ...inputs.secrets } });
  };
  const setFetch = setInputs && setInputs.setup.length > 0 ? setInputs.setup : [];
  const withFetch = (setup: string[] | undefined): { setup?: string[] } => (setup || setFetch.length > 0 ? { setup: [...(setup ?? []), ...setFetch] } : {});
  // #4625: the caller's variables and passed secrets, in every job that plans or applies.
  const jobEnv: Record<string, string> = {
    ...passed(setInputs),
    ...(github ? { GITHUB_TOKEN: GITHUB_JOB_TOKEN } : {}),
    ...(options.events ? { CHANT_RUN_EVENTS_DIR: PR_LOOP_EVENTS_DIR } : {}),
  };
  const planRunner = prLoopRunner(options, "plan");
  if (options.parallelism !== undefined) {
    const problem = parallelismProblem("parallelism", options.parallelism);
    if (problem) throw new Error(`the pull request plan's ${problem}`);
  }
  const parallelism = options.parallelism !== undefined ? ["--parallelism", String(options.parallelism)] : [];
  const applyRunner = prLoopRunner(options, "apply");
  // #4156: the flags `chant ci run` rebuilds `command` from. It finds the member from the directory it runs in.
  const ciRun = (job: PrLoopJob["jobName"]): string[] => [
    "chant", "ci", "run", job, "--in-place", ...(job === "plan" ? ["--no-push"] : []),
    ...(job === "apply" && !early ? [] : ["--base", '"$BASE_SHA"']), ...(job === "plan" || (job === "apply" && early) ? ["--pr", '"$PR_NUMBER"'] : []),
    ...(job === "apply" && early ? ["--apply-before-merge", ...requires, ...merge] : []),
    ...(job === "plan" ? parallelism : []),
    ...(job === "plan" && options.commentTargets ? ["--comment-targets"] : []),
    ...(job === "plan" && options.refresh ? ["--refresh"] : []),
    "--env", env, "--gate", gate, "--forge", forge,
    ...(job !== "record" && options.waveGate ? ["--wave-gate", options.waveGate] : []),
    ...(job !== "plan" && options.branch ? ["--branch", JSON.stringify(options.branch)] : []),
    ...(job === "apply" ? reviewFlags(options) : []),
    ...(job !== "plan" && options.requireRunnerStart === true ? ["--require-runner-start"] : []),
    ...(options.events ? ["--events-json"] : []),
    ...(options.reportUrl ? ["--report-url", JSON.stringify(options.reportUrl)] : []),
  ];
  // #5350: an Azure Pipelines secret variable reaches a step only mapped in by name.
  // The key reaches the record and the applies only when the pipeline signs with one, from the secret it names.
  const keySecret = options.evidence?.runnerKeySecret;
  const runEnv = (env: Record<string, string>): Record<string, string> => (github ? (keySecret ? { ...env, [RUNNER_KEY_ENV]: `\${{ secrets.${keySecret} }}` } : env) : ado ? { ...env, [RUNNER_KEY_ENV]: azureMacro(RUNNER_KEY_ENV), SYSTEM_ACCESSTOKEN: "$(System.AccessToken)" } : env);
  // #4295: the plan runs the pull request's code, so it gets no forge token. It writes the note and the
  // status into its report (--no-status), and the plan-note job posts them (prLoopPostJob).
  // #5348: the plan's variables carry the set's config and record, never its secrets.
  const planJobEnv: Record<string, string> = set
    ? { ...passed(environmentSetJobInputs(set, setForge, { secrets: false })), ...(github ? { GITHUB_TOKEN: GITHUB_JOB_TOKEN } : {}), ...(options.events ? { CHANT_RUN_EVENTS_DIR: PR_LOOP_EVENTS_DIR } : {}) }
    : jobEnv;
  // #5350: an Azure Pipelines build validation run names its pull request; the base is set from the merge commit (AZURE_PR_BASE).
  const planEnv = github
    ? { BASE_SHA: "${{ github.event.pull_request.base.sha }}", PR_NUMBER: "${{ github.event.pull_request.number }}", ...withoutForgeTokens(planJobEnv) }
    : ado
      ? { PR_NUMBER: azureMacro("System.PullRequest.PullRequestId"), ...withoutForgeTokens(planJobEnv) }
      : { BASE_SHA: "$CI_MERGE_REQUEST_DIFF_BASE_SHA", PR_NUMBER: "$CI_MERGE_REQUEST_IID", ...withoutForgeTokens(planJobEnv) };
  const greenBranch = github ? JSON.stringify(options.branch ?? "main") : options.branch ? JSON.stringify(options.branch) : "$CI_DEFAULT_BRANCH";
  // #5350: Azure Pipelines names no commit a push replaced, so the record's base comes from the fallback alone.
  const applyEnv = github ? { BASE_SHA: "${{ github.event.before }}", ...jobEnv } : ado ? { ...jobEnv } : { BASE_SHA: "$CI_COMMIT_BEFORE_SHA", ...jobEnv };
  // #4301: the apply before merge runs in a job of the target branch, whose commit is the base, at the pull request's head.
  const mergeSecret = github && options.applyMerge ? { [options.applyMerge.tokenEnv]: `\${{ secrets.${options.applyMerge.tokenEnv} }}` } : {};
  const earlyEnv = github
    ? { BASE_SHA: "${{ github.sha }}", PR_NUMBER: "${{ github.event.issue.number }}", ...jobEnv, ...mergeSecret }
    : { BASE_SHA: "$CI_COMMIT_SHA", PR_NUMBER: `$${GITLAB_APPLY_PR_VAR}`, ...jobEnv };
  const greenApply: PrLoopJob = {
    // #4168 step 9: the apply applies the newest green commit, measured from the one applied before it.
    jobName: "apply",
    command: [
      "chant", "components", "pr-apply", "--green", ...common,
      ...reviewFlags(options),
      ...(options.waveGate ? ["--wave-gate", options.waveGate] : []),
      "--resume", PR_APPLY_RECORD,
    ].join(" "),
    env: jobEnv,
    checkout: [greenCheckout(greenBranch)],
    greenBranch,
    ...withFetch(undefined),
    ...(applyRunner !== undefined ? { runner: applyRunner } : {}),
    ...build,
    run: { command: ciRun("apply").join(" "), env: runEnv(jobEnv) },
  };
  const earlyApply: PrLoopJob = {
    // #4301: the requires checks run inside pr-apply, before any of the head's code loads.
    jobName: "apply",
    command: [
      "chant", "components", "pr-apply", "--before-merge", ...requires, ...merge, "--base", '"$BASE_SHA"', "--pr", '"$PR_NUMBER"', ...common,
      ...reviewFlags(options),
      "--resume", PR_APPLY_RECORD,
    ].join(" "),
    env: earlyEnv,
    checkout: [pullRequestCheckout(forge)],
    ...withFetch(undefined),
    ...(applyRunner !== undefined ? { runner: applyRunner } : {}),
    run: { command: ciRun("apply").join(" "), env: runEnv(earlyEnv) },
  };
  const bin = options.words?.bin;
  // #4629: the apply posts a failed apply's triage and a refused one's diff as CHANT_RESPOND says.
  // #5335: with wave-refused: summary, the model's settings and key too. #5399: with agentFacts, the facts a failed apply records and the relay key.
  // An apply before merge runs the change's code: it hands the refusal to the summary's own jobs (./refused-wave-jobs.ts) and holds no model key.
  const respondEnv = ado
    ? prLoopRespondEnv(options)
    : early
      ? { ...prLoopRespondEnv(options), ...(options.respond?.["wave-refused"] === "summary" ? { [REFUSED_WAVE_DIR_ENV]: REFUSED_WAVE_DIR } : {}), ...(opWavesAgentFactsEnv(setForge, options.agentFacts) ?? {}) }
      : { ...prLoopRespondEnv(options), ...waveSummaryJobEnv(setForge, options.respond?.["wave-refused"], options.waveSummary), ...(opWavesAgentFactsEnv(setForge, options.agentFacts) ?? {}) };
  // The jobs of an apply before merge. The two that run the change's code get its variables without a forge token; the check, the
  // gate and the record run the target branch's code with the token, and hold the merge token and the runner key where each is used.
  const phaseJobs = (): PrApplyPhaseJob[] => {
    const at = { BASE_SHA: earlyEnv.BASE_SHA!, PR_NUMBER: earlyEnv.PR_NUMBER! };
    // GitLab sets a needed job's dotenv values when the script starts, so there the script exports it.
    const head: Record<string, string> = github ? { HEAD_SHA: `\${{ needs.${PR_APPLY_PHASE_JOBS.check}.outputs.${PR_APPLY_HEAD_VAR} }}` } : {};
    // An environment set's secrets go to the apply alone.
    const targetEnv = planJobEnv;
    const phaseArgs = (phase: PrApplyPhase): string[] => ["chant", "components", "pr-apply", "--before-merge", "--phase", phase, "--base", '"$BASE_SHA"', "--pr", '"$PR_NUMBER"', "--env", env, "--gate", gate, ...(member ? ["--member", member] : [])];
    const forgeArgs = ["--forge", forge, "--output", PR_LOOP_REPORT_DIR, ...(options.branch ? ["--branch", JSON.stringify(options.branch)] : [])];
    const reportUrl = options.reportUrl ? ["--report-url", JSON.stringify(options.reportUrl)] : [];
    const runnerStart = options.requireRunnerStart === true ? ["--require-runner-start"] : [];
    // The report's copy to a bucket is written with the plan identity, as the plan job's is.
    const forReport = options.reportUrl && options.identity ? { identity: { spec: options.identity.plan, which: "plan" as const } } : {};
    const job = (phase: PrApplyPhase, more: Omit<PrApplyPhaseJob, "phase" | "jobName">): PrApplyPhaseJob => ({ phase, jobName: PR_APPLY_PHASE_JOBS[phase], ...more });
    return [
      job("check", {
        runsChange: false,
        command: [...phaseArgs("check"), ...forgeArgs, ...requires, "--head", `"refs/remotes/origin/chant-apply/$PR_NUMBER"`].join(" "),
        env: { ...at, ...targetEnv },
      }),
      job("plan", {
        runsChange: true,
        command: [...phaseArgs("plan"), "--resume", PR_APPLY_RECORD].join(" "),
        env: { ...at, ...head, ...withoutForgeTokens(targetEnv) },
        ...(options.identity ? { identity: { spec: options.identity.plan, which: "plan" } } : {}),
      }),
      job("gate", {
        runsChange: false,
        command: [...phaseArgs("gate"), ...forgeArgs, ...requires, "--head", '"$HEAD_SHA"', ...reviewFlags(options), ...reportUrl].join(" "),
        env: { ...at, ...head, ...targetEnv, ...respondEnv },
        ...forReport,
      }),
      runtime
        ? job("apply", {
            runsChange: false,
            command: [...phaseArgs("apply"), "--forge", forge, "--on", runtime.name, ...(runtime.profile !== undefined ? ["--profile", runtime.profile] : []), ...runnerStart].join(" "),
            // GitHub's job token reads alone under `contents: read`. Forgejo's and GitLab's private repositories name a read token among the variables.
            env: { ...at, ...(forge === "github" ? { [GIT_READ_TOKEN_ENV]: GITHUB_JOB_TOKEN } : {}), ...runtime.variables },
            ...(runtime.cloud ? { identity: { spec: runtime.cloud, which: "apply" } } : {}),
          })
        : job("apply", {
            runsChange: true,
            command: [...phaseArgs("apply"), ...(options.events ? ["--events-json"] : []), ...runnerStart, "--resume", PR_APPLY_RECORD].join(" "),
            env: { ...at, ...head, ...withoutForgeTokens(jobEnv) },
            ...(options.identity ? { identity: { spec: options.identity.apply, which: "apply" } } : {}),
            ...withFetch(undefined),
          }),
      job("record", {
        runsChange: false,
        command: ["chant", "ci", "run", "apply", "--in-place", "--base", '"$BASE_SHA"', "--pr", '"$PR_NUMBER"', "--head", '"$HEAD_SHA"', "--apply-before-merge", "--phase", "record", ...merge, "--env", env, "--gate", gate, "--forge", forge, ...(options.branch ? ["--branch", JSON.stringify(options.branch)] : []), ...reportUrl].join(" "),
        inner: [...phaseArgs("record"), ...forgeArgs, "--head", '"$HEAD_SHA"', ...merge, ...reportUrl].join(" "),
        env: runEnv({ ...at, ...head, ...targetEnv, ...mergeSecret, ...respondEnv }),
        ...forReport,
      }),
    ];
  };
  if (early) earlyApply.phases = phaseJobs();
  const withRespond = (job: PrLoopJob): PrLoopJob => (Object.keys(respondEnv).length > 0 ? { ...job, env: { ...job.env, ...respondEnv }, run: { ...job.run, env: { ...job.run.env, ...respondEnv } } } : job);
  return [
    {
      jobName: "plan",
      // With `waveGate` the plan's note says the later waves may stop at their own gates (#4003).
      command: ["chant", "components", "pr-plan", "--base", '"$BASE_SHA"', "--pr", '"$PR_NUMBER"', ...common, ...(options.waveGate ? ["--wave-gate", options.waveGate] : []), ...parallelism, ...(options.commentTargets ? ["--comment-targets"] : []), ...(options.refresh ? ["--refresh"] : []), "--no-status"].join(" "),
      env: planEnv,
      ...(ado ? { setup: [AZURE_PR_BASE] } : {}),
      ...build,
      ...(planRunner !== undefined ? { runner: planRunner } : {}),
      // #4328: no runner key either. The step drops it, but the job's environment is the pull request's code's too.
      run: { command: ciRun("plan").join(" "), env: planEnv },
    },
    withRespond(early ? earlyApply : greenApply),
    {
      jobName: "record",
      command: ["chant", "components", "pr-record", "--base", '"$BASE_SHA"', ...common].join(" "),
      env: applyEnv,
      ...withFetch([github ? githubBaseFallback(options.branch) : ado ? azureBaseFallback(options.branch) : gitlabBaseFallback(options.branch)]),
      ...build,
      // The record runs on merge, where the apply would.
      ...(applyRunner !== undefined ? { runner: applyRunner } : {}),
      run: { command: ciRun("record").join(" "), env: runEnv(applyEnv) },
    },
  ].map((job) => jobWithBin(job as PrLoopJob, bin));
}

/** The name of the job that posts the plan's note and status (#4295). */
export const PR_PLAN_NOTE_JOB = PLAN_JOB_NAMES.note;

/**
 * The plan-note job's command and the values it reads (#4295). On GitHub
 * and Forgejo it runs in a fresh job after the plan, at the target branch's
 * commit, and posts the note and the `chant/plan` status from the report
 * the plan job handed on, with the forge token the plan job never held.
 * `HEAD_SHA` is the pull request's head (#5020), `PR_NUMBER` the pull
 * request, and `PLAN_RESULT` the plan job's result, which fails the status
 * when the plan job failed. A GitHub plan job checks out the merge preview
 * (`github.sha`), and `pr-post` takes a report for it as the head's
 * (`pullRequestHeads` in ../pr-forge-job.ts).
 *
 * On GitLab (#4328) it runs `pr-post --open` in a pipeline of the target
 * branch, which GitLab builds from that branch's files and gives the
 * protected `CHANT_FORGE_TOKEN`. A merge request pipeline is built from the
 * merge request's files, so no job in it holds the token. `pr-post --open`
 * asks GitLab for each open merge request's plan job and reads its report
 * from the job's artifacts.
 *
 * `output` (#5003) is the report directory, `--output`: a product plan's
 * `reportDir`, default {@link PR_LOOP_REPORT_DIR}.
 */
export function prLoopPostJob(forge: ForgeKind, env: string, member?: string, words?: Pick<CiProductWordsInput, "bin">, opts: { staleNotes?: boolean; output?: string } & Pick<PrLoopPipelineOptions, "respond" | "decide"> = {}): PrLoopPostJob {
  // #4629: the responses as CHANT_RESPOND, and with the description check its decide service on the line.
  const respondEnv = prLoopRespondEnv(opts);
  const decide = opts.respond?.description === "check" && opts.decide ? ` --decide-backend ${JSON.stringify(opts.decide.backend)} --decide-model ${JSON.stringify(opts.decide.model)}` : "";
  const job = prLoopPostJobBase(forge, env, member, words, opts);
  return decide || Object.keys(respondEnv).length > 0 ? { ...job, command: `${job.command}${decide}`, env: { ...job.env, ...respondEnv } } : job;
}

/** The plan-note job's command, the values its step reads, and on Azure Pipelines its job variables and the lines before the command (#5350). */
export interface PrLoopPostJob {
  command: string;
  env: Record<string, string>;
  /** Azure Pipelines: job variables, `PLAN_RESULT` from the plan job's result. */
  variables?: Record<string, string>;
  /** Azure Pipelines: shell lines before the command, which turn the plan job's result into the word `pr-post --result` takes. */
  setup?: string[];
}

/**
 * The line that turns an Azure Pipelines job result (`Succeeded`,
 * `SucceededWithIssues`, `Failed`, `Canceled`, `Skipped`) in `PLAN_RESULT`
 * into the word `pr-post --result` takes (#5350).
 */
export const AZURE_PLAN_RESULT =
  'case "$PLAN_RESULT" in Succeeded|SucceededWithIssues) PLAN_RESULT=success ;; Failed) PLAN_RESULT=failure ;; Canceled) PLAN_RESULT=cancelled ;; *) PLAN_RESULT=skipped ;; esac; export PLAN_RESULT';

function prLoopPostJobBase(forge: ForgeKind, env: string, member: string | undefined, words: Pick<CiProductWordsInput, "bin"> | undefined, opts: { staleNotes?: boolean; output?: string }): PrLoopPostJob {
  // #4628: with staleNotes the note carries the target branch's commit, so a later push can mark it stale.
  const tip = opts.staleNotes ? ["--tip", '"$TIP_SHA"'] : [];
  const output = opts.output ?? PR_LOOP_REPORT_DIR;
  if (forge === "gitlab") {
    return {
      command: withProductBin(["chant", "components", "pr-post", "--open", "--env", env, "--output", output, "--forge", forge, ...(member ? ["--member", member] : []), ...tip].join(" "), words?.bin),
      env: opts.staleNotes ? { TIP_SHA: "$CI_COMMIT_SHA" } : {},
    };
  }
  const command = [
    "chant", "components", "pr-post", "--pr", '"$PR_NUMBER"', "--head", '"$HEAD_SHA"',
    "--env", env, "--output", output, "--forge", forge,
    ...(member ? ["--member", member] : []),
    "--result", '"$PLAN_RESULT"',
    ...tip,
  ].join(" ");
  if (forge === "azure-devops") {
    // #5350: the job runs in the same build validation run as the plan, after it, with the job's token mapped in.
    return {
      command: withProductBin(command, words?.bin),
      env: {
        PR_NUMBER: azureMacro("System.PullRequest.PullRequestId"),
        HEAD_SHA: azureMacro("System.PullRequest.SourceCommitId"),
        SYSTEM_ACCESSTOKEN: azureMacro("System.AccessToken"),
      },
      variables: { PLAN_RESULT: "$[ dependencies.plan.result ]" },
      setup: [AZURE_PLAN_RESULT, ...(opts.staleNotes ? ['TIP_SHA="$(git rev-parse HEAD)" && export TIP_SHA'] : [])],
    };
  }
  return {
    command: withProductBin(command, words?.bin),
    env: {
      PR_NUMBER: "${{ github.event.pull_request.number }}",
      // #5020: the head, where the forge shows and requires the status; GitHub's github.sha is the merge preview.
      HEAD_SHA: "${{ github.event.pull_request.head.sha }}",
      PLAN_RESULT: "${{ needs.plan.result }}",
      ...(opts.staleNotes ? { TIP_SHA: "${{ github.event.pull_request.base.sha }}" } : {}),
      GITHUB_TOKEN: GITHUB_JOB_TOKEN,
    },
  };
}

/** The job that marks the open pull requests' notes stale after a push to the target branch (#4628). */
export const PR_STALE_JOB = "stale-notes";

/**
 * The stale job's command and the values it reads (#4628), with
 * `staleNotes`: on a push to the target branch, at its commit, `pr-post
 * --stale` marks each open pull request's note posted against another
 * commit stale and sets its plan status back to pending. It names the plan
 * comment with `previewComment`. Undefined without `staleNotes`. A list
 * of members (#4987, a product plan's targets) marks each one's note.
 * `contexts` (#5003, a product plan's `statusContext`) are the plan
 * statuses it sets back to pending, one per member in the same order (one
 * for none), as `--context`.
 */
export function prStaleJob(forge: ForgeKind, env: string, options: Pick<PrLoopPipelineOptions, "staleNotes" | "previewComment" | "branch" | "words"> = {}, member?: string | readonly string[], contexts?: readonly string[]): { command: string; env: Record<string, string> } | undefined {
  if (!options.staleNotes) return undefined;
  const words = resolveProductWords(options.words);
  const members = member === undefined ? [] : typeof member === "string" ? [member] : [...member];
  if (contexts !== undefined && contexts.length !== Math.max(1, members.length)) throw new Error(`the stale job sets back ${contexts.length} plan statuses for ${members.length} members; give one context a member`);
  const command = [
    "chant", "components", "pr-post", "--stale", "--tip", '"$TIP_SHA"', "--env", env, "--forge", forge,
    ...(options.branch ? ["--branch", JSON.stringify(options.branch)] : []),
    ...members.flatMap((m) => ["--member", m]),
    ...(contexts ?? []).flatMap((c) => ["--context", c]),
    ...(options.previewComment ? ["--preview-comment"] : []),
  ].join(" ");
  return {
    command: withProductBin(command, words.bin),
    env:
      forge === "gitlab"
        ? { TIP_SHA: "$CI_COMMIT_SHA" }
        : forge === "azure-devops"
          ? { TIP_SHA: azureMacro("Build.SourceVersion"), SYSTEM_ACCESSTOKEN: azureMacro("System.AccessToken") }
          : { TIP_SHA: "${{ github.sha }}", GITHUB_TOKEN: GITHUB_JOB_TOKEN },
  };
}

/** The plan job's name in a GitLab merge request pipeline (#3465, #4328): `plan`, or `<member>-plan` in a workspace member's included file. */
export function gitlabPlanJobName(member?: string): string {
  return member ? `${member}-plan` : "plan";
}

/**
 * The GitLab variable a pipeline schedule (or a person starting a pipeline
 * of the target branch) sets to `1` to post the open merge requests' plan
 * notes (#4328).
 */
export const GITLAB_PLAN_NOTES_VAR = "CHANT_PLAN_NOTES";

/**
 * What starts the apply under apply on merge (#4168 step 9): on GitHub the
 * tick's workflow finishing (`workflow_run`, since tags its token pushes start
 * no workflow), elsewhere a pushed `ci/green/*` tag. The name is
 * `CI_GREEN_WORKFLOW_NAME` (../workspace/ci-green-workflow.ts).
 */
export const GREEN_TICK_WORKFLOW = "chant-ci-green";
export const GREEN_TAG_PATTERN = "ci/green/**";

/** The job a push to the target branch runs (#4168): `record`, or `apply` when the pipeline opts into apply on merge. */
export function prLoopMergeJob(jobs: readonly PrLoopJob[], options: PrLoopPipelineOptions = {}): PrLoopJob {
  return jobs.find((j) => j.jobName === (options.applyOnMerge ? "apply" : "record"))!;
}

/**
 * The pull-request options with `--wave-gate` beside `--pr-loop` (#4003):
 * the apply gets a gate per wave. A canary or a fixed base is refused, since
 * the pull request's waves are its derivation's and each push is measured
 * from the commit before it.
 */
export function prLoopWithWaves(prLoop: PrLoopPipelineOptions, gatedWaves?: GatedWavePipelineOptions): PrLoopPipelineOptions {
  if (!gatedWaves) return prLoop;
  if (!prLoop.applyOnMerge) {
    throw new Error("--wave-gate beside --pr-loop gates the apply on merge, so it needs --apply-on-merge (#4168); without it a merge records the plan and a release deploys it");
  }
  if (gatedWaves.canary?.length) throw new Error("a pull-request pipeline's waves are the change's derivation, so it takes no --canary; drop --canary");
  if (gatedWaves.base !== undefined) throw new Error("a pull-request pipeline measures each push from the commit before it, so it takes no --base; drop --base");
  return { ...prLoop, waveGate: gatedWaves.gate };
}

/** The name of the apply job for wave `wave` (#4003). */
export function prApplyWaveJobName(wave: number): string {
  return `apply-wave-${wave}`;
}

/**
 * One apply job per wave of the component graph (#4003), each `apply`'s
 * command with `--wave <k>`. A change selects a subset, which never layers
 * deeper than the graph, so a job past the change's last wave finds nothing
 * left and exits 0.
 */
export function prLoopWaveJobs(components: DriverComponent[], apply: PrLoopJob): PrLoopJob[] {
  const count = Math.max(1, layerWaves(components.map((c) => ({ name: c.name, dependsOn: c.dependsOn ?? [] }))).length);
  return Array.from({ length: count }, (_, i) => ({
    ...apply,
    command: `${apply.command} --wave ${i + 1}`,
    wave: i + 1,
    // #4221: every wave after the first applies the commit wave 1 took.
    ...(i > 0 && apply.greenBranch !== undefined ? { checkout: [pinnedGreenCheckout(apply.greenBranch)] } : {}),
    // #4156: the job runs it through chant ci run, which appends the same --wave to pr-apply.
    run: { ...apply.run, command: `${apply.run.command} --wave ${i + 1}` },
  }));
}

/**
 * The concurrency group (GitHub, Forgejo) or resource group (GitLab) that
 * keeps one apply at a time per environment, and per member in a workspace.
 *
 * A member's group is `chant-apply.<member>.<env>`. Member names hold only
 * lower-case letters, digits and `-`, so the first `.` ends the member and no
 * two member and environment pairs share a group: member `a` with environment
 * `b-c` is `chant-apply.a.b-c`, and member `a-b` with environment `c` is
 * `chant-apply.a-b.c`. The `.` after `chant-apply` keeps a member's groups
 * apart from a single project's `chant-apply-<env>`.
 */
export function prApplyGroup(env: string, member?: string): string {
  return member ? `chant-apply.${member}.${env}` : `chant-apply-${env}`;
}

/** The group that keeps one record job at a time per environment and member (#4168), named as {@link prApplyGroup} names the apply's. */
export function prRecordGroup(env: string, member?: string): string {
  return member ? `chant-record.${member}.${env}` : `chant-record-${env}`;
}

/**
 * The cache key the apply job keeps its attempt record under (#3543), with
 * `commit` the forge's expression for the pushed commit. A push of another
 * commit never restores a record, and the environment and member keep each
 * pipeline's record apart. The pull request and the gate digest are not in
 * the key, since neither is known before the job runs; `pr-apply --resume`
 * refuses a record made for another pull request, gate or digest.
 */
export function prApplyRecordKey(env: string, commit: string, member?: string): string {
  return `${prApplyGroup(env, member)}-${commit}`;
}

/**
 * The shell that settles an unusable push base. `before` is empty or forty
 * zeros on a branch's first push; then the base is `diffBase` when the forge
 * gives one, else the merge base of `target` and `commit`, else `commit`'s
 * parent when the merge base is `commit` itself, else, for a root commit, the
 * empty tree.
 */
function pushBaseFallback(target: string, commit: string, diffBase?: string): string {
  const fromBranch =
    `git fetch origin ${target} && BASE_SHA="$(git merge-base FETCH_HEAD "${commit}")"; ` +
    `if [ "$BASE_SHA" = "${commit}" ]; then BASE_SHA="$(git rev-parse --verify --quiet "${commit}^" || echo ${EMPTY_TREE_SHA})"; fi; `;
  return (
    'if [ -z "$BASE_SHA" ] || [ "$BASE_SHA" = "0000000000000000000000000000000000000000" ]; then ' +
    (diffBase ? `BASE_SHA="\${${diffBase}:-}"; if [ -z "$BASE_SHA" ]; then ${fromBranch}fi; ` : fromBranch) +
    "fi; export BASE_SHA"
  );
}

/** The GitLab variable a person sets on a pipeline of the target branch to apply a merge request before it merges (#4301). */
export const GITLAB_APPLY_PR_VAR = "CHANT_APPLY_PR";

/** The comment that starts the apply before merge on GitHub and Forgejo (#4301). */
export const APPLY_COMMENT = "/chant apply";

/** The comment that starts the apply before merge under the pipeline's words (#4550): `/plywood up`, else {@link APPLY_COMMENT}. */
export function prApplyComment(options: Pick<PrLoopPipelineOptions, "words"> = {}): string {
  return commentLine(resolveProductWords(options.words), "apply") ?? APPLY_COMMENT;
}

/** `chant` at the start of a command, or after a shell `$(`, `(`, `&&` or space. */
const CHANT_WORD = /(^|[\s"(]|\$\()chant (?=[a-z])/g;

/**
 * A command line with the product's bin in place of `chant` (#4550): `npx
 * --no-install plywood components pr-plan ...`. A `chant ci run` line also
 * passes `--chant <bin>`, so the command it runs goes through the bin too.
 */
export function withProductBin(line: string, bin: string | undefined): string {
  if (!bin) return line;
  const swapped = line.replace(CHANT_WORD, (_m, before: string) => `${before}${bin} `);
  return swapped.replace(new RegExp(`^${bin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ci run ([a-z-]+) `), (m) => `${m}--chant ${JSON.stringify(bin)} `);
}

/** Every command of `job` through {@link withProductBin}. */
function jobWithBin<T extends Pick<PrLoopJob, "command" | "run"> & Partial<Pick<PrLoopJob, "build" | "checkout" | "setup">>>(job: T, bin: string | undefined): T {
  if (!bin) return job;
  return {
    ...job,
    command: withProductBin(job.command, bin),
    run: { ...job.run, command: withProductBin(job.run.command, bin) },
    ...((job as Partial<PrLoopJob>).phases ? { phases: (job as Partial<PrLoopJob>).phases!.map((p) => ({ ...p, command: withProductBin(p.command, bin), ...(p.inner !== undefined ? { inner: withProductBin(p.inner, bin) } : {}) })) } : {}),
    ...(job.build ? { build: job.build.map((l) => withProductBin(l, bin)) } : {}),
    ...(job.checkout ? { checkout: job.checkout.map((l) => withProductBin(l, bin)) } : {}),
  };
}

/**
 * The line that checks out pull request `$PR_NUMBER`'s head (#4301) in a job
 * of the target branch: the forge's `refs/pull/<n>/head`, or GitLab's
 * `refs/merge-requests/<n>/head`. A number that is not one fails the job.
 */
export function pullRequestCheckout(forge: ForgeKind): string {
  return `${pullRequestFetch(forge)} && git checkout --quiet --detach "refs/remotes/origin/chant-apply/$PR_NUMBER"`;
}

/** {@link pullRequestCheckout} without the checkout: the head's objects, for a job that runs the target branch's code. */
export function pullRequestFetch(forge: ForgeKind): string {
  return `echo "$PR_NUMBER" | grep -Eq '^[0-9]+$' && git fetch --quiet origin "+${pullRequestHeadRef(forge, "$PR_NUMBER")}:refs/remotes/origin/chant-apply/$PR_NUMBER"`;
}

/** Fetches `$HEAD_SHA`, the commit an apply before merge checked, unless the clone has it. */
export const APPLY_HEAD_FETCH = 'git cat-file -e "$HEAD_SHA^{commit}" 2>/dev/null || git fetch --quiet origin "$HEAD_SHA"';

/**
 * The line that checks out the newest green commit of `branch` (#4168 step
 * 9), after fetching the branch and its tags, for the apply job. `chant ci
 * last-green` exits 1 when no commit is green, which fails the job.
 */
export function greenCheckout(branch: string): string {
  return `${fetchBranch(branch)} && GREEN_SHA="$(chant ci last-green)" && git checkout --quiet --detach "$GREEN_SHA"`;
}

/**
 * The line a wave after the first runs in place of {@link greenCheckout}
 * (#4221): it checks out `GREEN_SHA`, the commit wave 1 took, so a commit
 * that goes green while the waves run waits for a run of its own. An empty
 * `GREEN_SHA` fails the job.
 */
export function pinnedGreenCheckout(branch: string): string {
  return `test -n "$GREEN_SHA" && ${fetchBranch(branch)} && git checkout --quiet --detach "$GREEN_SHA"`;
}

function fetchBranch(branch: string): string {
  const name = branch.replace(/^"|"$/g, "");
  return `git fetch --quiet --tags origin "+refs/heads/${name}:refs/remotes/origin/${name}"`;
}

/**
 * GitLab sets `CI_COMMIT_BEFORE_SHA` to forty zeros on a branch's first push.
 * The line replaces it with the merge request's diff base when the pipeline
 * has one, and otherwise as {@link pushBaseFallback} does.
 */
export function gitlabBaseFallback(branch?: string): string {
  return pushBaseFallback(branch ? JSON.stringify(branch) : "$CI_DEFAULT_BRANCH", "$CI_COMMIT_SHA", "CI_MERGE_REQUEST_DIFF_BASE_SHA");
}

/**
 * GitHub and Forgejo set `github.event.before` to forty zeros on a branch's
 * first push (#4004). The line replaces it as {@link pushBaseFallback} does,
 * with the target branch `main` unless the pipeline names another, the
 * generators' default.
 */
export function githubBaseFallback(branch?: string): string {
  return pushBaseFallback(JSON.stringify(branch ?? "main"), "$GITHUB_SHA");
}

/**
 * Azure Pipelines names no commit a push replaced (#5350), so the record
 * job's `BASE_SHA` starts empty and the line settles it as
 * {@link pushBaseFallback} does from the pushed commit
 * (`BUILD_SOURCEVERSION`): its parent when it is the target branch's tip,
 * which a completed pull request's merge or squash commit is.
 */
export function azureBaseFallback(branch?: string): string {
  return pushBaseFallback(JSON.stringify(branch ?? "main"), "$BUILD_SOURCEVERSION");
}

export { PR_ENV_APPROVED_FILE, PR_ENV_APPROVED_VAR, PR_ENV_IDENTITY_DEFAULT, PR_ENV_IDENTITY_MODES, PR_ENV_REPORT_DIR, type PrEnvIdentityMode } from "../ci-jobs";

/** The cron the generated `env-sweep` job runs on (#4298): hourly, at a minute off the hour. */
export const PR_ENV_SWEEP_CRON = "17 * * * *";

/** One job of a pull request's environment (#4298): its command and the forge values it reads. */
export interface PrEnvJob {
  jobName: "env-plan" | "env-check" | "env-up" | "env-post" | "env-down" | "env-sweep";
  /** The command line. `env-plan` and `env-up` read `$BASE_SHA`, `$PR_NUMBER` and `$HEAD_SHA`, `env-down` `$PR_NUMBER`. */
  command: string;
  /** Values the command reads, as the forge spells them. `CHANT_ENV` is the pull request's environment. */
  env: Record<string, string>;
  /** With `build`: the build and lint lines, run before the command. */
  build?: string[];
}

/** The name of the job that keeps an environment's record and posts its note (#4298, #4295). */
export const PR_ENV_POST_JOB = "env-post";
/** The job that plans an environment with the plan identity, and the one that asks whether its plan is approved. */
export const PR_ENV_PLAN_JOB = "env-plan";
export const PR_ENV_CHECK_JOB = "env-check";

/** A product's own command lines for a pull request environment's jobs. */
export interface PrEnvCommands {
  plan?: string;
  check?: string;
  up?: string;
  post?: string;
  down?: string;
  sweep?: string;
}

/**
 * The jobs of a pull request's environment (#4298), when `prEnvironment` is
 * on, in this order:
 *
 * - `env-plan` runs `pr-env up --plan-only`: the change's code, with the
 *   plan identity. It hands its report on.
 * - `env-check` runs `pr-env check` at the target branch's commit with no
 *   cloud identity: it answers whether a person approved that head commit
 *   with that plan, and exits 3 while none has.
 * - `env-up` runs `chant components pr-env up --no-push`, once `env-check`
 *   answered yes. It runs the change's code, so it gets no forge token
 *   (#4295): it passes no `--forge`, and it hands its report and its record
 *   on.
 * - `env-post` runs `pr-env post` in a fresh job at the target branch's
 *   commit, with the token: it keeps the record on chant/lifecycle and posts
 *   the note and the `chant/pr-env` status. On GitHub and Forgejo it reads
 *   the up job's result as `UP_RESULT`.
 * - `env-down` runs `pr-env down --reason closed`, and `env-sweep` runs
 *   `pr-env sweep`. Neither builds the change's code: a teardown reads the
 *   markers off the live resources.
 *
 * With `prEnvironmentIdentity: "apply"` there is no `env-plan` and no
 * `env-check`, and `env-up` waits on an approval of the plan's digest.
 *
 * Each writes its report under {@link PR_ENV_REPORT_DIR}.
 */
export function prEnvJobs(forge: ForgeKind, options: PrLoopPipelineOptions = {}, member?: string): PrEnvJob[] {
  if (forge === "azure-devops") throw new Error("a pull request environment (--pr-env) has no Azure Pipelines jobs");
  const github = forge !== "gitlab";
  const out = ["--output", PR_ENV_REPORT_DIR, ...(member ? ["--member", member] : [])];
  const common = ["--forge", forge, ...out];
  const token: Record<string, string> = github ? { GITHUB_TOKEN: GITHUB_JOB_TOKEN } : {};
  const prNumber = github ? "${{ github.event.pull_request.number }}" : "$CI_MERGE_REQUEST_IID";
  const prEnv = { CHANT_ENV: `pr-${prNumber}` };
  const buildLines = prLoopBuildLines('"$CHANT_ENV"', options);
  // #5709: the product's own verbs, each one line.
  const own = options.prEnvironmentCommands ?? {};
  for (const [verb, line] of Object.entries(own)) {
    if (!["plan", "check", "up", "post", "down", "sweep"].includes(verb)) throw new Error(`prEnvironmentCommands gives plan, check, up, post, down and sweep, not ${verb}`);
    if (typeof line !== "string" || line.trim() === "" || /[\r\n]/.test(line)) throw new Error(`prEnvironmentCommands.${verb} is one shell line`);
  }
  const mode = options.prEnvironmentIdentity ?? PR_ENV_IDENTITY_DEFAULT;
  if (!PR_ENV_IDENTITY_MODES.includes(mode)) throw new Error(`prEnvironmentIdentity is ${PR_ENV_IDENTITY_MODES.join(" or ")}, not ${JSON.stringify(mode)}`);
  const split = mode === "plan-then-apply";
  if (split && own.up !== undefined && own.plan === undefined) throw new Error('prEnvironmentCommands gives up and no plan, and the environment is planned before its approval and applied after it: give plan, or set prEnvironmentIdentity to "apply"');
  const headSha = github ? "${{ github.event.pull_request.head.sha }}" : "$CI_COMMIT_SHA";
  // #4295: no --forge and no token; the record stays in the report directory for env-post.
  const up = (planOnly: boolean): string => ["chant", "components", "pr-env", "up", "--base", '"$BASE_SHA"', "--pr", '"$PR_NUMBER"', ...(split ? ["--approve-head", '"$HEAD_SHA"'] : []), ...(planOnly ? ["--plan-only"] : []), ...out, "--no-push"].join(" ");
  const upEnv = { BASE_SHA: github ? "${{ github.event.pull_request.base.sha }}" : "$CI_MERGE_REQUEST_DIFF_BASE_SHA", PR_NUMBER: prNumber, ...(split ? { HEAD_SHA: headSha } : {}), ...prEnv };
  const build = buildLines.length > 0 ? { build: buildLines } : {};
  const jobs: PrEnvJob[] = [
    ...(split
      ? [
          { jobName: PR_ENV_PLAN_JOB, command: up(true), env: upEnv, ...build } as const,
          {
            jobName: PR_ENV_CHECK_JOB,
            command: ["chant", "components", "pr-env", "check", "--pr", '"$PR_NUMBER"', "--head", '"$HEAD_SHA"', ...out].join(" "),
            env: { PR_NUMBER: prNumber, HEAD_SHA: headSha, ...(github ? {} : { BASE_SHA: "$CI_MERGE_REQUEST_DIFF_BASE_SHA" }) },
          } as const,
        ]
      : []),
    { jobName: "env-up", command: up(false), env: upEnv, ...build },
    {
      jobName: PR_ENV_POST_JOB,
      command: ["chant", "components", "pr-env", "post", "--pr", '"$PR_NUMBER"', "--head", '"$HEAD_SHA"', ...common, ...(github ? ["--result", '"$UP_RESULT"'] : [])].join(" "),
      env: github
        ? { PR_NUMBER: prNumber, HEAD_SHA: headSha, UP_RESULT: "${{ needs.env-up.result }}", ...token }
        : { PR_NUMBER: prNumber, HEAD_SHA: headSha, BASE_SHA: "$CI_MERGE_REQUEST_DIFF_BASE_SHA" },
    },
    {
      jobName: "env-down",
      command: ["chant", "components", "pr-env", "down", "--pr", '"$PR_NUMBER"', "--reason", "closed", ...common].join(" "),
      env: { PR_NUMBER: prNumber, ...prEnv, ...token },
    },
    {
      jobName: "env-sweep",
      command: ["chant", "components", "pr-env", "sweep", ...common].join(" "),
      env: { ...token },
    },
  ];
  return jobs.map((job) => {
    const line = own[job.jobName.slice("env-".length) as keyof PrEnvCommands];
    return line === undefined ? job : { ...job, command: line.replaceAll("{output}", PR_ENV_REPORT_DIR) };
  });
}
