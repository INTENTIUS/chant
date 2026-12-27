/**
 * The jobs of a promoted stage whose waves apply on an op runtime, for every
 * forge: the deciding job is the stage's promote (or recheck) job with
 * `--decide`, and this holds the ones after it.
 *
 *   promote-<stage> or recheck-<stage>   the promote's decisions, promotion file
 *   promote-<stage>-wave-<k>-…-decide    plans the wave, settles its gate
 *   promote-<stage>-wave-<k>-…-share-<i> starts the machine, waits for it
 *   promote-<stage>-finish               stage log, artifacts, exit code
 *
 * Each job holds the credentials its own part needs. A job that starts a
 * machine holds the runtime's `cloud` and `variables` alone: no variable or
 * secret of the stage and no plan or apply identity. A wave with no runtime
 * beside one that has it applies in the forge's job, with the identity the
 * spec gives that wave.
 */

import type { CloudTradeSpec } from "../ci-identity";
import type { CiRunner } from "../ci-jobs";
import type { OpEnvironment, PipelinePromoteInput } from "../lexicon";
import { opWaveBinArgv, opWaveGroupOf, opWaveJobCloud, opWaveJobRuntime, opWaveJobs, opWaveOutcomeDir, opWaveOf, opWavePromotionPath, promoteCheckoutFlags } from "../op/op-waves";

/** One wave job of the chain. */
export interface PromoteChainJob {
  name: string;
  /** The step's name. */
  title: string;
  kind: "wave" | "decide" | "share";
  wave: number;
  /** The job starts a machine, so `cloud` and `variables` are the runtime's. */
  onRuntime: boolean;
  /** The chain's jobs before it. Empty: it follows the deciding job. */
  needs: string[];
  command: string;
  environment?: OpEnvironment;
  runner?: CiRunner;
  cloud?: CloudTradeSpec;
  idTokens?: Record<string, string>;
  variables: Record<string, string>;
  /** Lines before the command: the read of the stage's store secrets. */
  setup: string[];
  /** The job settles a gate, so it reads the review the stage's `forgeReads` name. */
  reads: Array<"pull-requests" | "actions">;
  /** The job settles a gate whose questions the pull request's review answers, so it holds what the review is read with. */
  reviewRead?: import("../ci-review-read").ReviewRead;
  /** The decision record: a deciding job keeps it, an applying one takes it. */
  record?: string;
  /** The decide job whose record an applying job takes. */
  decidedBy?: string;
  outcome: string;
}

export interface PromoteChain {
  /** The spec's name, the file it is written to, and the promotion file and outcome directory beside it. */
  waves: string;
  specFile: string;
  promotionFile: string;
  outcomeDir: string;
  jobs: PromoteChainJob[];
  finish: { name: string; needs: string[]; command: string; publishes: boolean };
}

/** The flags after `components promote --to <stage> …` of a stage's promote and recheck jobs. */
export function promoteJobFlags(input: Pick<PipelinePromoteInput, "afterCheckout" | "afterCheckoutShell">, stage: PipelinePromoteInput["stages"][number]): string {
  return `${promoteCheckoutFlags(input.afterCheckout, input.afterCheckoutShell)}${stage.waves ? " --decide" : ""}`;
}

/** The chain of a stage whose `waves` are given, or undefined for a stage one job promotes. */
export function promoteChain(input: PipelinePromoteInput, stage: PipelinePromoteInput["stages"][number]): PromoteChain | undefined {
  if (!stage.waves) return undefined;
  const { spec, specFile } = stage.waves;
  const bin = opWaveBinArgv(input.bin).join(" ");
  const promotionFile = opWavePromotionPath(spec);
  const prefix = `promote-${stage.name}`;
  const named = (job: string) => `${prefix}-${job}`;
  const waveJobs = opWaveJobs(spec, specFile, input.bin !== undefined ? { bin: input.bin } : {});
  const jobs = waveJobs.map((job): PromoteChainJob => {
    const wave = opWaveOf(spec, job);
    const group = opWaveGroupOf(spec, job);
    const runtime = opWaveJobRuntime(spec, job);
    const cloud = opWaveJobCloud(spec, job);
    const environment = group?.environment ?? wave.environment ?? stage.environment;
    const runner = group?.runner ?? wave.runner ?? stage.runner ?? input.runner;
    const idTokens = runtime ? undefined : (group?.idTokens ?? wave.idTokens ?? stage.idTokens);
    const part = [...(job.group !== undefined ? [`job group ${job.group}`] : []), ...(job.share !== undefined ? [`share ${job.share}`] : [])].join(" ");
    const label = `wave ${job.wave} (${job.waveName}) of ${stage.name}`;
    return {
      name: named(job.jobName),
      title: job.kind === "decide" ? `Plan ${label} and settle its gate` : job.kind === "wave" ? `Plan and apply ${label}` : `Apply ${part} of ${label}${runtime ? ` on ${runtime.name}` : ""}`,
      kind: job.kind,
      wave: job.wave,
      onRuntime: runtime !== undefined,
      needs: job.needs.map(named),
      command: [...job.command, "--promotion", promotionFile].join(" "),
      ...(environment ? { environment } : {}),
      ...(runner !== undefined ? { runner } : {}),
      ...(cloud ? { cloud } : {}),
      ...(idTokens ? { idTokens } : {}),
      variables: runtime ? { ...runtime.variables } : { ...stage.variables, ...wave.variables, ...group?.variables },
      setup: runtime ? [] : [...(stage.setup ?? [])],
      reads: job.kind !== "share" ? (["pull-requests", "actions"] as const).filter((scope) => stage.forgeReads?.includes(scope)) : [],
      ...(job.kind !== "share" && stage.reviewRead ? { reviewRead: stage.reviewRead } : {}),
      ...(job.record !== undefined ? { record: job.record } : {}),
      ...(job.kind === "share" ? { decidedBy: named(job.needs[0]!) } : {}),
      outcome: job.outcome,
    };
  });
  const finish = { name: `${prefix}-finish`, needs: jobs.map((j) => j.name), command: `${bin} components promote --to ${stage.name} --finish`, publishes: stage.waves.publishes === true };
  return { waves: spec.name, specFile, promotionFile, outcomeDir: opWaveOutcomeDir(spec), jobs, finish };
}

/** Refuse a file in which two jobs would take one name, such as a stage named like another stage's wave job. */
export function assertPromoteJobNames(pipeline: string, names: readonly string[]): void {
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice !== undefined) throw new Error(`Pipeline "${pipeline}" promote: two jobs would be named "${twice}"; rename the stage or the wave it comes from.`);
}
