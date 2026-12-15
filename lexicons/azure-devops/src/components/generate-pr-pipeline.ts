/**
 * The pull request loop on Azure Pipelines (#5350): `chant build
 * --components --pr-loop --generate azure-devops`, and a product's pipeline
 * from `productPipelineJobs("azure-devops", ...)`
 * ({@link generateAzureDevOpsProductPipeline}). One pipeline file holds
 * every job, each run by the reason Azure Pipelines started it:
 *
 * - A pull request run (`Build.Reason` PullRequest), which the target
 *   branch's build validation policy starts: Azure Repos starts no run from
 *   the file's `pr:` section. The `plan` job checks out the merge commit
 *   with no token kept, plans against its first parent, the target's tip,
 *   and keeps `.chant/pr` as an artifact. The `plan_note` job runs after it
 *   whatever it ended, at the target's tip, takes the report and posts the
 *   note and the status with the job's token (`System.AccessToken`).
 * - A push to the branch (`IndividualCI` or `BatchedCI`): `record` records
 *   the merged change on `chant/lifecycle`, and with `staleNotes`
 *   `stale_notes` marks each open pull request's note posted against
 *   another commit of the branch stale.
 * - With `noteCommands`, a scheduled run (`Schedule`) of the branch:
 *   `note_commands` reads the open pull requests' threads for comment
 *   commands, since Azure Pipelines starts no run on a comment.
 *
 * Every job runs core's command lines through `chant ci run` where the
 * other forges' do, with the same environment, gate and words.
 */

import { CI_IMAGE } from "@intentius/chant/ci-jobs";
import type { CiRunner } from "@intentius/chant/ci-jobs";
import { PR_LOOP_REPORT_DIR, prLoopJobs, prLoopPostJob, prLoopRunner, prLoopSetup, prNoteCommandsJob, prStaleJob, type PrLoopJob, type PrLoopPipelineOptions } from "@intentius/chant/components/pr-pipeline";
import { productPipelineJobs, type ProductPipelineJobs, type ProductPipelineOptions } from "@intentius/chant/components/product-pipeline";
import type { AzureDevOpsPipelineSettings } from "@intentius/chant/lexicon";
import { emitPipelineYAML } from "../serializer";
import { adoJob, adoName, adoPool, CHECKOUT_STEP, keepSteps, PR_CHECKOUT_STEP, scriptStep, takeSteps } from "./ado-jobs";

/** The condition of the jobs a pull request run holds. */
export const ADO_ON_PULL_REQUEST = "eq(variables['Build.Reason'], 'PullRequest')";
/** The condition of the jobs a push to the branch runs. */
export const ADO_ON_PUSH = "in(variables['Build.Reason'], 'IndividualCI', 'BatchedCI')";
/** The condition of the comment-command poll. */
export const ADO_ON_SCHEDULE = "eq(variables['Build.Reason'], 'Schedule')";
/** How often the comment-command poll runs: every ten minutes. */
export const ADO_NOTE_COMMANDS_CRON = "*/10 * * * *";

/** The jobs of the loop, as core gives them. */
export interface AzurePrLoopJobs {
  plan: PrLoopJob;
  post: { command: string; env: Record<string, string>; variables?: Record<string, string>; setup?: string[]; runner?: CiRunner };
  record?: PrLoopJob;
  stale?: { command: string; env: Record<string, string>; runner?: CiRunner };
  noteCommands?: { command: string; env?: Record<string, string>; jobName?: string; runner?: CiRunner };
}

/** How the jobs are set up. */
export interface AzurePrLoopRender {
  env: string;
  /** The branch pull requests target and pushes record from. Default main. */
  branch?: string;
  image?: string;
  beforeScript?: string[];
  extraScript?: string[];
  engineSetup?: readonly string[];
  variables?: Record<string, string>;
  /** The job's directory for a workspace member, from `$(Build.SourcesDirectory)`. */
  dir?: string;
  azureDevOps?: AzureDevOpsPipelineSettings;
  /** The runners of the plan, of the record, and of the other jobs (#4625). */
  planRunner?: CiRunner;
  recordRunner?: CiRunner;
  runner?: CiRunner;
  /** The first line of the header. */
  title: string;
}

/** The artifact the plan job keeps its report as. */
const REPORT_ARTIFACT = "chant-pr-report";

