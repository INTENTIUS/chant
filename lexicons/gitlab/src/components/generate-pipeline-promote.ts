/**
 * A delivery pipeline's promote jobs → GitLab CI file (#5324).
 *
 * One file, `<pipeline>-promote.gitlab-ci.yml`, with a job `promote-<stage>`
 * per stage after the first. A person starts a pipeline from the web with
 * `CHANT_PROMOTE_STAGE` and `CHANT_PROMOTE_RELEASE` set, and the job whose
 * stage matches runs `<bin> components promote --to <stage> --release
 * "$CHANT_PROMOTE_RELEASE"`. Each job fetches the full history and runs one
 * at a time per stage through its resource group.
 *
 * With `recheck` (#5326) each stage also gets `recheck-<stage>`, which runs
 * on a scheduled pipeline (`$CI_PIPELINE_SOURCE == "schedule"`; the schedule
 * is the project's pipeline schedule, set to `recheck`'s cron line) and runs
 * `<bin> components promote --to <stage> --pending`. The note poll's
 * schedule starts none of them, nor the control dispatch.
 *
 * With `agentFacts` (#5339) each promote and recheck job's variables also
 * hold `CHANT_AGENT_FACTS=verify-failed` and the relay key, so a failed
 * verify step or a soak check that starts failing records a fact for the
 * verify-failed agent. The agent steps' job below holds neither.
 *
 * With `control` (#5677) the first stage's promote and recheck jobs keep the
 * waves' outcomes as artifacts, and a `control-dispatch` job after them tells
 * the control repo how the waves ended, at the commit the release was cut
 * from. Every other job drops the control repo's token variables first.
 *
 * A stage's `forgeReads` (#5677) changes nothing here: a job reads the merge
 * request's approvals and the drift issue with the `CHANT_FORGE_TOKEN` CI/CD
 * variable, a token with `read_api`. With `reviewRead` the jobs that settle a
 * gate read the merge request's review with the CI/CD variable it names, as
 * `CHANT_REVIEW_TOKEN`, and the agent steps' job drops that variable.
 *
 * A stage with `idTokens` (#5427) declares them in the promote job's
 * `id_tokens:`, beside the trade's when the stage has a `cloud`, so the
 * command requests a token with no trade.
 *
 * A stage with agent steps (#5358) gets a job `agent-<stage>` before its
 * promote. It fetches `chant/lifecycle` while the remote holds the job
 * token, sets the remote back to a plain URL, drops every forge token, and
 * runs `<bin> pipeline agent run` with the model keys alone; its answers are
 * kept as the job's artifacts however it ends. The promote job takes them,
 * runs when a step failed too, and runs `<bin> pipeline agent record`
 * before it promotes, so a failed step is recorded with its reason and the
 * promote holds on it.
 *
 * A stage whose `waves` apply on an op runtime is promoted by a chain of
 * jobs. `promote-<stage>` and `recheck-<stage>` decide with the plan identity
 * and keep the promotion file, the wave jobs plan, wait for approvals and
 * start the machines, and `promote-<stage>-finish` writes the stage log. A
 * job that starts a machine holds the runtime's start credentials alone,
 * beside the job token that pushes the ledger, in an environment no other job
 * names ({@link gitlabStartEnvironment}).
 */

import { assertGitlabEnvironment, assertRunnerLabels, CI_IMAGE, environmentDoc, GITLAB_FULL_HISTORY, gitlabIdTokensDoc, gitlabTags, idTokensProblem } from "@intentius/chant/ci-jobs";
import { opWaveBinArgv, opWaveJobTimeout, opWaveOutcomeDir, opWaveReleaseCommitPath, opWavesControlTarget, opWavesOutcomeCommand } from "@intentius/chant/op/op-waves";
import { assertPromoteJobNames, promoteChain, promoteJobFlags, type PromoteChain } from "@intentius/chant/pipeline/promote-chain";
import { CONTROL_DISPATCH_JOB, CONTROL_OUTCOME_VAR, CONTROL_TOKEN_VARS, controlDispatchJob } from "@intentius/chant/control/dispatch";
import type { PipelinePromoteInput } from "@intentius/chant/lexicon";
import { gitlabAccess, gitlabModelEnvironment, withGitlabForgeEnvironment, withGitlabStartCredentials } from "@intentius/chant/ci-gitlab-secrets";
import { pipelineProduct } from "@intentius/chant/ci-product-words";
import { emitGitlabFile } from "./ci-jobs";
import { gitlabRecheckRule } from "./workflow-rules";
import { applyEnvironmentName, applyStage, startCredentialNames } from "@intentius/chant/ci-apply-stage";
import { gitlabTradeIdTokens, gitlabTradeLines, TRADE_SPEC_ENV, type CloudTradeSpec } from "@intentius/chant/ci-identity";
import { opWavesAgentFactsEnv } from "@intentius/chant/ci-agent-triggers";
import { GITLAB_DROP_JOB_TOKENS } from "@intentius/chant/ci-handover";
import { reviewReadEnv } from "@intentius/chant/ci-review-read";

