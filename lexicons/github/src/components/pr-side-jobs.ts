/**
 * The jobs beside a pull request's plan on GitHub and Forgejo (#5709): the
 * record and the applies, the stale notes, the action job and the pull
 * request environment's jobs. The pull request loop
 * (`./generate-pipeline.ts`) and the product plan
 * (`./product-plan-pipeline.ts`) both render them, so a product's pipeline
 * has the same ones on either. Each runs at the target branch's commit or
 * checks its head out in a step of its own; `env-up` alone runs the
 * change's code, and holds no forge token while it does.
 */
import { memberRepoPath } from "@intentius/chant/lexicon";
import type { ComponentPipelineJob as GeneratedJob, ComponentPipelineOptions as GenerateGithubOptions } from "@intentius/chant/lexicon";
import { forgejoRepoLockLines, REPO_APPLY_GROUP } from "@intentius/chant/components/repo-lock";
import type { CiProductWords } from "@intentius/chant/ci-product-words";
import { GITHUB_JOB_TOKEN, GITHUB_RUNNER } from "@intentius/chant/ci-jobs";
import { CHECKOUT_TOKEN_ENV, checkoutScript, dropJobTokens, dropOidcRequest, handoverOutputs, handoverTrap, takeOverScript } from "@intentius/chant/ci-handover";
import { TRADE_SPEC_ENV, tradeLine, type CloudTradeSpec } from "@intentius/chant/ci-identity";
import { prApplyComment, PR_APPLY_RECORD, PR_LOOP_REPORT_DIR, prApplyGroup, prRecordGroup, prApplyRecordKey, prApplyWaveJobName, prLoopSetup, prLoopPassedEnv, prEnvJobs, PR_ENV_APPROVED_FILE, PR_ENV_APPROVED_VAR, PR_ENV_CHECK_JOB, PR_ENV_PLAN_JOB, PR_ENV_REPORT_DIR, PR_ENV_POST_JOB, type PrActionJob, type PrEnvJob, type PrLoopJob } from "@intentius/chant/components/pr-pipeline";
import { refusedHandover, refusedWaveGithubJobs } from "./refused-wave-jobs";
import { afterEarlierWave,CACHE_RESTORE, CACHE_SAVE, CHECKOUT, checkoutStep, concurrency, runSteps, UPLOAD_ARTIFACT } from "./ci-jobs";

type PrLoop = NonNullable<GenerateGithubOptions["prLoop"]>;
type Member = GenerateGithubOptions["member"];

/** The step of a wave's apply, and the job output it hands its commit to the next wave as (#4221). */
const WAVE_GREEN_OUTPUT = "green-sha";
const WAVE_STEP_ID = "apply";

/** The step that trades the job's OIDC token for its cloud identity (#4296), before the checkout. */
export function tradeStep(spec: CloudTradeSpec, which: "plan" | "apply", rooted: boolean): Record<string, unknown> {
  return {
    name: `Trade the job's OIDC token for the ${which} identity`,
    ...(rooted ? {} : { "working-directory": "." }),
    env: { [TRADE_SPEC_ENV]: JSON.stringify(spec) },
    run: tradeLine("$GITHUB_ENV", "github-env"),
  };
}

const withIdToken = (identity: unknown, permissions: Record<string, string>): Record<string, string> => (identity ? { ...permissions, "id-token": "write" } : permissions);
/**
 * A job's steps, each run step after its trade started again without the
 * variables an OIDC token is requested with (#5715). A job with no
 * `identity` trades nothing and comes back as it was.
 */
function afterTrade(identity: unknown, steps: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  if (!identity) return steps;
  return steps.map((step) => (typeof step.run === "string" && !(TRADE_SPEC_ENV in ((step.env ?? {}) as Record<string, unknown>)) ? { ...step, run: `${dropOidcRequest("sh")}\n${step.run}` } : step));
}

const COMMENTER_CAN_WRITE ="contains(fromJSON('[\"OWNER\",\"MEMBER\",\"COLLABORATOR\"]'), github.event.comment.author_association)";

/**
 * The record job and the applies: on a push the record, on a green commit
 * the apply on merge or its waves, and on a comment the apply before merge.
 */
