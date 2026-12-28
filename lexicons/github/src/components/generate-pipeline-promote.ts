/**
 * A delivery pipeline's promote jobs → GitHub Actions workflow (#5324).
 *
 * One workflow, `<pipeline>-promote.yml`, started by hand with the stage and
 * the release. It holds one job per stage after the first, `promote-<stage>`,
 * and the job whose stage matches the input runs
 * `<bin> components promote --to <stage> --release <release>`. The release
 * reaches the command through an environment variable, never through the
 * script text. The job checks out the full history and the workflow asks for
 * `contents: write`, because the promote pushes its records to
 * `chant/lifecycle`. A stage with a cloud identity (#5348) trades the
 * job's OIDC token for it before the checkout, and the stage's config and
 * secret set reaches the promote's step as variables, with the lines that
 * read the stage's store secrets before the command. A stage with
 * `idTokens` (#5427) gets `id-token: write` with or without a trade, and its
 * promote's step holds each token's audience as `<variable>_AUDIENCE` and
 * keeps the token request variables, so its command requests the token
 * itself. The forgejo generator reuses {@link buildGithubPromoteDoc}.
 *
 * A stage with `forgeReads` (#5677), whose waves read a pull request's
 * review or author or whose soak reads the drift issue, gets the job's token
 * as `GITHUB_TOKEN` in the promote's step, and the job asks for those scopes
 * with `read`. A variable of the stage's own set of that name is kept. A
 * stage with `reviewRead` also gets the review's token and author, in the
 * jobs that settle a gate.
 *
 * With `recheck` (#5326) the workflow also runs on that schedule, and each
 * stage gets a `recheck-<stage>` job, with the same identity, set and
 * environment, that runs `<bin> components promote --to <stage> --pending`:
 * the promotion a soak holds, tried again.
 *
 * With `agentFacts` (#5339) each promote and recheck step also holds
 * `CHANT_AGENT_FACTS=verify-failed` and the relay key, so a failed verify
 * step or a soak check that starts failing records a fact for the
 * verify-failed agent.
 *
 * With `control` (#5677) the first stage's promote and recheck jobs keep the
 * waves' outcomes, and a `control-dispatch` job after them tells the control
 * repo how the waves ended, at the commit the release was cut from. The
 * control repo's token reaches that job's last step alone.
 *
 * A stage with agent steps (#5358) gets a job `agent-<stage>` before its
 * promote. It asks for `contents: read` alone, and the job token reaches its
 * checkout step only, which fetches the commit and `chant/lifecycle`. The
 * step that runs `<bin> pipeline agent run` drops every forge token first,
 * holds the model keys alone, and hands its answers on through the job's
 * outputs however it ends. The promote job takes them and runs `<bin>
 * pipeline agent record` before it promotes, so a failed step is recorded
 * with its reason and the promote holds on it. Forgejo's runner ignores
 * `permissions:`; there the dropped tokens keep the step read-only.
 *
 * A stage whose `waves` apply on an op runtime is promoted by a chain of
 * jobs ({@link githubPromoteChain}). `promote-<stage>` and `recheck-<stage>`
 * decide with the plan identity and keep the promotion file, the wave jobs
 * plan, wait for approvals and start the machines, and `promote-<stage>-finish`
 * writes the stage log. A job that starts a machine holds the runtime's start
 * credentials alone, beside the job token that pushes the ledger.
 */