/** The plan-note job runs at the target's tip: the merge commit's first parent, not the pull request's code. */
const TO_TARGET_TIP = 'git checkout --quiet --detach "HEAD^1"';

/**
 * The Azure Pipelines document of the pull request loop, its header, and its
 * jobs' names.
 */
export function azurePrLoopDoc(jobs: AzurePrLoopJobs, r: AzurePrLoopRender): { doc: Record<string, unknown>; header: string; jobNames: string[] } {
  const image = r.image ?? CI_IMAGE;
  const branch = r.branch ?? "main";
  const install = [...prLoopSetup(image, r.engineSetup), ...(r.beforeScript ?? [])];
  const pool = (runner: CiRunner | undefined, what: string) => adoPool(what, runner ?? r.runner, r.azureDevOps);
  const dirOpt = r.dir ? { dir: r.dir } : {};
  const job = (name: string, displayName: string, body: Omit<Parameters<typeof adoJob>[2], "pool" | "image"> & { runner?: CiRunner }) => {
    const { runner, ...rest } = body;
    return adoJob(name, displayName, { pool: pool(runner, `the ${name} job's runner`), image, ...rest });
  };
  const lines = (j: PrLoopJob): string[] => [...install, ...(j.setup ?? []), ...(j.build ?? []), j.run.command, ...(r.extraScript ?? [])];
  const out: Array<Record<string, unknown>> = [];
  const names: string[] = [];

  const plan = jobs.plan;
  out.push(
    job("plan", "Plan the pull request", {
      condition: ADO_ON_PULL_REQUEST,
      runner: r.planRunner,
      steps: [PR_CHECKOUT_STEP, scriptStep(lines(plan), "Plan", { env: plan.run.env, ...dirOpt }), ...keepSteps(REPORT_ARTIFACT, [PR_LOOP_REPORT_DIR], "the plan report", r.dir)],
    }),
  );
  names.push("plan");

  const post = jobs.post;
  out.push(
    job("plan_note", "Post the plan note and status", {
      dependsOn: ["plan"],
      condition: `and(always(), ${ADO_ON_PULL_REQUEST})`,
      runner: post.runner,
      ...(post.variables ? { variables: post.variables } : {}),
      steps: [
        PR_CHECKOUT_STEP,
        scriptStep([TO_TARGET_TIP], "Check out the target branch's tip"),
        ...takeSteps([REPORT_ARTIFACT], "the plan report", r.dir),
        scriptStep([...install, ...(post.setup ?? []), post.command], "Post the plan note", { env: post.env, ...dirOpt }),
      ],
    }),
  );
  names.push("plan_note");

  if (jobs.record) {
    const record = jobs.record;
    out.push(
      job("record", "Record the merged change", {
        condition: ADO_ON_PUSH,
        runner: r.recordRunner,
        steps: [CHECKOUT_STEP, scriptStep(lines(record), "Record", { env: record.run.env, ...dirOpt })],
      }),
    );
    names.push("record");
  }

  if (jobs.stale) {
    const stale = jobs.stale;
    out.push(
      job("stale_notes", "Mark stale plan notes", {
        condition: ADO_ON_PUSH,
        runner: stale.runner,
        steps: [PR_CHECKOUT_STEP, scriptStep([...install, stale.command], "Mark stale plan notes", { env: stale.env, ...dirOpt })],
      }),
    );
    names.push("stale_notes");
  }

  const notes = jobs.noteCommands;
  const notesName = notes ? adoName(notes.jobName ?? "note_commands") : undefined;
  if (notes && notesName) {
    out.push(
      job(notesName, "Answer comment commands", {
        condition: ADO_ON_SCHEDULE,
        runner: notes.runner,
        steps: [CHECKOUT_STEP, scriptStep([...install, notes.command], "Answer comment commands", { env: { ...(notes.env ?? {}), SYSTEM_ACCESSTOKEN: "$(System.AccessToken)" }, ...dirOpt })],
      }),
    );
    names.push(notesName);
  }

  const header = [
    r.title,
    `Add this file as a pipeline, and add a build validation policy on ${branch} that runs it: Azure Repos starts a pull request's run from that policy, not from the file.`,
    "The plan job checks out the pull request's merge commit and keeps no token; the plan_note job posts the note and status with the job's token from the target's tip.",
    "Give the build service Contribute and Contribute to pull requests on the repository. A status check policy on the branch can require the plan status.",
    ...(notes ? ["Comment commands are read from the pull requests' threads by a scheduled run every ten minutes; Azure Pipelines starts no run on a comment."] : []),
  ].join("\n");

  const doc: Record<string, unknown> = {
    trigger: { branches: { include: [branch] } },
    pr: "none",
    ...(notes ? { schedules: [{ cron: ADO_NOTE_COMMANDS_CRON, displayName: "Answer comment commands", branches: { include: [branch] }, always: true }] } : {}),
    variables: { ...(r.variables ?? {}), CHANT_ENV: r.env },
    jobs: out,
  };
  return { doc, header, jobNames: names };
}

