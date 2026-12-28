/**
 * The jobs beside a merge request's plan on GitLab CI (#5709): the record
 * and the applies, the action job and the merge request environment's jobs.
 * The pull request loop (`./generate-pipeline.ts`) and the product plan
 * (`./product-plan-pipeline.ts`) both render them.
 */
import { PR_APPLY_RECORD, PR_LOOP_REPORT_DIR, prApplyGroup, prRecordGroup, prApplyRecordKey, GITLAB_APPLY_PR_VAR, GITLAB_PLAN_NOTES_VAR, prLoopSetup, prEnvJobs, PR_ENV_APPROVED_FILE, PR_ENV_APPROVED_VAR, PR_ENV_CHECK_JOB, PR_ENV_PLAN_JOB, PR_ENV_REPORT_DIR, PR_ENV_POST_JOB, prLoopPassedEnv, APPLY_HEAD_FETCH, assertApplyRuntimeAtRoot, PR_APPLY_HEAD_VAR, PR_APPLY_PHASE_JOBS, prApplyPhaseDir, pullRequestFetch, withProductBin, type PrActionJob, type PrApplyPhase, type PrApplyPhaseJob, type PrEnvJob, type PrLoopJob } from "@intentius/chant/components/pr-pipeline";
import { REFUSED_WAVE_DIR } from "@intentius/chant/ci-respond-summary-env";
import { REPO_APPLY_GROUP }from "@intentius/chant/components/repo-lock";
import { memberRepoPath } from "@intentius/chant/lexicon";
import { FORGE_TOKEN_VARS, GITLAB_DROP_JOB_TOKENS } from "@intentius/chant/ci-handover";
import { EVIDENCE_KEY_ENV } from "@intentius/chant/ci-evidence-jobs";
import { applyEnvironmentName, applyStage, startCredentialNames } from "@intentius/chant/ci-apply-stage";
import { gitlabTradeIdTokens, gitlabTradeLines, TRADE_SPEC_ENV, type CloudTradeSpec } from "@intentius/chant/ci-identity";
import { MERGE_REQUEST_JOB_ENV, mergeRequestFileLines, mergeRequestJobName, type MergeRequestJobSpec } from "@intentius/chant/ci-merge-request-job";
import { gitlabDropModelKeys, pipelineModelKeys } from "@intentius/chant/ci-model-keys";
import { gitlabAccess, gitlabRefuseSecrets, withGitlabForgeEnvironment, withGitlabStartCredentials } from "@intentius/chant/ci-gitlab-secrets";
import type { ComponentPipelineJob as GeneratedJob, ComponentPipelineOptions as GenerateGitlabOptions } from "@intentius/chant/lexicon";
import { pipelineProduct, PRODUCT_ACTION_ENV } from "@intentius/chant/ci-product-words";
import { gitlabNotNotePoll } from "./workflow-rules";

type PrLoop = NonNullable<GenerateGitlabOptions["prLoop"]>;

/** The dotenv report a gated apply wave hands the green commit it applies through (#4221). */
export const WAVE_GREEN_DOTENV = "chant-green.env";

const idTokens = (spec: CloudTradeSpec | undefined): Record<string, unknown> => (spec ? { id_tokens: gitlabTradeIdTokens(spec) } : {});
const tradeVars = (spec: CloudTradeSpec | undefined): Record<string, string> => (spec ? { [TRADE_SPEC_ENV]: JSON.stringify(spec) } : {});