import { dirname } from "node:path/posix";
import { opWaveBinArgv, opWaveJobTimeout, opWaveOutcomeDir, opWaveReleaseCommitPath, opWavesControlTarget, opWavesOutcomeCommand } from "@intentius/chant/op/op-waves";
import { assertPromoteJobNames, promoteChain, promoteJobFlags, type PromoteChain, type PromoteChainJob } from "@intentius/chant/pipeline/promote-chain";
import { CONTROL_DISPATCH_JOB, CONTROL_OUTCOME_VAR, controlDispatchJob } from "@intentius/chant/control/dispatch";
import type { PipelinePromoteControl, PipelinePromoteInput } from "@intentius/chant/lexicon";
import { assertEnvironment, CI_IMAGE, environmentDoc, GITHUB_JOB_TOKEN, githubRunsOn, githubSecret, idTokenAudienceEnv, idTokensProblem } from "@intentius/chant/ci-jobs";
import { CHECKOUT_TOKEN_ENV, checkoutScript, dropJobTokens, handoverOutputs, handoverTrap, takeOverScript } from "@intentius/chant/ci-handover";
import { checkoutStep, concurrency, DOWNLOAD_ARTIFACT, downloadArtifactStep, jobTokenEnv, keepRecordStep, runSteps } from "./ci-jobs";
import { OIDC_REQUEST_VARS, TRADE_SPEC_ENV, tradeLine, type CloudTradeSpec } from "@intentius/chant/ci-identity";
import { emitOpPipelineYAML, type GithubOpPipelineDoc } from "./generate-op-pipeline";
import { applyStage } from "@intentius/chant/ci-apply-stage";
import { pipelineProduct } from "@intentius/chant/ci-product-words";
import { opWavesAgentFactsEnv } from "@intentius/chant/ci-agent-triggers";
import { reviewReadEnv } from "@intentius/chant/ci-review-read";

/** The env var a promote job reads the release from. */
export const PROMOTE_RELEASE_ENV = "CHANT_PROMOTE_RELEASE";

/** The step id the agent job's answers are handed on from (#5358). */
export const AGENT_STEPS_STEP_ID = "chant-agent-steps";

/** Where a stage's agent answers are written and taken back (#5358), `chant pipeline agent`'s default. */
export function agentStepsDir(stage: string): string {
  return `.chant/agent-steps/${stage}`;
}

/** The stage names a promote accepts: lowercase letters, digits, `-` and `_`. */
export const PROMOTE_STAGE_NAME = /^[a-z0-9][a-z0-9_-]*$/;

/** Check a promote input: at least one stage, each named by lowercase letters, digits, `-` and `_`, once. */
export function assertPipelinePromote(input: PipelinePromoteInput): void {
  const subject = `Pipeline "${input.pipeline}" promote`;
  if (input.stages.length === 0) throw new Error(`${subject} has no stages; a promote needs at least one stage after the first.`);
  const seen = new Set<string>();
  for (const stage of input.stages) {
    if (!PROMOTE_STAGE_NAME.test(stage.name)) {
      throw new Error(`${subject}: stage ${JSON.stringify(stage.name)} is not a valid name; use lowercase letters, digits, "-" and "_".`);
    }
    if (seen.has(stage.name)) throw new Error(`${subject}: stage "${stage.name}" is listed twice.`);
    seen.add(stage.name);
    const tokens = stage.idTokens !== undefined ? idTokensProblem(`stage "${stage.name}" idTokens`, stage.idTokens) : undefined;
    if (tokens) throw new Error(`${subject}: ${tokens}`);
  }
}