export function githubApplySide(o: {
  forge: "github" | "forgejo";
  env: string;
  image: string;
  beforeScript: string[];
  extraScript: string[];
  loop: PrLoop;
  member?: Member;
  apply: PrLoopJob;
  record: PrLoopJob;
  waveJobs: PrLoopJob[];
  action?: PrActionJob;
}): { recordJob: [string, Record<string, unknown>]; greenJobs: Array<[string, Record<string, unknown>]>; /** The jobs that summarize a refused plan (./refused-wave-jobs.ts); empty without `wave-refused: summary` before merge. */ refusedJobs: Array<[string, Record<string, unknown>]>; onGreen: string } {
  const { env, image, beforeScript, extraScript, loop, member, apply, record, waveJobs, action } = o;
  const forgejo = o.forge === "forgejo";
  const rooted = !member || member.dir === "." || member.dir === "";
  const reportPath = member ? memberRepoPath(member, PR_LOOP_REPORT_DIR) : PR_LOOP_REPORT_DIR;
  const identity = loop.identity;
  const reportName = (job: PrLoopJob) => `chant-pr-${job.wave ? prApplyWaveJobName(job.wave) : job.jobName}`;
  // The apply's attempt record (#3543) lives in the cache under the pushed
  // commit. Cache keys cannot be overwritten, so each attempt saves under
  // its run and attempt, and a re-run restores the newest for the commit.
  const recordPath = member ? memberRepoPath(member, PR_APPLY_RECORD) : PR_APPLY_RECORD;
  const recordPrefix = `${prApplyRecordKey(env, "${{ github.sha }}", member?.name)}-`;
  const recordKey = (wave?: number) => `${recordPrefix}\${{ github.run_id }}-\${{ github.run_attempt }}${wave ? `-wave-${wave}` : ""}`;
  const restoreRecord = (wave?: number) => ({
    name: wave ? "Restore the newest record of this commit's apply" : "Restore the record of an earlier attempt at this commit",
    uses: CACHE_RESTORE,
    with: { path: recordPath, key: recordKey(wave), "restore-keys": recordPrefix },
  });
  const saveRecord = (wave?: number) => ({
    name: wave ? "Keep the record for the next wave and a re-run" : "Keep the record for a re-run",
    if: "always()",
    uses: CACHE_SAVE,
    with: { path: recordPath, key: recordKey(wave) },
  });
  // #4552: on the repo grain a Forgejo apply takes the lock tag in its own step, before the command, since the runner does not queue on a concurrency group.
  const repoLock = (job: PrLoopJob): string[] => (loop.lockGrain === "repo" && forgejo && job.jobName !== "record" ? forgejoRepoLockLines() : []);
  const steps = (job: PrLoopJob, name: string): Array<Record<string, unknown>> => [
    ...(identity ? [tradeStep(job.jobName === "record" ? identity.plan : identity.apply, job.jobName === "record" ? "plan" : "apply", rooted)] : []),
    checkoutStep(true),
    ...runSteps(prLoopSetup(image, loop.engineSetup)),
    ...runSteps(beforeScript),
    ...(job.build ? [{ name: "Build the templates", run: job.build[0] }, { name: "Lint the project", run: job.build[1] }] : []),
    ...(job.jobName === "apply" ? [restoreRecord(job.wave)] : []),
    // The job's setup lines (#4004) run in the command's shell, so a value they settle reaches it.
    // The command runs through chant ci run (#4156), which writes the job's run record, signed when the CHANT_RUNNER_KEY secret is set.
    // #4221: a wave job hands the commit it applies to the next wave as the job output `green-sha`.
    job.wave
      ? {
          name,
          id: WAVE_STEP_ID,
          env: { ...job.run.env, ...(job.wave > 1 ? { GREEN_SHA: `\${{ needs.${prApplyWaveJobName(job.wave - 1)}.outputs.${WAVE_GREEN_OUTPUT} }}` } : {}) },
          run: [...(job.checkout ?? []), `echo "${WAVE_GREEN_OUTPUT}=$GREEN_SHA" >> "$GITHUB_OUTPUT"`, ...(job.setup ?? []), ...repoLock(job), job.run.command].join("\n"),
        }
      : { name, env: job.run.env, run: [...(job.checkout ?? []), ...(job.setup ?? []), ...repoLock(job), job.run.command].join("\n") },
    ...runSteps(extraScript),
    ...(job.jobName === "apply" ? [saveRecord(job.wave)] : []),
    {
      name: `Keep the ${job.wave ? `wave ${job.wave} ` : ""}${job.jobName} report`,
      if: "always()",
      uses: UPLOAD_ARTIFACT,
      with: { name: reportName(job), path: reportPath, "if-no-files-found": "ignore", "include-hidden-files": true },
    },
  ];
  // #4168 step 9: under apply on merge the apply runs on a green signal, and a push to the branch records.
  // #4654: a dispatch that names an action starts no apply.
  const plainDispatch = action ? `(github.event_name == 'workflow_dispatch' && github.event.inputs.${action.inputs.action} == '')` : "github.event_name == 'workflow_dispatch'";
  const onGreen = forgejo ? "startsWith(github.ref, 'refs/tags/ci/green/')" : `github.event_name == 'workflow_run' || ${plainDispatch}`;
  const onPush = loop.applyOnMerge && forgejo ? "github.event_name == 'push' && startsWith(github.ref, 'refs/heads/')" : "github.event_name == 'push'";
  // #4301: a `/chant apply` comment on a pull request starts the apply before merge. GitHub also asks for a commenter who can write.
  const onComment = [
    "github.event_name == 'issue_comment'",
    // Forgejo's payload says so with is_pull (terragucci comment-apply.ts:129 at e6cb431).
    forgejo ? "(github.event.issue.pull_request || github.event.is_pull)" : "github.event.issue.pull_request",
    `startsWith(github.event.comment.body, '${prApplyComment(loop)}')`,
    ...(forgejo ? [] : [COMMENTER_CAN_WRITE]),
  ].join(" && ");
  const applyJob = (job: PrLoopJob, needs: string[], name: string) => ({
    // #4291: a wave after the first runs after one that failed, and blocks only what depends on the failure.
    if: job.jobName === "record" ? onPush : needs.length > 0 && job.wave ? afterEarlierWave(needs[0]!, onGreen) : onGreen,
    "runs-on": GITHUB_RUNNER,
    ...(needs.length > 0 ? { needs } : {}),
    container: image,
    // #4552: on the repo grain every apply of the repository shares one group.
    concurrency: concurrency(loop.lockGrain === "repo" ? REPO_APPLY_GROUP : prApplyGroup(env, member?.name)),
    permissions: withIdToken(identity, { contents: "write", "pull-requests": "write", statuses: "write" }),
    ...(job.wave ? { outputs: { [WAVE_GREEN_OUTPUT]: `\${{ steps.${WAVE_STEP_ID}.outputs.${WAVE_GREEN_OUTPUT} }}` } } : {}),
    steps: afterTrade(identity, steps(job, name)),
  });
  const recordJob: [string, Record<string, unknown>] = ["record", { ...applyJob(record, [], "Record the plan on the merged commit; nothing applies"), concurrency: concurrency(prRecordGroup(env, member?.name)) }];
  const greenJobs: Array<[string, Record<string, unknown>]> = loop.waveGate
    ? waveJobs.map((job) => [
        prApplyWaveJobName(job.wave!),
        applyJob(job, job.wave! > 1 ? [prApplyWaveJobName(job.wave! - 1)] : [], job.wave === 1 ? "Apply wave 1 of the newest green commit, under the approval its plan has" : `Apply wave ${job.wave} of the green commit wave 1 took, under the approval its plan has`),
      ])
    : loop.applyOnMerge
      ? [["apply", applyJob(apply, [], "Apply the newest green commit under the merged changes' approvals")]]
      : loop.applyBeforeMerge
        ? [["apply", { ...applyJob(apply, [], "Apply the pull request's head under its gate, once it is approved, mergeable, undiverged and green"), if: onComment }]]
        : [];
  // The apply before merge runs the change's code, so a refused plan's summary is two more jobs' work and the key is in one of theirs.
  const refusedJobs = refusedWaveGithubJobs(o.forge, { env, image, beforeScript, loop, ...(member ? { member } : {}) });
  if (refusedJobs.length > 0) {
    const early = greenJobs[0]![1];
    const { outputs, step } = refusedHandover(o.forge);
    const own = early.steps as Array<Record<string, unknown>>;
    greenJobs[0] = ["apply", { ...early, outputs, steps: [...own, ...afterTrade(identity, [step])] }];
  }
  return { recordJob, greenJobs, refusedJobs, onGreen };
}