/** The pull request loop's jobs for `chant build --pr-loop --generate azure-devops`. */
export function azurePrLoopJobs(env: string, loop: PrLoopPipelineOptions, member?: string): AzurePrLoopJobs {
  const [plan, , record] = prLoopJobs("azure-devops", env, loop, member);
  const post = prLoopPostJob("azure-devops", env, member, loop.words, { ...(loop.staleNotes ? { staleNotes: true } : {}) });
  const stale = prStaleJob("azure-devops", env, loop, member);
  const notes = prNoteCommandsJob("azure-devops", loop);
  return { plan: plan!, post, ...(record ? { record } : {}), ...(stale ? { stale } : {}), ...(notes ? { noteCommands: notes } : {}) };
}

/** The loop's runners by job (#4625). */
export function azureRunners(options: Pick<PrLoopPipelineOptions, "runners">): Pick<AzurePrLoopRender, "planRunner" | "recordRunner" | "runner"> {
  const plan = prLoopRunner(options, "plan");
  const record = prLoopRunner(options, "apply");
  const other = prLoopRunner(options, "default");
  return { ...(plan !== undefined ? { planRunner: plan } : {}), ...(record !== undefined ? { recordRunner: record } : {}), ...(other !== undefined ? { runner: other } : {}) };
}

/** What {@link generateAzureDevOpsProductPipeline} takes: the product pipeline's options, and how the jobs are set up. */
export interface AzureDevOpsProductPipelineOptions extends ProductPipelineOptions {
  image?: string;
  /** Lines after the setup in every job, such as the product's install. */
  beforeScript?: string[];
  /** Lines after each job's command. */
  extraScript?: string[];
  /** Top-level `variables:`. */
  pipelineVariables?: Record<string, string>;
  azureDevOps?: AzureDevOpsPipelineSettings;
}

/** The product pipeline on Azure Pipelines: its YAML, its document, and the product pipeline's jobs. */
export interface AzureDevOpsProductPipeline {
  yaml: string;
  doc: Record<string, unknown>;
  jobs: ProductPipelineJobs;
  /** The pipeline's jobs by their Azure Pipelines names. */
  jobNames: string[];
}

/**
 * A product's pipeline on Azure Pipelines (#5350): the plan, the plan note,
 * the record on merge, with `staleNotes` the stale marking and with
 * `noteCommands` the comment-command poll, under the product's words.
 * `productPipelineJobs` refuses by name each option with no Azure Pipelines
 * form.
 */
export function generateAzureDevOpsProductPipeline(env: string, options: AzureDevOpsProductPipelineOptions): AzureDevOpsProductPipeline {
  const { image, beforeScript, extraScript, pipelineVariables, azureDevOps, ...pipeline } = options;
  const jobs = productPipelineJobs("azure-devops", env, pipeline);
  const runners = azureRunners(options);
  const { doc, header, jobNames } = azurePrLoopDoc(
    {
      plan: jobs.plan,
      post: jobs.post,
      ...(jobs.record ? { record: jobs.record } : {}),
      ...(jobs.stale ? { stale: jobs.stale } : {}),
      ...(jobs.noteCommands ? { noteCommands: jobs.noteCommands } : {}),
    },
    {
      env,
      title: `${jobs.words.product}: the pull request pipeline for environment ${env}.`,
      ...(options.branch ? { branch: options.branch } : {}),
      ...(image ? { image } : {}),
      ...(beforeScript ? { beforeScript } : {}),
      ...(extraScript ? { extraScript } : {}),
      ...(options.engineSetup ? { engineSetup: options.engineSetup } : {}),
      ...(pipelineVariables ? { variables: pipelineVariables } : {}),
      ...(azureDevOps ? { azureDevOps } : {}),
      ...runners,
    },
  );
  return { yaml: emitPipelineYAML(doc, header), doc, jobs, jobNames };
}