/** The workflow document, before emission. */
export function buildGithubPromoteDoc(input: PipelinePromoteInput, dialect: { forge?: "github" | "forgejo" } = {}): GithubOpPipelineDoc {
  assertPipelinePromote(input);
  const forge = dialect.forge ?? "github";
  // #5339: the verify-failed facts' variables, on the command step alone.
  const facts = input.agentFacts ? (opWavesAgentFactsEnv(forge, { ...input.agentFacts, triggers: ["verify-failed"] }) ?? {}) : {};
  const timeout = opWaveJobTimeout(input.jobTimeoutMinutes);
  const bin = opWaveBinArgv(input.bin).join(" ");
  // #5425: the product's image and install lines, as the wave jobs take them.
  const image = input.image ?? CI_IMAGE;
  const install = input.beforeScript ?? [];
  const jobsDoc: Record<string, unknown> = {};
  for (const stage of input.stages) {
    if (stage.environment) assertEnvironment(`${input.pipeline}/${stage.name}`, stage.environment);
    // #5348: the stage's own identity, traded for before the checkout, and its config and secret set.
    // With waves on a runtime this job decides, with the plan identity; else it applies.
    const stands = stage.waves ? { cloud: stage.cloud, environment: stage.environment } : applyStage(forge, stage.cloud, { product: pipelineProduct(input), ...(stage.environment ? { environment: stage.environment } : {}) });
    const cloud = stands.cloud;
    // #5427: the tokens the promote's command requests itself, with no trade; its step keeps the request variables.
    const idTokens = stage.idTokens;
    const oidc = cloud !== undefined || idTokens !== undefined;
    const reads = stage.forgeReads ?? [];
    const variables = { ...(reads.length > 0 ? jobTokenEnv() : {}), ...(stage.variables ?? {}), ...reviewReadEnv(stage.reviewRead, forge) };
    // #5358: the agent steps' answers are recorded, a failed step with its reason, before the promote reads them.
    const agent = stage.agentSteps;
    const agentJob = `agent-${stage.name}`;
    const dir = agentStepsDir(stage.name);
    // A stage on an op runtime: this job decides, and the chain's jobs apply and finish.
    const chain = promoteChain(input, stage);
    const flags = promoteJobFlags(input, stage);
    const job = (condition: string, step: string, command: string, own: Record<string, string>, answers = false) => ({
      ...(answers ? { needs: agentJob } : {}),
      if: condition,
      "runs-on": githubRunsOn(stage.runner ?? input.runner),
      ...(stands.environment ? { environment: environmentDoc(stands.environment) } : {}),
      ...(oidc || reads.length > 0 ? { permissions: { contents: "write", ...Object.fromEntries(reads.map((scope) => [scope, "read"])), ...(oidc ? { "id-token": "write" } : {}) } } : {}),
      "timeout-minutes": timeout.minutes,
      container: image,
      concurrency: concurrency(`${input.pipeline}-promote-${stage.name}`, false),
      ...(chain ? { outputs: { decided: `\${{ steps.${PROMOTE_STEP_ID}.outputs.decided }}` } } : {}),
      steps: [
        ...(cloud ? [{ name: "Trade the job's OIDC token for the stage's cloud identity", env: { [TRADE_SPEC_ENV]: JSON.stringify(cloud) }, run: tradeLine("$GITHUB_ENV", "github-env") }] : []),
        checkoutStep(true),
        ...(answers ? [{ name: `Take the answers of ${stage.name}'s agent steps`, run: takeOverScript(agentJob, dir, forge) }] : []),
        { ...(chain ? { id: PROMOTE_STEP_ID } : {}), name: step, ...(Object.keys({ ...variables, ...own, ...facts, ...idTokenAudienceEnv(idTokens) }).length > 0 ? { env: { ...variables, ...idTokenAudienceEnv(idTokens), ...own, ...facts } } : {}), run: [...(cloud && !idTokens ? [`unset ${OIDC_REQUEST_VARS.join(" ")}`] : []), ...install, ...(stage.setup ?? []), command, ...(chain ? [`if [ -f ${chain.promotionFile} ]; then echo "decided=true" >> "$GITHUB_OUTPUT"; fi`] : [])].join("\n") },
        ...(chain ? [keepRecordStep("Keep the promotion", promotionArtifact(stage.name), `${chain.outcomeDir}\n${chain.specFile}`)] : []),
        ...(!chain && input.control?.stage === stage.name ? [keepRecordStep("Keep the waves' outcomes", PROMOTE_OUTCOMES_ARTIFACT, `${opWaveOutcomeDir({ name: input.control.waves })}\n${input.control.specFile}`)] : []),
      ],
    });
    if (agent) {
      jobsDoc[agentJob] = {
        if: `\${{ inputs.stage == '${stage.name}' }}`,
        "runs-on": githubRunsOn(input.runner),
        permissions: { contents: "read" },
        "timeout-minutes": timeout.minutes,
        container: image,
        outputs: handoverOutputs(AGENT_STEPS_STEP_ID, forge),
        steps: [
          { name: "Check out the commit and the ledger", env: { [CHECKOUT_TOKEN_ENV]: GITHUB_JOB_TOKEN }, run: checkoutScript(true, true) },
          ...runSteps(install),
          {
            id: AGENT_STEPS_STEP_ID,
            name: `Run the agent steps of ${stage.name}`,
            // The model keys alone: every forge token is dropped before the command starts.
            env: { ...Object.fromEntries(agent.keyEnvs.map((k) => [k, githubSecret(k)])), [PROMOTE_RELEASE_ENV]: "${{ inputs.release }}" },
            run: [dropJobTokens("sh"), ...handoverTrap(dir, forge, { label: "chant-agent-steps" }), `${bin} pipeline agent run --stage ${stage.name} --release "$${PROMOTE_RELEASE_ENV}" --output ${dir}`].join("\n"),
          },
        ],
      };
    }
    const promote = `${bin} components promote --to ${stage.name} --release "$${PROMOTE_RELEASE_ENV}" ${flags}`;
    jobsDoc[`promote-${stage.name}`] = agent
      ? // With agent steps, the promote runs when a step failed too, so it records why and holds.
        job(
          `\${{ !cancelled() && inputs.stage == '${stage.name}' }}`,
          `Promote the release into ${stage.name}`,
          [`${bin} pipeline agent record --stage ${stage.name} --release "$${PROMOTE_RELEASE_ENV}" --from ${dir}`, promote].join("\n"),
          { [PROMOTE_RELEASE_ENV]: "${{ inputs.release }}" },
          true,
        )
      : job(`\${{ inputs.stage == '${stage.name}' }}`, `Promote the release into ${stage.name}`, promote, { [PROMOTE_RELEASE_ENV]: "${{ inputs.release }}" });
    // #5326: the promotion a soak holds, tried again on the schedule. It shares the stage's concurrency group, so it never runs beside a promote.
    if (input.recheck) {
      jobsDoc[`recheck-${stage.name}`] = job("${{ github.event_name == 'schedule' }}", `Promote the release a soak holds into ${stage.name}`, `${bin} components promote --to ${stage.name} --pending ${flags}`, {});
    }
    if (chain) {
      const entries = githubPromoteChain(input, stage, chain, { forge, image, install, minutes: timeout.minutes });
      assertPromoteJobNames(input.pipeline, [...Object.keys(jobsDoc), ...entries.map(([name]) => name), ...input.stages.slice(input.stages.indexOf(stage) + 1).map((s) => `promote-${s.name}`)]);
      Object.assign(jobsDoc, Object.fromEntries(entries));
    }
  }
  if (input.control) jobsDoc[CONTROL_DISPATCH_JOB] = promoteControlJob(input, input.control, image);
  return {
    name: `${input.pipeline} promote`,
    on: {
      ...(input.recheck ? { schedule: [{ cron: input.recheck.schedule }] } : {}),
      workflow_dispatch: {
        inputs: {
          stage: { description: "The stage the release is promoted into", required: true, type: "choice", options: input.stages.map((s) => s.name) },
          release: { description: "The release's label or digest", required: true, type: "string" },
        },
      },
    },
    permissions: { contents: "write" },
    jobsDoc,
  };
}