/** The job that marks the open pull requests' notes stale after a push to the target branch. */
export function githubStaleJob(stale: { env: Record<string, string>; command: string }, o: { image: string; beforeScript: string[]; rooted: boolean }): Record<string, unknown> {
  return {
    if: "github.event_name == 'push' && startsWith(github.ref, 'refs/heads/')",
    "runs-on": GITHUB_RUNNER,
    container: o.image,
    permissions: { contents: "read", "pull-requests": "write", statuses: "write" },
    steps: [
      // The pushed commit: the target branch's, so none of a pull request's code is here.
      { name: "Check out the target branch's commit", uses: CHECKOUT },
      ...runSteps(o.beforeScript),
      { name: "Mark the open pull requests' notes stale", ...(o.rooted ? {} : { "working-directory": "." }), env: stale.env, run: stale.command },
    ],
  };
}

/** The action job (#4654): an action's comment, or a dispatch that names one, under the action's gated request. */
export function githubActionJob(action: PrActionJob, o: { forge: "github" | "forgejo"; env: string; image: string; beforeScript: string[]; loop: PrLoop; member?: Member }): Record<string, unknown> {
  const { env, image, beforeScript, loop, member } = o;
  const rooted = !member || member.dir === "." || member.dir === "";
  return {
    if: [
      `(github.event_name == 'workflow_dispatch' && github.event.inputs.${action.inputs.action} != '')`,
      `(${[
        "github.event_name == 'issue_comment'",
        `startsWith(github.event.comment.body, '${action.comment.replace(/'/g, "''")} ')`,
        ...(o.forge === "forgejo" ? [] : [COMMENTER_CAN_WRITE]),
      ].join(" && ")})`,
    ].join(" || "),
    "runs-on": GITHUB_RUNNER,
    container: image,
    // One action of a pipeline at a time, and never two runs of one request.
    concurrency: concurrency(`chant-action-${env}${member ? `-${member.name}` : ""}`),
    permissions: withIdToken(loop.identity, { contents: "write", issues: "write", "pull-requests": "write" }),
    steps: afterTrade(loop.identity, [
      ...(loop.identity ? [tradeStep(loop.identity.apply, "apply", rooted)] : []),
      // An issue_comment run checks out the target branch's commit, a dispatch the ref it names: never a pull request's head.
      { name: "Check out the target branch's commit", uses: CHECKOUT, with: { "fetch-depth": 0 } },
      ...runSteps(prLoopSetup(image, loop.engineSetup)),
      ...runSteps(beforeScript),
      { name: "Run the requested action under its gated request", env: { ...prLoopPassedEnv(o.forge, loop), ...action.env }, run: action.script },
    ]),
  };
}

/** The dispatch inputs of the action job (#4654). */
export function actionDispatchInputs(action: PrActionJob, words: CiProductWords): Record<string, unknown> {
  const input = (description: string) => ({ description, required: false, type: "string", default: "" });
  return {
    [action.inputs.member]: input(`The ${words.noun[0]} the action runs on`),
    [action.inputs.action]: input("The action to run, by its name"),
  };
}

/**
 * The jobs of a pull request's environment (#4298). `env-plan` runs the
 * change's code with the plan identity; `env-check`, at the target branch's
 * commit with no cloud identity, answers whether a person approved that head
 * with that plan; `env-up` starts only on a yes, and only it takes the apply
 * identity. Running the failed `env-check` again after the approval runs
 * `env-up` and `env-post` too, since both need it.
 *
 * `env-up` runs on an
 * opened, updated or reopened pull request and runs the change's code, so it
 * follows the plan job's handover (#4295): a checkout script that alone sees
 * the job's token, every later step started without the token variables,
 * and the `pr-env up` step last, handing its report and record on as the
 * job's outputs. `env-post` checks out the target branch's commit, takes
 * them back, keeps the record on chant/lifecycle and posts the note.
 * `env-down` runs when the pull request closes and `env-sweep` on the
 * schedule, both from the base branch's code: a teardown reads the markers
 * off the live resources and builds nothing of the change. `env-up` and
 * `env-down` run one at a time per pull request, and a close waits for an
 * apply still running rather than cancelling it.
 */
export function prEnvGithubJobs(
  forge: "github" | "forgejo",
  image: string,
  beforeScript: string[],
  extraScript: string[],
  loop: NonNullable<GenerateGithubOptions["prLoop"]>,
  member: GenerateGithubOptions["member"],
  /** A condition env-up and its post job hold a pull request to, ` && ` first: `forks: "skip"` of the product plan (#5709). */
  only = "",
): { jobs: Record<string, unknown>; listed: GeneratedJob[] } {
  const byName = new Map(prEnvJobs(forge, loop, member?.name).map((j) => [j.jobName, j]));
  const [up, post, down, sweep] = (["env-up", PR_ENV_POST_JOB, "env-down", "env-sweep"] as const).map((n) => byName.get(n)!) as [PrEnvJob, PrEnvJob, PrEnvJob, PrEnvJob];
  // Both or neither: the plan-then-apply split.
  const plan = byName.get(PR_ENV_PLAN_JOB);
  const check = byName.get(PR_ENV_CHECK_JOB);
  const rooted = !member || member.dir === "." || member.dir === "";
  const reportPath = member ? memberRepoPath(member, PR_ENV_REPORT_DIR) : PR_ENV_REPORT_DIR;
  const prNumber = "${{ github.event.pull_request.number }}";
  const group = `chant-pr-env-${member ? `${member.name}-` : ""}${prNumber}`;
  const writes = { contents: "write", "pull-requests": "write", statuses: "write" };
  const keep = (name: string) => ({ name: `Keep the ${name} report`, if: "always()", uses: UPLOAD_ARTIFACT, with: { name: `chant-pr-${name}`, path: reportPath, "if-no-files-found": "ignore", "include-hidden-files": true } });
  const opened = "github.event_name == 'pull_request' && github.event.action != 'closed'" + only;

  // #4330: env-up, env-down and env-sweep trade the job's OIDC token for the pull request environments' identity, before the checkout.
  const identity = loop.prEnvIdentity;
  const tradeFor = (spec: CloudTradeSpec | undefined, whose: string): Array<Record<string, unknown>> =>
    spec ? [{ name: `Trade the job's OIDC token for the pull request environment's ${whose}`, ...(rooted ? {} : { "working-directory": "." }), env: { [TRADE_SPEC_ENV]: JSON.stringify(spec) }, run: tradeLine("$GITHUB_ENV", "github-env") }] : [];
  const tradeStep = tradeFor(identity, "identity");
  // #4295: env-up runs the change's code and holds no forge token while it does; #4330: nor the token request variables.
  const drop = dropJobTokens("sh");
  const headStep = (line: string, name?: string, env?: Record<string, string>): Record<string, unknown> => ({ ...(name ? { name } : {}), ...(env ? { env } : {}), run: `${drop}\n${line}` });
  /** A job that runs the change's code: the environment's plan, or its apply. */
  const headJob = (job: PrEnvJob, o: { spec: CloudTradeSpec | undefined; trade: Array<Record<string, unknown>>; group: string; stepName: string; needs?: string[]; only?: string }) => ({
    ...(o.needs ? { needs: o.needs } : {}),
    if: o.only ? `${opened} && ${o.only}` : opened,
    "runs-on": GITHUB_RUNNER,
    container: image,
    concurrency: concurrency(o.group),
    permissions: withIdToken(o.spec, { contents: "read" }),
    outputs: handoverOutputs(job.jobName, forge),
    steps: [
      ...o.trade,
      {
        name: "Check out the change",
        ...(rooted ? {} : { "working-directory": "." }),
        env: { [CHECKOUT_TOKEN_ENV]: GITHUB_JOB_TOKEN },
        run: checkoutScript(true, true),
      },
      ...[...prLoopSetup(image, loop.engineSetup), ...beforeScript].map((line) => headStep(line)),
      ...(job.build ? [headStep(job.build[0]!, "Build the templates", { CHANT_ENV: job.env.CHANT_ENV! }), headStep(job.build[1]!, "Lint the project")] : []),
      // The job's last step: a step after it would start beside whatever the change's code left running.
      {
        name: o.stepName,
        id: job.jobName,
        env: job.env,
        run: [drop, ...handoverTrap(PR_ENV_REPORT_DIR, forge), job.command, ...(job === plan ? [] : extraScript)].join("\n"),
      },
    ],
  });
  const upJob = headJob(up, {
    spec: identity,
    trade: tradeStep,
    group,
    stepName: "Apply this pull request's environment once its plan is approved",
    // No job takes the apply identity until env-check, which ran none of the change's code, says a person approved this head.
    ...(check ? { needs: [PR_ENV_CHECK_JOB], only: `needs.${PR_ENV_CHECK_JOB}.outputs.${PR_ENV_APPROVED_VAR} == 'true'` } : {}),
  });
  const takeFrom = (job: string, when?: string) => ({ name: `Take the environment's report from the ${job} job`, ...(when ? { if: when } : {}), run: takeOverScript(job, PR_ENV_REPORT_DIR, forge) });
  const baseCheckout = { name: "Check out the target branch's commit", uses: CHECKOUT, with: { ref: "${{ github.event.pull_request.base.sha }}", "fetch-depth": 0 } };
  const splitJobs = plan && check
    ? {
        [PR_ENV_PLAN_JOB]: headJob(plan, {
          spec: loop.prEnvPlanIdentity,
          trade: tradeFor(loop.prEnvPlanIdentity, "plan identity"),
          group: `chant-pr-env-plan-${member ? `${member.name}-` : ""}${prNumber}`,
          stepName: "Plan this pull request's environment; nothing applies",
        }),
        [PR_ENV_CHECK_JOB]: {
          needs: [PR_ENV_PLAN_JOB],
          if: opened,
          "runs-on": GITHUB_RUNNER,
          container: image,
          permissions: { contents: "read" },
          outputs: { [PR_ENV_APPROVED_VAR]: `\${{ steps.${PR_ENV_CHECK_JOB}.outputs.${PR_ENV_APPROVED_VAR} }}` },
          steps: [
            baseCheckout,
            ...runSteps(beforeScript),
            takeFrom(PR_ENV_PLAN_JOB),
            { name: "Ask whether a person approved this head commit with this plan", id: PR_ENV_CHECK_JOB, env: check.env, run: `${check.command}\ncat ${PR_ENV_APPROVED_FILE} >> "$GITHUB_OUTPUT"` },
          ],
        },
      }
    : undefined;
  const postAfter = splitJobs ? PR_ENV_PLAN_JOB : "env-up";
  const postJob = {
    needs: splitJobs ? [PR_ENV_PLAN_JOB, PR_ENV_CHECK_JOB, "env-up"] : ["env-up"],
    if: `always() && ${opened} && (needs.${postAfter}.result == 'success' || needs.${postAfter}.result == 'failure')`,
    "runs-on": GITHUB_RUNNER,
    container: image,
    concurrency: concurrency(`chant-pr-env-post-${member ? `${member.name}-` : ""}${prNumber}`),
    permissions: writes,
    steps: [
      // The target branch's commit: the chant this job runs is the target branch's, and none of the change's code is here.
      baseCheckout,
      ...runSteps(beforeScript),
      ...(splitJobs ? [takeFrom(PR_ENV_PLAN_JOB), takeFrom("env-up", "needs.env-up.result != 'skipped'")] : [takeFrom("env-up")]),
      keep("env-up"),
      { name: "Keep the environment's record and post its note", if: "always()", env: post.env, run: post.command },
    ],
  };
  const baseJob = (j: typeof up, condition: string, ref: string, name: string, groupName: string) => ({
    if: condition,
    "runs-on": GITHUB_RUNNER,
    container: image,
    concurrency: concurrency(groupName),
    permissions: withIdToken(identity, writes),
    steps: afterTrade(identity, [
      ...tradeStep,
      { uses: CHECKOUT, with: { "fetch-depth": 0, ...(ref ? { ref } : {}) } },
      ...runSteps(prLoopSetup(image, loop.engineSetup)),
      ...runSteps(beforeScript),
      { name, env: j.env, run: j.command },
      ...runSteps(extraScript),
      keep(j.jobName),
    ]),
  });
  return {
    jobs: {
      ...splitJobs,
      "env-up": upJob,
      [PR_ENV_POST_JOB]: postJob,
      "env-down": baseJob(down, "github.event_name == 'pull_request' && github.event.action == 'closed'", "${{ github.event.pull_request.base.ref }}", "Tear down what this pull request's environment owns", group),
      "env-sweep": baseJob(sweep, "github.event_name == 'schedule'", "", "Tear down the environments whose TTL passed or whose pull request closed", `chant-pr-env-sweep${member ? `-${member.name}` : ""}`),
    },
    listed: [
      ...(splitJobs
        ? [
            { jobName: PR_ENV_PLAN_JOB, component: "pull request environment plan", stage: PR_ENV_PLAN_JOB, needs: [] },
            { jobName: PR_ENV_CHECK_JOB, component: "pull request environment approval", stage: PR_ENV_CHECK_JOB, needs: [PR_ENV_PLAN_JOB] },
          ]
        : []),
      { jobName: "env-up", component: "pull request environment", stage: "env-up", needs: upJob.needs ?? [] },
      { jobName: PR_ENV_POST_JOB, component: "pull request environment note", stage: PR_ENV_POST_JOB, needs: postJob.needs },
      { jobName: "env-down", component: "pull request environment teardown", stage: "env-down", needs: [] },
      { jobName: "env-sweep", component: "pull request environment sweep", stage: "env-sweep", needs: [] },
    ],
  };
}