/** The record job or an apply job: `script` is the caller's, after the trade. */
export function gitlabApplyJob(
  job: PrLoopJob,
  o: { env: string; stage: string; image: string; needs?: string[]; rules: Array<Record<string, unknown>>; loop: PrLoop; member?: GenerateGitlabOptions["member"]; script: string[] },
): Record<string, unknown> {
  const { env, loop, member } = o;
  const spec = loop.identity ? (job.jobName === "record" ? loop.identity.plan : applyStage("gitlab", loop.identity.apply).cloud) : undefined;
  return {
    stage: o.stage,
    image: o.image,
    ...(o.needs ? { needs: o.needs } : {}),
    // #4552: on the repo grain every apply of the repository shares one resource group.
    resource_group: job.jobName === "record" ? prRecordGroup(env, member?.name) : loop.lockGrain === "repo" ? REPO_APPLY_GROUP : prApplyGroup(env, member?.name),
    // #4291: a wave after the first runs after one that failed, and blocks only what depends on the failure.
    rules: o.rules,
    ...idTokens(spec),
    variables: { ...job.run.env, ...tradeVars(spec) },
    // GitLab gives every job the CI/CD variables, and the record plans the merged commit: it runs without the runner key.
    // The record drops the model keys too.
    script: [...(spec ? gitlabTradeLines() : []), ...(job.jobName === "record" ? [`unset ${[...new Set([EVIDENCE_KEY_ENV, ...(loop.evidence?.runnerKeySecret ? [loop.evidence.runnerKeySecret] : [])])].join(" ")}`, ...gitlabDropModelKeys(pipelineModelKeys(loop))] : []), ...o.script],
    // The attempt record (#3543), kept under the pushed commit even when
    // the job fails, so a retry finishes the apply under the same approval.
    // The record job (#4168) applies nothing and keeps none.
    ...(job.jobName === "record"
      ? {}
      : {
          cache: {
            key: prApplyRecordKey(env, "$CI_COMMIT_SHA", member?.name),
            paths: [member ? memberRepoPath(member, PR_APPLY_RECORD) : PR_APPLY_RECORD],
            when: "always",
          },
        }),
    artifacts: { when: "always", paths: [member ? memberRepoPath(member, PR_LOOP_REPORT_DIR) : PR_LOOP_REPORT_DIR], ...(job.wave ? { reports: { dotenv: WAVE_GREEN_DOTENV } } : {}) },
  };
}

/** Drops the credentials GitLab's runner writes into origin's URL (#4620), before a merge request's code runs in a pipeline of the target branch. */
export const GITLAB_SCRUB_ORIGIN = `git remote set-url origin "$(git remote get-url origin | sed -E 's#//[^@/]*@#//#')"`;

/** The ledger while the clone can still fetch it: a plan reads the gate ledger from the local branch. */
const LEDGER_FETCH = "git fetch -q --no-tags origin '+refs/heads/chant/lifecycle:refs/heads/chant/lifecycle' 2>/dev/null || true";

/**
 * The apply before merge, a job for each phase, in one pipeline of the target
 * branch and one stage. `apply-plan` and `apply` run the merge request's
 * code: each trades and fetches the head first, then drops the credentials in
 * origin's URL, the forge tokens, the model keys, the runner key and the
 * merge token before it checks the head out. The other jobs run the target
 * branch's commit. With a runtime `apply` is one of them, and its machine
 * runs the merge request's code.
 *
 * GitLab gives each job every CI/CD variable its branch and its environment
 * may read, and the runner's own process keeps them. So `apply`, which runs
 * the approved commit, names no environment and ends before that code when a
 * forge token, a model key or another secret chant knows of reaches it
 * (`@intentius/chant/ci-gitlab-secrets`). With a runtime no job here runs
 * the merge request's code beside the identity that applies, and `apply`
 * names `<product>-apply`, where what starts the machine is scoped.
 */
