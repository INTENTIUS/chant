/**
 * Op waves for Azure Pipelines (#5350): `chant run --generate azure-devops
 * --spec waves.json` writes one pipeline file, `<name>.yml`, with one stage
 * per wave, each depending on the one before. It runs on a push to the
 * spec's branches, and by hand.
 *
 * Each stage holds core's jobs for its wave (`opWaveJobs`): one job that
 * plans, decides the gate and applies, or a deciding job and a job per
 * share or job group, which take the deciding job's decision from it. Every
 * job checks the repository out with its history and its token, which the
 * gate and the run records on `chant/lifecycle` are pushed with, so the
 * build service needs Contribute on the repository.
 *
 * The gates, as on GitLab: a wave that waits at its gate exits 3, its job
 * fails, and the stages after it do not run. Approve the digest it prints
 * with `chant approve`, then rerun the failed jobs of that stage. A job whose
 * runs failed (exit 1) ends partially succeeded, so the waves after it run
 * and block only the runs that depend on a failed one. Any other exit fails
 * the job and stops the waves after it.
 *
 * A wave's `environment` makes its jobs deployment jobs to that environment,
 * whose approvals and checks hold them before chant's own gate. A wave's or
 * group's `cloud` trades the pipeline's OIDC token for its cloud identity
 * before the command (./cloud-login.ts). `runner` is the job's agent pool
 * (./ado-jobs.ts). The spec's `notify` variables reach each wave's command
 * step from the pipeline variables of the same names, as `$(NAME)`, so a
 * secret variable holding a webhook's URL or key works.
 *
 * Every job starts with the job guard (`@intentius/chant/ci-job-guard`),
 * before the checkout and any trade: it stops a job that runs from a branch
 * the spec does not name (`BUILD_SOURCEBRANCH`), or, for a deployment job,
 * in another environment than its wave's (`ENVIRONMENT_NAME`).
 *
 * Every job keeps its outcome file as a pipeline artifact, and each later job
 * takes every earlier one's, newest attempt first, so a rerun job and the
 * waves after it read each wave's last outcome.
 *
 * What the GitHub and GitLab generators add through their forge clients, or
 * through a workflow the forge starts on a comment, has no form here and is
 * refused by name: `resume`, `control`, `defaultBranch`, a `rest` wave, a
 * `pr-review` or `pull-request` approval, a wave summary, OIDC `idTokens`,
 * and the generator options before merge, apply statuses, stale notes,
 * evidence, a rendered spec, environment sets, agent facts, the plans job's
 * and the waves' inputs, and a product's own workflow names.
 */

import { CI_IMAGE, wavesNamedBranches } from "@intentius/chant/ci-jobs";
import { JOB_GUARD_ENV, jobGuardLine, jobGuardSpec, opWaveJobLabel } from "@intentius/chant/ci-job-guard";
import { resolveProductWords } from "@intentius/chant/ci-product-words";
import { notifyVariables, opWaveGroupOf, opWaveJobCloud, opWaveJobs, opWaveJobTimeout, opWaveOf, type OpWaveJob, type OpWavesSpec } from "@intentius/chant/op/op-waves";
import { opWavesWorkflowFile } from "@intentius/chant/op/op-waves-names";
import type { OpWavesPipelineOptions, OpWavesPipelineResult } from "@intentius/chant/lexicon";
import { emitPipelineYAML } from "../serializer";
import { adoJob, adoName, adoPool, CHECKOUT_STEP, keepSteps, refuseUnsupported, scriptStep, secretEnv, setupSteps, takeSteps } from "./ado-jobs";
import { adoTradeEnv, adoTradeLines } from "./cloud-login";

/** The generator options with an Azure Pipelines form. */
const ALLOWED_OPTIONS: ReadonlySet<string> = new Set(["specFile", "bin", "words", "jobTimeoutMinutes", "image", "beforeScript", "extraScript", "variables", "opsStage", "opsFileName", "runGroup", "workflowFile", "azureDevOps"]);