/** The step id a deciding job says through whether the release entered its stage. */
const PROMOTE_STEP_ID = "chant-promote";

/** The artifact a deciding job hands its promotion file on in. */
function promotionArtifact(stage: string): string {
  return `chant-promote-${stage}`;
}

/**
 * The jobs after a stage's deciding job, when its waves apply on an op
 * runtime. The first wave runs once the deciding job let a release through,
 * each later job once every job it needs succeeded, and the finish job
 * however they ended. Each takes the files it reads by artifact name, since
 * a scheduled run holds more than one stage's.
 */
function githubPromoteChain(input: PipelinePromoteInput, stage: PipelinePromoteInput["stages"][number], chain: PromoteChain, common: { forge: string; image: string; install: readonly string[]; minutes: number }): Array<[string, Record<string, unknown>]> {
  const root = dirname(chain.specFile);
  const deciding = [`promote-${stage.name}`, ...(input.recheck ? [`recheck-${stage.name}`] : [])];
  const decided = `(${deciding.map((d) => `needs.${d}.outputs.decided == 'true'`).join(" || ")})`;
  const outcomeOf = (job: PromoteChainJob) => `chant-${job.name}-outcome`;
  const decisionOf = (name: string) => `chant-${name}-decision`;
  const take = (name: string, artifact: string, path: string) => ({ ...downloadArtifactStep(name, artifact, path), "continue-on-error": true });
  const promotion = downloadArtifactStep("Download the promotion", promotionArtifact(stage.name), root);
  const outcomes = (jobs: readonly PromoteChainJob[]) => jobs.map((j) => take(`Download the outcome of ${j.name}`, outcomeOf(j), `${chain.outcomeDir}/${j.name}`));
  const trade = (cloud: CloudTradeSpec | undefined, whose: string) => (cloud ? [{ name: `Trade the job's OIDC token for ${whose} cloud identity`, env: { [TRADE_SPEC_ENV]: JSON.stringify(cloud) }, run: tradeLine("$GITHUB_ENV", "github-env") }] : []);
  const command = (cloud: CloudTradeSpec | undefined, idTokens: Record<string, string> | undefined, setup: readonly string[], line: string) =>
    [...(cloud && !idTokens ? [`unset ${OIDC_REQUEST_VARS.join(" ")}`] : []), ...common.install, ...setup, line].join("\n");
  const permissions = (oidc: boolean, reads: readonly string[] = []) => ({ contents: "write", ...Object.fromEntries(reads.map((scope) => [scope, "read"])), ...(oidc ? { "id-token": "write" } : {}) });

  const waves = chain.jobs.map((job, i): [string, Record<string, unknown>] => {
    const earlier = chain.jobs.slice(0, i).filter((j) => j.kind !== "decide" && j.wave < job.wave);
    const env = { ...(job.reads.length > 0 ? jobTokenEnv() : {}), ...job.variables, ...reviewReadEnv(job.reviewRead, "github"), ...idTokenAudienceEnv(job.idTokens) };
    if (job.environment) assertEnvironment(`${input.pipeline}/${stage.name}`, job.environment);
    const { cloud: jobCloud, environment: jobEnvironment } = job.kind === "decide" ? job : applyStage(common.forge, job.cloud, { product: pipelineProduct(input), starts: job.onRuntime, ...(job.environment ? { environment: job.environment } : {}) });
    return [
      job.name,
      {
        // The recheck or the promote was skipped, which a job after it would take for a reason to skip too.
        needs: job.needs.length > 0 ? job.needs : deciding,
        if: `\${{ !cancelled() && ${job.needs.length > 0 ? job.needs.map((n) => `needs.${n}.result == 'success'`).join(" && ") : decided} }}`,
        "runs-on": githubRunsOn(job.runner),
        ...(jobEnvironment ? { environment: environmentDoc(jobEnvironment) } : {}),
        permissions: permissions(jobCloud !== undefined || job.idTokens !== undefined, job.reads),
        "timeout-minutes": common.minutes,
        container: common.image,
        steps: [
          ...trade(jobCloud, job.onRuntime ? "the runtime's" : "the wave's"),
          checkoutStep(true),
          promotion,
          ...(job.decidedBy !== undefined ? [downloadArtifactStep(`Download wave ${job.wave}'s decision`, decisionOf(job.decidedBy), dirname(job.record!))] : []),
          ...outcomes(earlier),
          { name: job.title, ...(Object.keys(env).length > 0 ? { env } : {}), run: command(jobCloud, job.idTokens, job.setup, job.command) },
          ...(job.kind === "decide" ? [keepRecordStep(`Keep wave ${job.wave}'s decision`, decisionOf(job.name), job.record!)] : []),
          keepRecordStep("Keep the job's outcome", outcomeOf(job), job.outcome),
        ],
      },
    ];
  });

  // Artifacts are read with the stage's own credentials; the stage log takes the job token alone.
  const cloud = chain.finish.publishes ? stage.cloud : undefined;
  const idTokens = chain.finish.publishes ? stage.idTokens : undefined;
  const env = chain.finish.publishes ? { ...(stage.variables ?? {}), ...idTokenAudienceEnv(idTokens) } : {};
  const finish: Record<string, unknown> = {
    needs: [...deciding, ...chain.finish.needs],
    if: `\${{ always() && ${decided} }}`,
    "runs-on": githubRunsOn(stage.runner ?? input.runner),
    ...(chain.finish.publishes && stage.environment ? { environment: environmentDoc(stage.environment) } : {}),
    permissions: permissions(cloud !== undefined || idTokens !== undefined),
    "timeout-minutes": common.minutes,
    container: common.image,
    steps: [
      ...trade(cloud, "the stage's"),
      checkoutStep(true),
      promotion,
      ...chain.jobs.filter((j) => j.kind === "decide").map((j) => take(`Download wave ${j.wave}'s decision`, decisionOf(j.name), dirname(j.record!))),
      ...outcomes(chain.jobs),
      { name: `Finish the promotion into ${stage.name}`, ...(Object.keys(env).length > 0 ? { env } : {}), run: command(cloud, idTokens, chain.finish.publishes ? (stage.setup ?? []) : [], chain.finish.command) },
      ...(input.control?.stage === stage.name ? [keepRecordStep("Keep the waves' outcomes", PROMOTE_OUTCOMES_ARTIFACT, `${chain.outcomeDir}\n${chain.specFile}`)] : []),
    ],
  };
  return [...waves, [chain.finish.name, finish]];
}