export function beforeMergeGitlabJobs(
  phases: readonly PrApplyPhaseJob[],
  o: { env: string; stage: string; image: string; rule: string; loop: PrLoop; member?: GenerateGitlabOptions["member"]; named: (job: string) => string; onMergeRequest: string; enter: string[]; beforeScript: string[]; extraScript: string[] },
): Array<{ name: string; bare: string; needs: string[]; job: Record<string, unknown> }> {
  const { env, loop, member, enter, beforeScript } = o;
  assertApplyRuntimeAtRoot(loop, member);
  const inRepo = (path: string): string => (member ? memberRepoPath(member, path) : path);
  const dirOf = (phase: PrApplyPhase): string => inRepo(prApplyPhaseDir(phase));
  const needs: Record<PrApplyPhase, PrApplyPhase[]> = { check: [], plan: ["check"], gate: ["check", "plan"], apply: ["check", "gate"], record: ["check", "gate", "apply"] };
  // Read from the gate job's artifact, not from a variable: whoever starts the pipeline can set a variable.
  const onlyDecided = `if [ ! -f "$CI_PROJECT_DIR/${dirOf("gate")}/decision.json" ]; then echo "the gate decided nothing to apply"; exit 0; fi`;
  const onlyChecked = `if [ -z "\${${PR_APPLY_HEAD_VAR}:-}" ]; then echo "the merge request is not ready to apply"; exit 0; fi`;
  const starts: Record<PrApplyPhase, string[]> = { check: [], plan: [], gate: [onlyChecked], apply: [onlyDecided], record: [onlyDecided] };
  const secrets = [...new Set([EVIDENCE_KEY_ENV, loop.evidence?.runnerKeySecret, loop.applyMerge?.tokenEnv, ...(loop.agentFacts ? ["CHANT_RELAY_KEY", loop.agentFacts.relayKeyEnv] : [])].filter((v): v is string => !!v))];
  const drops = `unset ${secrets.join(" ")}`;
  const modelKeys = gitlabDropModelKeys(pipelineModelKeys(loop));
  const refuse = gitlabRefuseSecrets({ product: pipelineProduct({ words: loop.words }), secrets, models: pipelineModelKeys(loop) });
  const cache = (policy: "pull" | "pull-push") => ({ cache: { key: prApplyRecordKey(env, "$CI_COMMIT_SHA", member?.name), paths: [inRepo(PR_APPLY_RECORD)], when: "always", policy } });
  const report = [PR_LOOP_REPORT_DIR, ...(loop.respond?.["wave-refused"] === "summary" ? [REFUSED_WAVE_DIR] : [])].map(inRepo);
  const paths: Record<PrApplyPhase, string[]> = { check: [], plan: [dirOf("plan")], gate: [dirOf("gate"), ...report], apply: [dirOf("apply")], record: report };
  const head = `export HEAD_SHA="$${PR_APPLY_HEAD_VAR}"`;

  /**
   * The plan phase runs the change's code with nothing decided yet, so it runs
   * in the merge request's own pipeline, as a manual job the default branch's
   * `apply-plan` plays with the values it read, and hands its files back.
   */
  const planRun = (p: PrApplyPhaseJob): Array<{ name: string; bare: string; needs: string[]; job: Record<string, unknown> }> => {
    const { BASE_SHA: base, PR_NUMBER: pr, ...env } = p.env;
    const files = { CHANT_APPLY_RECORD_FILE: inRepo(PR_APPLY_RECORD) };
    const start: MergeRequestJobSpec = { job: mergeRequestJobName(o.named(p.jobName)), pr: "PR_NUMBER", vars: ["BASE_SHA", "PR_NUMBER", PR_APPLY_HEAD_VAR], files, out: [dirOf("plan")] };
    const run = {
      stage: o.stage,
      image: o.image,
      needs: [],
      rules: [{ if: o.onMergeRequest, when: "manual", allow_failure: true }],
      ...idTokens(p.identity?.spec),
      variables: { ...env, ...tradeVars(p.identity?.spec) },
      script: [
        onlyChecked,
        ...(p.identity ? gitlabTradeLines(FORGE_TOKEN_VARS) : [GITLAB_DROP_JOB_TOKENS]),
        ...modelKeys,
        drops,
        ...mergeRequestFileLines(files),
        pullRequestFetch("gitlab"),
        head,
        APPLY_HEAD_FETCH,
        'git cat-file -e "$BASE_SHA^{commit}" 2>/dev/null || git fetch --quiet origin "$BASE_SHA"',
        LEDGER_FETCH,
        GITLAB_SCRUB_ORIGIN,
        'git checkout --quiet --detach "$HEAD_SHA"',
        ...prLoopSetup(o.image, loop.engineSetup),
        ...enter,
        ...beforeScript,
        ...(p.setup ?? []),
        p.command,
      ],
      artifacts: { when: "always", paths: paths.plan },
    };
    const job = {
      stage: o.stage,
      image: o.image,
      needs: needs.plan.map((n) => ({ job: o.named(PR_APPLY_PHASE_JOBS[n]), artifacts: true })),
      rules: [{ if: o.rule }],
      variables: { BASE_SHA: base, PR_NUMBER: pr, [MERGE_REQUEST_JOB_ENV]: JSON.stringify(start) },
      script: [onlyChecked, ...modelKeys, ...enter, ...beforeScript, withProductBin("chant ci merge-request-job", loop.words?.bin)],
      ...cache("pull"),
      artifacts: { when: "always", paths: paths.plan },
    };
    return [
      { name: start.job, bare: mergeRequestJobName(p.jobName), needs: [], job: run },
      { name: o.named(p.jobName), bare: p.jobName, needs: needs.plan.map((n) => o.named(PR_APPLY_PHASE_JOBS[n])), job },
    ];
  };

  return phases.flatMap((p) => {
    if (p.phase === "plan") return planRun(p);
    const spec = p.identity?.which === "apply" ? applyStage("gitlab", p.identity.spec).cloud : p.identity?.spec;
    // The job that starts a machine is in the environment what starts it is scoped to.
    const environment = p.phase === "apply" && loop.applyRuntime ? gitlabAccess(applyEnvironmentName(pipelineProduct({ words: loop.words }))) : {};
    const trade = p.identity ? gitlabTradeLines(p.runsChange ? FORGE_TOKEN_VARS : []) : [];
    const script = p.runsChange
      ? [
          ...starts[p.phase],
          refuse,
          ...(trade.length > 0 ? trade : [GITLAB_DROP_JOB_TOKENS]),
          ...modelKeys,
          drops,
          pullRequestFetch("gitlab"),
          head,
          APPLY_HEAD_FETCH,
          LEDGER_FETCH,
          GITLAB_SCRUB_ORIGIN,
          'git checkout --quiet --detach "$HEAD_SHA"',
          ...prLoopSetup(o.image, loop.engineSetup),
          ...enter,
          ...beforeScript,
          ...(p.setup ?? []),
          p.command,
          ...(p.phase === "apply" ? o.extraScript : []),
        ]
      : [
          ...starts[p.phase],
          ...trade,
          ...modelKeys,
          ...(p.phase === "check" ? [pullRequestFetch("gitlab")] : p.phase === "apply" ? [head] : [head, APPLY_HEAD_FETCH]),
          ...enter,
          ...beforeScript,
          p.command,
          ...(p.phase === "apply" ? o.extraScript : []),
        ];
    return [{
      name: o.named(p.jobName),
      bare: p.jobName,
      needs: needs[p.phase].map((n) => o.named(PR_APPLY_PHASE_JOBS[n])),
      job: {
        stage: o.stage,
        image: o.image,
        ...(needs[p.phase].length > 0 ? { needs: needs[p.phase].map((n) => ({ job: o.named(PR_APPLY_PHASE_JOBS[n]), artifacts: true })) } : {}),
        // #4552: on the repo grain every apply of the repository shares one resource group.
        ...(p.phase === "apply" ? { resource_group: loop.lockGrain === "repo" ? REPO_APPLY_GROUP : prApplyGroup(env, member?.name) } : {}),
        // The gate reports a plan job that failed, and the record an apply that did.
        rules: [{ if: o.rule, ...(p.phase === "gate" || p.phase === "record" ? { when: "always" } : {}) }],
        ...environment,
        ...idTokens(spec),
        variables: { ...p.env, ...tradeVars(spec) },
        script,
        ...(p.phase === "apply" && p.runsChange ? cache("pull-push") : {}),
        artifacts: p.phase === "check" ? { reports: { dotenv: `${dirOf("check")}/vars.env` } } : { when: "always", paths: paths[p.phase] },
      },
    }];
  });
}