/** Refuse what the spec asks for that this generator has no form for. */
function assertAdoWaves(spec: OpWavesSpec, options: OpWavesPipelineOptions): void {
  const subject = `Op waves "${spec.name}"`;
  refuseUnsupported(subject, options, ALLOWED_OPTIONS, (key) => `--generate azure-devops has no form for the option ${key}; drop it, or generate the waves for GitHub Actions or GitLab CI`);
  const refuse = (what: string, why: string): never => {
    throw new Error(`${subject} sets ${what}, ${why}; --generate azure-devops writes no job for it`);
  };
  if (spec.resume) refuse("resume", "a scheduled job that reruns a waiting wave's job through the forge's API");
  if (spec.control) refuse("control", "a dispatch to the control repo through the forge's API");
  if (spec.defaultBranch) refuse("defaultBranch", "the default branch by the name the forge gives at run time, which an Azure Pipelines trigger cannot name; list the branch in branches");
  if (spec.respond && Object.values(spec.respond).includes("summary")) refuse("respond wave-refused: summary", "a model's summary posted on the pull request through the forge's API");
  for (const wave of spec.waves) {
    const where = `wave "${wave.name}"`;
    if (wave.runtime) refuse(`${where} runtime`, "an apply on an op runtime, which chant starts from GitHub, GitLab and Forgejo jobs");
    if (wave.rest) refuse(`${where} rest`, "a wave whose record job starts the next run through the forge's API");
    if (wave.approval === "pr-review" || wave.approval === "pull-request") refuse(`${where} approval ${wave.approval}`, "an approval read from the pull request's reviews through the forge's API");
    if (wave.idTokens && Object.keys(wave.idTokens).length > 0) refuse(`${where} idTokens`, "OIDC tokens by audience, which an Azure Pipelines job requests per service connection; use cloud");
    for (const group of wave.jobs ?? []) {
      if (group.idTokens && Object.keys(group.idTokens).length > 0) refuse(`${where} job group "${group.name}" idTokens`, "OIDC tokens by audience, which an Azure Pipelines job requests per service connection; use cloud");
    }
  }
}

/** The artifact a job's outcome is kept as. */
function outcomeArtifact(spec: OpWavesSpec, job: OpWaveJob): string {
  return `${spec.name}-${job.jobName}-outcome`;
}

/** The artifact a deciding job's decision is kept as. */
function decisionArtifact(spec: OpWavesSpec, wave: number): string {
  return `${spec.name}-wave-${wave}-decision`;
}

/** The lines of a job's command step: the trade, the product's lines, and the command with exit 1 as a partial success. */
function commandLines(trade: string[], options: OpWavesPipelineOptions, command: string): string[] {
  const after = options.extraScript ?? [];
  return [
    ...trade,
    ...(options.beforeScript ?? []),
    "code=0",
    `${command} || code=$?`,
    ...(after.length > 0 ? ['if [ "$code" -eq 0 ]; then', ...after.map((l) => `  ${l}`), "fi"] : []),
    'if [ "$code" -eq 1 ]; then',
    '  echo "##vso[task.complete result=SucceededWithIssues;]a run of this wave failed; the waves after it run what does not depend on it"',
    "  exit 0",
    "fi",
    'exit "$code"',
  ];
}

/** What a job does, for its name in the run's view. */
function describe(job: OpWaveJob): string {
  const wave = `wave ${job.wave} (${job.waveName})`;
  if (job.kind === "wave") return `Plan, gate and apply ${wave}`;
  if (job.kind === "decide") return `Plan ${wave} and decide its gate`;
  return `Apply ${job.group ? `job group ${job.group}${job.share ? `, share ${job.share},` : ""}` : `share ${job.share}`} of ${wave}`;
}

/**
 * The Azure Pipelines document for an Op waves spec, before emission, and
 * the jobs it holds by their Azure Pipelines names.
 */