const STAGE_NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** The ledger branch, fetched while the remote still holds the job token (#5358). */
const LEDGER_FETCH = "git fetch -q --no-tags origin '+refs/heads/chant/lifecycle:refs/heads/chant/lifecycle' 2>/dev/null || true";
/** The remote without the job token in its URL. */
const PLAIN_REMOTE = 'git remote set-url origin "$CI_SERVER_URL/$CI_PROJECT_PATH.git"';

/** Where a stage's agent answers are written and taken back (#5358), `chant pipeline agent`'s default. */
export function gitlabAgentStepsDir(stage: string): string {
  return `.chant/agent-steps/${stage}`;
}

/** What a deciding job keeps for the jobs after it: the promotion file and the stage's rendered spec. */
function promotionArtifacts(chain: PromoteChain): Record<string, unknown> {
  return { artifacts: { when: "always", paths: [chain.outcomeDir, chain.specFile], expire_in: "7 days" } };
}

/** Render a pipeline's promote jobs as one GitLab CI file, `<pipeline>-promote.gitlab-ci.yml`. */
export function generateGitlabPipelinePromote(input: PipelinePromoteInput): Array<{ name: string; yaml: string }> {
  const subject = `Pipeline "${input.pipeline}" promote`;
  if (input.stages.length === 0) throw new Error(`${subject} has no stages; a promote needs at least one stage after the first.`);
  assertRunnerLabels(subject, "runner", input.runner, "GitLab");
  const seen = new Set<string>();
  for (const stage of input.stages) {
    if (!STAGE_NAME.test(stage.name)) throw new Error(`${subject}: stage ${JSON.stringify(stage.name)} is not a valid name; use lowercase letters, digits, "-" and "_".`);
    if (seen.has(stage.name)) throw new Error(`${subject}: stage "${stage.name}" is listed twice.`);
    seen.add(stage.name);
    assertRunnerLabels(subject, `stage "${stage.name}" runner`, stage.runner, "GitLab");
    if (stage.environment) assertGitlabEnvironment(`${input.pipeline}/${stage.name}`, stage.environment);
    const tokens = stage.idTokens !== undefined ? idTokensProblem(`stage "${stage.name}" idTokens`, stage.idTokens) : undefined;
    if (tokens) throw new Error(`${subject}: ${tokens}`);
    const clash = stage.cloud && stage.idTokens ? Object.keys(stage.idTokens).find((name) => name in gitlabTradeIdTokens(stage.cloud!)) : undefined;
    if (clash) throw new Error(`${subject}: stage "${stage.name}" idTokens names ${clash}, which chant declares for the stage's cloud trade already.`);
  }
  const timeout = opWaveJobTimeout(input.jobTimeoutMinutes);
  const control = input.control;
  const bin = opWaveBinArgv(input.bin).join(" ");
  const product = pipelineProduct({ ...(control?.words ? { words: control.words } : {}), bin });
  const tags = gitlabTags(input.runner);
  // #5425: the product's image and install lines, as the wave jobs take them.
  const image = input.image ?? CI_IMAGE;
  const install = input.beforeScript ?? [];
  // #5339: with agentFacts, a failed verify or a soak check that starts failing records a fact for the verify-failed agent.
  const facts = input.agentFacts ? (opWavesAgentFactsEnv("gitlab", { ...input.agentFacts, triggers: ["verify-failed"] }) ?? {}) : {};
  const target = control ? opWavesControlTarget(control.settings) : undefined;
  const dropControl = target ? [`unset ${[...new Set([...CONTROL_TOKEN_VARS, target.tokenSecret, target.readTokenSecret])].join(" ")}`] : [];
  const outcomes = control ? { artifacts: { when: "always", paths: [opWaveOutcomeDir({ name: control.waves }), control.specFile], expire_in: "7 days" } } : {};
  /** The jobs that start a machine, each with the variables that start it. */
  const starting = new Map<string, readonly string[]>();
  /** A stage's trade: with waves on a runtime its job decides, with the plan identity; else it applies. */
  const stageCloud = (stage: PipelinePromoteInput["stages"][number]): CloudTradeSpec | undefined => (stage.waves ? stage.cloud : applyStage("gitlab", stage.cloud).cloud);
  const job = (stage: PipelinePromoteInput["stages"][number], rule: string, command: string, after: { job: string; record: string } | undefined = undefined) => ({
    ...(after ? { needs: [{ job: after.job, artifacts: true }] } : {}),
    image,
    ...(stage.runner ? { tags: gitlabTags(stage.runner) } : tags ? { tags } : {}),
    timeout: `${timeout.minutes} minutes`,
    ...(stage.environment ? { environment: environmentDoc(stage.environment) } : {}),
    resource_group: `${input.pipeline}-promote-${stage.name}`,
    // #5348: the stage's own identity and its config and secret set; #5427: the tokens its command requests itself, with or without a trade.
    ...(stage.cloud || stage.idTokens ? { id_tokens: { ...(stage.cloud ? gitlabTradeIdTokens(stageCloud(stage)!) : {}), ...(gitlabIdTokensDoc(stage.idTokens) ?? {}) } } : {}),
    variables: { ...GITLAB_FULL_HISTORY, ...(stage.variables ?? {}), ...reviewReadEnv(stage.reviewRead, "gitlab"), ...(stage.cloud ? { [TRADE_SPEC_ENV]: JSON.stringify(stageCloud(stage)) } : {}), ...facts },
    // With agent steps, the promote runs when a step failed too, so it records why and holds.
    rules: [{ if: rule, ...(after ? { when: "always" } : {}) }],
    script: [...dropControl, ...(stage.cloud ? gitlabTradeLines() : []), ...install, ...(stage.setup ?? []), ...(after ? [after.record] : []), command],
    ...(stage.waves ? promotionArtifacts(promoteChain(input, stage)!) : control?.stage === stage.name ? outcomes : {}),
  });
  /**
   * The jobs after a stage's deciding job, when its waves apply on an op
   * runtime. Each runs once the jobs it needs succeeded, and the finish job
   * however they ended; with no promotion file, no release entered the stage
   * and each ends at once. GitLab hands a needed job's artifacts on by itself.
   */
  const chainEntries = (stage: PipelinePromoteInput["stages"][number], chain: PromoteChain): Array<readonly [string, unknown]> => {
    const deciding = [`promote-${stage.name}`, ...(input.recheck ? [`recheck-${stage.name}`] : [])].map((job) => ({ job, artifacts: true, optional: true }));
    const guard = `if [ ! -f ${chain.promotionFile} ]; then echo "no release entered ${stage.name} in this pipeline"; exit 0; fi`;
    const rules = (when?: string) => [rule(stage.name), ...(input.recheck ? [onRecheck] : [])].map((line) => ({ if: line, ...(when ? { when } : {}) }));
    const group = { resource_group: `${input.pipeline}-promote-${stage.name}` };
    const tokens = (cloud: CloudTradeSpec | undefined, idTokens: Record<string, string> | undefined) =>
      cloud || idTokens ? { id_tokens: { ...(cloud ? gitlabTradeIdTokens(cloud) : {}), ...(gitlabIdTokensDoc(idTokens) ?? {}) } } : {};
    const waves = chain.jobs.map((job, i): readonly [string, unknown] => {
      if (job.environment) assertGitlabEnvironment(`${input.pipeline}/${stage.name}`, job.environment);
      assertRunnerLabels(subject, `job "${job.name}" runner`, job.runner, "GitLab");
      const earlier = chain.jobs.slice(0, i).filter((j) => j.name === job.decidedBy || (j.kind !== "decide" && j.wave < job.wave));
      const own = gitlabTags(job.runner);
      const traded = job.kind === "decide" ? job.cloud : applyStage("gitlab", job.cloud).cloud;
      const environment = job.onRuntime ? gitlabAccess(gitlabStartEnvironment(product, job.environment?.name)) : job.environment ? { environment: environmentDoc(job.environment) } : {};
      if (job.onRuntime) starting.set(job.name, startCredentialNames(job.variables));
      return [
        job.name,
        {
          needs: [...deciding, ...earlier.map((j) => ({ job: j.name, artifacts: true }))],
          image,
          ...(own ? { tags: own } : {}),
          timeout: `${timeout.minutes} minutes`,
          ...environment,
          // The applying jobs of one wave run side by side.
          ...(job.kind === "share" ? {} : group),
          ...tokens(traded, job.idTokens),
          variables: { ...GITLAB_FULL_HISTORY, ...job.variables, ...reviewReadEnv(job.reviewRead, "gitlab"), ...(traded ? { [TRADE_SPEC_ENV]: JSON.stringify(traded) } : {}) },
          rules: rules(),
          script: [...dropControl, guard, ...(job.cloud ? gitlabTradeLines() : []), ...install, ...job.setup, job.command],
          artifacts: { when: "always", paths: [...(job.kind === "decide" ? [job.record!] : []), job.outcome], expire_in: "7 days" },
        },
      ];
    });
    // Artifacts are read with the stage's own credentials; the stage log takes the job token alone.
    const { publishes } = chain.finish;
    const cloud = publishes ? stage.cloud : undefined;
    const own = gitlabTags(stage.runner ?? input.runner);
    return [
      ...waves,
      [
        chain.finish.name,
        {
          needs: [...deciding, ...chain.finish.needs.map((name) => ({ job: name, artifacts: true }))],
          image,
          ...(own ? { tags: own } : {}),
          timeout: `${timeout.minutes} minutes`,
          ...(publishes && stage.environment ? { environment: environmentDoc(stage.environment) } : {}),
          ...group,
          ...tokens(cloud, publishes ? stage.idTokens : undefined),
          variables: { ...GITLAB_FULL_HISTORY, ...(publishes ? stage.variables : {}), ...(cloud ? { [TRADE_SPEC_ENV]: JSON.stringify(cloud) } : {}) },
          rules: rules("always"),
          script: [...dropControl, guard, ...(cloud ? gitlabTradeLines() : []), ...install, ...(publishes ? (stage.setup ?? []) : []), chain.finish.command],
          ...(control?.stage === stage.name ? outcomes : {}),
        },
      ],
    ];
  };
  const rule = (stage: string) => `$CI_PIPELINE_SOURCE == "web" && $CHANT_PROMOTE_STAGE == "${stage}"`;
  // A schedule that names another job runs that job alone: its variables, such as the note poll's team token, would reach these jobs.
  const onRecheck = gitlabRecheckRule(input.noteSchedule, input.recheckSchedule);
  const entries: Array<readonly [string, unknown]> = input.stages.flatMap((stage): Array<readonly [string, unknown]> => {
    const agent = stage.agentSteps;
    const dir = gitlabAgentStepsDir(stage.name);
    const agentJob = `agent-${stage.name}`;
    // #5358: the agent steps' job, which holds no forge token, before the promote.
    const agentEntry: ReadonlyArray<readonly [string, unknown]> = agent
      ? [
          [
            agentJob,
            {
              image,
              ...(tags ? { tags } : {}),
              timeout: `${timeout.minutes} minutes`,
              // The steps' commands read a model's key.
              ...gitlabAccess(gitlabModelEnvironment(product)),
              variables: { ...GITLAB_FULL_HISTORY },
              rules: [{ if: rule(stage.name) }],
              script: [...dropControl, LEDGER_FETCH, PLAIN_REMOTE, GITLAB_DROP_JOB_TOKENS, ...(stage.reviewRead?.tokenSecret ? [`unset ${stage.reviewRead.tokenSecret}`] : []), ...install, `${bin} pipeline agent run --stage ${stage.name} --release "$CHANT_PROMOTE_RELEASE" --output ${dir}`],
              artifacts: { when: "always", paths: [dir], expire_in: "7 days" },
            },
          ],
        ]
      : [];
    const after = agent ? { job: agentJob, record: `${bin} pipeline agent record --stage ${stage.name} --release "$CHANT_PROMOTE_RELEASE" --from ${dir}` } : undefined;
    return [
      ...agentEntry,
      [`promote-${stage.name}`, job(stage, rule(stage.name), `${bin} components promote --to ${stage.name} --release "$CHANT_PROMOTE_RELEASE" ${promoteJobFlags(input, stage)}`, after)],
      // #5326: the promotion a soak holds, tried again on a scheduled pipeline, in the stage's resource group.
      ...(input.recheck ? [[`recheck-${stage.name}`, job(stage, onRecheck, `${bin} components promote --to ${stage.name} --pending ${promoteJobFlags(input, stage)}`)] as const] : []),
      // A stage on an op runtime: the jobs above decide, and these apply and finish.
      ...(stage.waves ? chainEntries(stage, promoteChain(input, stage)!) : []),
    ];
  });
  if (input.stages.some((s) => s.waves)) assertPromoteJobNames(input.pipeline, entries.map(([name]) => name));
  if (control && target) {
    const { settings } = control;
    const commitFile = opWaveReleaseCommitPath({ name: control.waves });
    const dispatch = controlDispatchJob("gitlab", target, `$(cat ${commitFile})`, {
      ...(control.words ? { words: control.words } : {}),
      ...(settings.sentCheck ? { sentCheck: settings.sentCheck } : {}),
      ...(settings.markSent ? { markSent: settings.markSent } : {}),
      outcome: true,
    });
    entries.push([
      CONTROL_DISPATCH_JOB,
      {
        // A first stage on an op runtime ends in its finish job, which keeps the outcomes of all its wave jobs.
        needs: (input.stages.some((s) => s.name === control.stage && s.waves) ? [`promote-${control.stage}-finish`] : [`promote-${control.stage}`, ...(input.recheck ? [`recheck-${control.stage}`] : [])]).map((name) => ({ job: name, artifacts: true, optional: true })),
        image,
        ...(tags ? { tags } : {}),
        variables: { ...GITLAB_FULL_HISTORY },
        // A promote that failed or waits is an outcome the control repo is told about.
        rules: [{ if: rule(control.stage), when: "always" }, ...(input.recheck ? [{ if: onRecheck, when: "always" }] : [])],
        // The install lines and the outcome run in a subshell without the control token, and only the outcome reaches stdout.
        script: [
          `if [ ! -f ${commitFile} ]; then echo "the promote ran no wave, so the control repo is told nothing"; exit 0; fi`,
          ['outcome="$(', ...dropControl, "{ :", ...install, "} 1>&2", opWavesOutcomeCommand(control.specFile, input.bin).join(" "), ')" || exit 1'].join("\n"),
          `export ${CONTROL_OUTCOME_VAR}="$outcome"`,
          ...Object.entries(dispatch.env).map(([k, v]) => `export ${k}="${v}"`),
          `bash <<'CONTROL_DISPATCH' || exit $?\n${dispatch.script}\nCONTROL_DISPATCH`,
        ],
      },
    ]);
  }
  const header = [
    `# chant promote for "${input.pipeline}": start a pipeline from the web with CHANT_PROMOTE_STAGE`,
    "# (one of " + input.stages.map((s) => s.name).join(", ") + ") and CHANT_PROMOTE_RELEASE (the release's label or digest).",
    ...(input.recheck ? [`# A pipeline schedule with the cron line "${input.recheck.schedule}" runs the recheck jobs; each promotes the release a soak holds.`] : []),
  ];
  return [{ name: `${input.pipeline}-promote.gitlab-ci.yml`, yaml: emitGitlabFile(withGitlabStartCredentials(withGitlabForgeEnvironment(entries, product), product, starting), header) }];
}

/**
 * The environment of a promote job that starts a machine. The stage's own is
 * on the jobs that decide and finish, which read the stage's variables, and
 * GitLab hands an environment's variables to every job that names it. So the
 * starting job names `<environment>-apply`, or `<product>-apply` for a stage
 * with none.
 */
export function gitlabStartEnvironment(product: string, stage: string | undefined): string {
  return stage === undefined ? applyEnvironmentName(product) : `${stage}-apply`;
}