/** A loop's jobs as its file holds them: each of the target branch in an environment, and what starts the apply's machine in the apply job alone. */
export function placedGitlabJobs(entries: ReadonlyArray<readonly [string, unknown]>, loop: Pick<PrLoop, "words" | "applyBeforeMerge" | "applyRuntime">, named: (job: string) => string): Array<readonly [string, unknown]> {
  const product = pipelineProduct({ words: loop.words });
  const starting = new Map(loop.applyBeforeMerge && loop.applyRuntime ? [[named(PR_APPLY_PHASE_JOBS.apply), startCredentialNames(loop.applyRuntime.variables)] as const] : []);
  return withGitlabStartCredentials(withGitlabForgeEnvironment(entries, product), product, starting);
}

/** The rule of the action job (#5709): a pipeline of `branch` started with a member and an action, by the note poll or a person. */
export function gitlabActionRule(branch: string): string {
  return `$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $${PRODUCT_ACTION_ENV.member} && $${PRODUCT_ACTION_ENV.action} && $CI_COMMIT_BRANCH == ${branch}`;
}

/** The action job (#4654, #5709), at the target branch's commit under the action's gated request. One action of a pipeline at a time. */
export function gitlabActionJob(action: PrActionJob, o: { env: string; image: string; beforeScript: string[]; loop: PrLoop; member?: GenerateGitlabOptions["member"]; rule: string }): Record<string, unknown> {
  const { loop } = o;
  const spec = applyStage("gitlab", loop.identity?.apply).cloud;
  return {
    stage: action.jobName,
    image: o.image,
    resource_group: `chant-action-${o.env}${o.member ? `-${o.member.name}` : ""}`,
    rules: [{ if: o.rule }],
    ...idTokens(spec),
    variables: { ...prLoopPassedEnv("gitlab", loop), ...action.env, ...tradeVars(spec) },
    script: [...(spec ? gitlabTradeLines() : []), ...prLoopSetup(o.image, loop.engineSetup), ...o.beforeScript, ...action.script.split("\n")],
  };
}