export function buildAzureDevOpsOpWavesDoc(spec: OpWavesSpec, options: OpWavesPipelineOptions): { doc: Record<string, unknown>; header: string; jobs: OpWaveJob[] } {
  assertAdoWaves(spec, options);
  const subject = `Op waves "${spec.name}"`;
  const coreJobs = opWaveJobs(spec, options.specFile, options.bin ? { bin: options.bin } : {});
  const timeout = opWaveJobTimeout(options.jobTimeoutMinutes);
  const image = options.image ?? CI_IMAGE;
  const notify = secretEnv(notifyVariables(spec.notify));
  const branches = wavesNamedBranches(spec);
  const product = resolveProductWords(options.words ?? {}).product;
  const name = (j: string) => adoName(j);
  const stages: Array<Record<string, unknown>> = [];
  const earlier: OpWaveJob[] = [];
  let previousStage: string | undefined;
  for (let k = 1; k <= spec.waves.length; k++) {
    const wave = spec.waves[k - 1]!;
    const waveJobs = coreJobs.filter((j) => j.wave === k);
    const stage = name(`wave-${k}-${wave.name}`);
    const jobsDoc = waveJobs.map((job) => {
      const group = opWaveGroupOf(spec, job);
      const where = group ? `${subject} wave "${wave.name}" job group "${group.name}"` : `${subject} wave "${wave.name}"`;
      const cloud = opWaveJobCloud(spec, job);
      const trade = cloud ? adoTradeLines(where, cloud, options.azureDevOps) : [];
      const environment = job.kind === "decide" ? undefined : (group?.environment ?? wave.environment);
      // The guard first, before the checkout and the trade.
      const guard = jobGuardSpec({ forge: "azure-devops", job: opWaveJobLabel(spec.name, job), product, ...(environment ? { environment: environment.name } : {}), branches });
      const steps: Array<Record<string, unknown>> = [scriptStep([jobGuardLine(guard)], "Check the job runs where the spec set it to run", { env: { [JOB_GUARD_ENV]: JSON.stringify(guard) } }), CHECKOUT_STEP];
      if (earlier.length > 0) steps.push(...takeSteps(earlier.map((j) => outcomeArtifact(spec, j)), "the earlier jobs' outcomes"));
      if (job.kind === "share") steps.push(...takeSteps([decisionArtifact(spec, k)], `wave ${k}'s decision`));
      steps.push(...setupSteps(where, [...(opWaveOf(spec, job).setup ?? []), ...(job.kind === "share" ? (group?.setup ?? []) : [])]));
      steps.push(
        scriptStep(commandLines(trade, options, job.command.join(" ")), describe(job), {
          env: { ...notify, ...timeout.env, ...(cloud ? adoTradeEnv(cloud) : {}) },
        }),
      );
      if (job.kind === "decide" && job.record) steps.push(...keepSteps(decisionArtifact(spec, k), [job.record], `wave ${k}'s decision`));
      steps.push(...keepSteps(outcomeArtifact(spec, job), [job.outcome], "the job's outcome"));
      const runner = (job.kind === "share" ? group?.runner : undefined) ?? wave.runner ?? spec.runner;
      return adoJob(name(job.jobName), describe(job), {
        pool: adoPool(`${where} runner`, runner, options.azureDevOps),
        image,
        timeoutInMinutes: timeout.minutes,
        ...(job.needs.some((n) => waveJobs.some((w) => w.jobName === n)) ? { dependsOn: job.needs.map(name) } : {}),
        variables: { ...wave.variables, ...(job.kind === "share" ? group?.variables : {}) },
        ...(environment ? { environment } : {}),
        steps,
      });
    });
    stages.push({
      stage,
      displayName: `wave ${k} (${wave.name})`,
      ...(previousStage ? { dependsOn: [previousStage] } : { dependsOn: [] }),
      jobs: jobsDoc,
    });
    earlier.push(...waveJobs);
    previousStage = stage;
  }
  const environments = [...new Set(spec.waves.flatMap((w) => [w.environment?.name, ...(w.jobs ?? []).map((g) => g.environment?.name)]).filter((e): e is string => !!e))];
  const header = [
    `chant Op waves "${spec.name}": one stage per wave, each depending on the one before. Add this file as a pipeline in Azure DevOps.`,
    `It runs on each push to ${branches.join(", ")}, and by hand.`,
    "A wave that waits at its gate exits 3 and stops the waves after it; approve the digest it prints, then rerun the stage's failed jobs.",
    "A job whose runs failed exits 1 and ends partially succeeded, and the waves after it run what does not depend on those runs.",
    "Every job pushes to chant/lifecycle with the job's token: give the build service Contribute on the repository.",
    ...(environments.length > 0 ? [`Deployment jobs run in the environments ${environments.join(", ")}; their approvals and checks hold a job before chant's gate.`] : []),
    ...(Object.keys(notify).length > 0 ? [`Set the pipeline variables ${Object.keys(notify).join(", ")}, as secrets, for the notifications.`] : []),
  ].join("\n");
  const doc: Record<string, unknown> = {
    trigger: { branches: { include: branches } },
    pr: "none",
    ...(options.variables && Object.keys(options.variables).length > 0 ? { variables: options.variables } : {}),
    stages,
  };
  const jobs = coreJobs.map((j) => ({ ...j, jobName: name(j.jobName), needs: j.needs.map(name) }));
  return { doc, header, jobs };
}

/** Render an Op waves spec as one Azure Pipelines file, `<name>.yml`, or `workflowFile`. */
export function generateAzureDevOpsOpWavesPipeline(spec: OpWavesSpec, options: OpWavesPipelineOptions): OpWavesPipelineResult {
  const { doc, header, jobs } = buildAzureDevOpsOpWavesDoc(spec, options);
  return { files: [{ name: opWavesWorkflowFile(spec, options.workflowFile), yaml: emitPipelineYAML(doc, header) }], jobs };
}