/** The artifact a promote keeps its waves' outcomes in, for the control dispatch (#5677). */
export const PROMOTE_OUTCOMES_ARTIFACT = "chant-promote-outcomes";

/** The step that reads them, whose output names the commit the release was cut from. */
const PROMOTE_OUTCOMES_STEP_ID = "chant-outcomes";

/**
 * The control dispatch after the first stage's promote (#5677), as the job
 * after a merge's waves sends it. It runs however the promote ended, and its
 * send is left out when no wave ran.
 */
function promoteControlJob(input: PipelinePromoteInput, control: PipelinePromoteControl, image: string): Record<string, unknown> {
  const { settings } = control;
  const marks = settings.sentCheck !== undefined || settings.markSent !== undefined;
  const dispatch = controlDispatchJob("github", opWavesControlTarget(settings), `\${{ steps.${PROMOTE_OUTCOMES_STEP_ID}.outputs.commit }}`, {
    ...(control.words ? { words: control.words } : {}),
    ...(settings.sentCheck ? { sentCheck: settings.sentCheck } : {}),
    ...(settings.markSent ? { markSent: settings.markSent } : {}),
    outcome: true,
  });
  // A first stage on an op runtime ends in its finish job, which keeps the outcomes of all its wave jobs.
  const chain = input.stages.filter((s) => s.name === control.stage).map((s) => promoteChain(input, s))[0];
  const needs = chain ? [chain.finish.name] : [`promote-${control.stage}`, ...(input.recheck ? [`recheck-${control.stage}`] : [])];
  const commitFile = opWaveReleaseCommitPath({ name: control.waves });
  return {
    needs,
    // A promote that failed or waits is an outcome the control repo is told about.
    if: `\${{ !cancelled() && (${needs.map((job) => `needs.${job}.result != 'skipped'`).join(" || ")}) }}`,
    "runs-on": githubRunsOn(input.runner),
    permissions: { contents: "read", ...(marks ? { statuses: "write" } : {}) },
    container: image,
    steps: [
      checkoutStep(true),
      // Every artifact of the run, which names none, so a promote that stopped before its waves fails nothing here. The next step says so.
      chain
        ? downloadArtifactStep("Download the waves' outcomes", PROMOTE_OUTCOMES_ARTIFACT, dirname(control.specFile))
        : { name: "Download the waves' outcomes", uses: DOWNLOAD_ARTIFACT, with: { path: dirname(control.specFile), "merge-multiple": true } },
      ...runSteps(input.beforeScript ?? []),
      {
        id: PROMOTE_OUTCOMES_STEP_ID,
        name: "Add up the waves' outcomes",
        run: [
          `if [ ! -f ${commitFile} ]; then echo "the promote ran no wave, so the control repo is told nothing"; exit 0; fi`,
          `outcome="$(${opWavesOutcomeCommand(control.specFile, input.bin).join(" ")})" || exit 1`,
          `echo "${CONTROL_OUTCOME_VAR}=$outcome" >> "$GITHUB_ENV"`,
          `echo "commit=$(cat ${commitFile})" >> "$GITHUB_OUTPUT"`,
        ].join("\n"),
      },
      {
        name: `Tell the control repo ${settings.repo} how ${settings.member}'s waves ended`,
        if: `steps.${PROMOTE_OUTCOMES_STEP_ID}.outputs.commit != ''`,
        env: { ...dispatch.env, ...(marks ? jobTokenEnv() : {}) },
        run: dispatch.script,
      },
    ],
  };
}

/** Render a pipeline's promote jobs as one GitHub Actions workflow, `<pipeline>-promote.yml`. */
export function generateGithubPipelinePromote(input: PipelinePromoteInput): Array<{ name: string; yaml: string }> {
  return [{ name: `${input.pipeline}-promote.yml`, yaml: emitOpPipelineYAML(buildGithubPromoteDoc(input)) }];
}