/**
 * The rule of the apply before merge (#4301, ws-106): a pipeline of `branch`
 * that a person started from the UI, the API or a trigger with
 * `CHANT_APPLY_PR` set to the merge request's iid. GitLab builds a merge
 * request's own pipeline from its own files, so the apply runs in one of the
 * target branch's. The variable only names the merge request; `pr-apply
 * --before-merge` reads the rest from GitLab.
 */
export function gitlabApplyPrRule(branch: string): string {
  return `$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $${GITLAB_APPLY_PR_VAR} =~ /^[0-9]+$/ && $CI_COMMIT_BRANCH == ${branch}`;
}

/** The stage a pull request environment's jobs run in (#4298). */
export const PR_ENV_STAGE = "env";

/** The rule of a scheduled pipeline, which runs `env-sweep` (#4298). */
export const GITLAB_SCHEDULE_RULE = '$CI_PIPELINE_SOURCE == "schedule"';

/**
 * A pull request environment's jobs on GitLab (#4298). `env-up` runs in the
 * merge request pipeline and runs the change's code, so its script drops the
 * forge tokens first, as the plan job's does (#4295), and it keeps its report
 * and record as the artifact. `env-post`, at the target branch's commit,
 * keeps the record on chant/lifecycle and posts the note. `env-up` starts a
 * GitLab environment `pr-<iid>` whose stop job is `env-down`, so the
 * environment's Stop button tears it down, at the target branch's commit.
 * GitLab starts no pipeline when a
 * merge request closes, so `env-sweep`, from a pipeline schedule, is what
 * tears down a closed merge request's environment unattended, as it does one
 * whose TTL passed.
 *
 * `env-plan` and `env-check` come before `env-up`: the merge request's code
 * plans with the plan identity, and the check, at the target branch's commit
 * with no cloud identity, answers whether a person approved that head with
 * that plan. A failed check leaves `env-up` skipped, so running it again
 * after the approval starts `env-up`, and then `env-record`, which keeps the
 * record and posts the note the apply ended in. `env-up` may fail without
 * stopping the pipeline there, so `env-record` always follows it and is what
 * turns red.
 */
export function prEnvGitlabJobs(
  image: string,
  beforeScript: string[],
  extraScript: string[],
  enter: string[],
  loop: NonNullable<GenerateGitlabOptions["prLoop"]>,
  member: GenerateGitlabOptions["member"],
  named: (job: string) => string,
  onMergeRequest: string,
  /** The product's own note poll schedule (`noteCommandsJob.schedule`). Default chant's. */
  noteSchedule?: { variable: string; value: string },
): { jobs: Record<string, unknown>; listed: GeneratedJob[] } {
  const byName = new Map(prEnvJobs("gitlab", loop, member?.name).map((j) => [j.jobName, j]));
  const [up, post, down, sweep] = (["env-up", PR_ENV_POST_JOB, "env-down", "env-sweep"] as const).map((n) => byName.get(n)!) as [PrEnvJob, PrEnvJob, PrEnvJob, PrEnvJob];
  // Both or neither: the plan-then-apply split.
  const plan = byName.get(PR_ENV_PLAN_JOB);
  const check = byName.get(PR_ENV_CHECK_JOB);
  const split = plan !== undefined && check !== undefined;
  const reportPath = member ? memberRepoPath(member, PR_ENV_REPORT_DIR) : PR_ENV_REPORT_DIR;
  const environment = "pr-$CI_MERGE_REQUEST_IID";
  const group = `chant-pr-env-${member ? `${member.name}-` : ""}$CI_MERGE_REQUEST_IID`;
  const script = (j: typeof up): string[] => [...prLoopSetup(image, loop.engineSetup), ...enter, ...beforeScript, ...(j.build ?? []), j.command, ...extraScript];
  const artifacts = { when: "always", paths: [reportPath] };
  // #4330: env-up, env-down and env-sweep trade the job's OIDC token for the pull request environments' identity first.
  const identity = applyStage("gitlab", loop.prEnvIdentity, { review: true }).cloud;
  const trading = identity ? { id_tokens: gitlabTradeIdTokens(identity) } : {};
  const tradeVars: Record<string, string> = identity ? { [TRADE_SPEC_ENV]: JSON.stringify(identity) } : {};
  const baseCheckout = 'git checkout --quiet --detach "$BASE_SHA"';
  const approvedFile = member ? memberRepoPath(member, PR_ENV_APPROVED_FILE) : PR_ENV_APPROVED_FILE;
  // An empty plan passes the check and starts no apply. The line comes before the trade and before any of the change's code.
  const onlyApproved = (what: string): string => `if [ "$${PR_ENV_APPROVED_VAR}" != "true" ]; then echo "${what}"; exit 0; fi`;
  const planIdentity = loop.prEnvPlanIdentity;
  const dropModelKeys = gitlabDropModelKeys(pipelineModelKeys(loop));
  return {
    jobs: {
      ...(split
        ? {
            [named(PR_ENV_PLAN_JOB)]: {
              stage: PR_ENV_STAGE,
              image,
              rules: [{ if: onMergeRequest }],
              resource_group: `chant-pr-env-plan-${member ? `${member.name}-` : ""}$CI_MERGE_REQUEST_IID`,
              ...idTokens(planIdentity),
              variables: { ...plan.env, ...(planIdentity ? { [TRADE_SPEC_ENV]: JSON.stringify(planIdentity) } : {}) },
              // The merge request's code runs here, so the forge tokens and the model keys go first, as in env-up.
              script: [...(planIdentity ? gitlabTradeLines(FORGE_TOKEN_VARS) : [GITLAB_DROP_JOB_TOKENS]), ...dropModelKeys, ...prLoopSetup(image, loop.engineSetup), ...enter, ...beforeScript, ...(plan.build ?? []), plan.command],
              artifacts,
            },
            [named(PR_ENV_CHECK_JOB)]: {
              stage: PR_ENV_STAGE,
              image,
              needs: [named(PR_ENV_PLAN_JOB)],
              rules: [{ if: onMergeRequest }],
              variables: check.env,
              script: [baseCheckout, ...enter, ...beforeScript, check.command],
              artifacts: { reports: { dotenv: approvedFile } },
            },
          }
        : {}),
      [named("env-up")]: {
        stage: PR_ENV_STAGE,
        image,
        ...(split ? { needs: [named(PR_ENV_CHECK_JOB)], allow_failure: true } : {}),
        rules: [{ if: onMergeRequest }],
        resource_group: group,
        environment: { name: environment, on_stop: named("env-down") },
        ...trading,
        variables: { ...up.env, ...tradeVars },
        // #4295: the merge request's code runs in this job, so the job's shell drops the forge tokens first.
        // #4330: with an identity, the trade runs before that, and the same unset drops the token variables too.
        script: [...(split ? [onlyApproved("no approved plan to apply")] : []), ...(identity ? gitlabTradeLines(FORGE_TOKEN_VARS) : [GITLAB_DROP_JOB_TOKENS]), ...dropModelKeys, ...script(up)],
        artifacts,
      },
      [named(PR_ENV_POST_JOB)]: {
        stage: PR_ENV_POST_STAGE,
        image,
        // With the split this one posts the plan and what it waits on, and env-record what the apply came to.
        needs: split ? [named(PR_ENV_PLAN_JOB), named(PR_ENV_CHECK_JOB)] : [named("env-up")],
        rules: [{ if: onMergeRequest, when: "always" }],
        variables: post.env,
        script: [baseCheckout, ...enter, ...beforeScript, post.command],
        artifacts,
      },
      ...(split
        ? {
            [named(PR_ENV_RECORD_JOB)]: {
              stage: PR_ENV_POST_STAGE,
              image,
              needs: [named(PR_ENV_CHECK_JOB), named("env-up")],
              rules: [{ if: onMergeRequest }],
              variables: post.env,
              // `--result success`: env-up ran, so a report it did not hand on is a failure.
              script: [onlyApproved("env-up applied nothing"), baseCheckout, ...enter, ...beforeScript, loop.prEnvironmentCommands?.post ? post.command : `${post.command} --result success`],
              artifacts,
            },
          }
        : {}),
      [named("env-down")]: {
        stage: PR_ENV_STAGE,
        image,
        rules: [{ if: onMergeRequest, when: "manual" }],
        allow_failure: true,
        resource_group: group,
        environment: { name: environment, action: "stop" },
        ...trading,
        variables: { ...down.env, BASE_SHA: "$CI_MERGE_REQUEST_DIFF_BASE_SHA", ...tradeVars },
        // The teardown holds the environments' identity, so the target branch's code runs it, as on GitHub and Forgejo.
        // The checkout comes before the trade: no file of the merge request is there once the job has the identity.
        script: [baseCheckout, ...(identity ? gitlabTradeLines() : []), ...script(down)],
        artifacts,
      },
      [named("env-sweep")]: {
        stage: PR_ENV_STAGE,
        image,
        // #4328: not in the plan notes' schedule, which runs far more often than a sweep needs.
        // With a note poll, not in its schedule either: that schedule's variables may hold the poll's team token.
        rules: [{ if: `${GITLAB_SCHEDULE_RULE} && $${GITLAB_PLAN_NOTES_VAR} != "1"${loop.noteCommands ? gitlabNotNotePoll(noteSchedule) : ""}` }],
        resource_group: `chant-pr-env-sweep${member ? `-${member.name}` : ""}`,
        ...trading,
        variables: { ...sweep.env, ...tradeVars },
        script: [...(identity ? gitlabTradeLines() : []), ...script(sweep)],
        artifacts,
      },
    },
    listed: [
      ...(split
        ? [
            { jobName: named(PR_ENV_PLAN_JOB), component: "merge request environment plan", stage: PR_ENV_STAGE, needs: [] },
            { jobName: named(PR_ENV_CHECK_JOB), component: "merge request environment approval", stage: PR_ENV_STAGE, needs: [named(PR_ENV_PLAN_JOB)] },
          ]
        : []),
      { jobName: named("env-up"), component: "merge request environment", stage: PR_ENV_STAGE, needs: split ? [named(PR_ENV_CHECK_JOB)] : [] },
      { jobName: named(PR_ENV_POST_JOB), component: "merge request environment note", stage: PR_ENV_POST_STAGE, needs: split ? [named(PR_ENV_PLAN_JOB), named(PR_ENV_CHECK_JOB)] : [named("env-up")] },
      ...(split ? [{ jobName: named(PR_ENV_RECORD_JOB), component: "merge request environment record", stage: PR_ENV_POST_STAGE, needs: [named(PR_ENV_CHECK_JOB), named("env-up")] }] : []),
      { jobName: named("env-down"), component: "merge request environment teardown", stage: PR_ENV_STAGE, needs: [] },
      { jobName: named("env-sweep"), component: "merge request environment sweep", stage: PR_ENV_STAGE, needs: [] },
    ],
  };
}

/** The job that keeps an environment's record once `env-up` ran, when `env-post` posted the plan before it. */
export const PR_ENV_RECORD_JOB = "env-record";

/** The stage the post job runs in, after `env-up` (#4295). */
export const PR_ENV_POST_STAGE = "env-post";
