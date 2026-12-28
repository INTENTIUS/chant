/**
 * An op wave's apply on an op runtime.
 *
 * The forge's deciding job plans the wave and settles its gate. An applying
 * job (a share's or a job group's) then starts a run on the runtime and
 * waits for it, in place of applying in the forge's runner. The machine is
 * handed the deciding job's decision record and outcome file. It first checks
 * that decision with the target branch's chant against the ledger it fetched
 * itself (`./op-waves-machine-check.ts`), and exits 3 or 4 on one that does
 * not stand there. Then it checks out the same commit and runs the same
 * applying job: it plans its runs again with the machine's own cloud
 * identity and applies those whose plan digest the decision holds. A moved
 * plan is refused with exit 4, as in any share job.
 *
 * The machine writes the job's run record under the run's id and prints it.
 * The forge job takes its result from that record, and only from one that
 * names this run, this part of the wave, the decision's digest and the
 * commit. A run that leaves no such record applied nothing the job can vouch
 * for, so every run of the job counts as failed.
 *
 * Before merge the job that starts the machine runs the target branch's
 * code, and the machine alone runs the pull request's: it fetches the
 * decided head, holds the apply identity and no forge token, and pushes
 * nothing. The job leaves the machine's record for the wave's record job,
 * which writes the ledger.
 */

import { waveOutcomeFileName, type WaveOutcomeFile } from "../wave-blocked";
import { shellQuote } from "./host/scripts";
import { opWaveBinArgv, opWaveOutcomeDir, opWaveRecordPath, type OpWavesSpec } from "./op-waves";
import type { OpWaveDecision } from "./op-waves-run";
import type { OpRunRecord, OpRunStatus, OpRuntimeProvider } from "./runtime";

/** Where a wave's applying job runs its apply, and how the machine starts it. */
export interface OpWaveHost {
  /** A runtime that runs a command line (`runsCommands`), such as fly, k8s or aws. */
  provider: OpRuntimeProvider;
  /** The runtime's profile: the identity, image and region the machine gets. */
  profile?: string;
  /** The command the machine runs before `run wave`, as the generated jobs name it. Default `chant`. */
  bin?: string;
  /** More arguments of `run wave` on the machine, such as `--render-spec`. */
  args?: readonly string[];
  /** More files the machine is handed beside the decision, by path in the clone. None may hold a secret. */
  files?: Readonly<Record<string, string>>;
  /** Variables of the command on the machine. They stand in the machine's script, so none may be a secret. */
  env?: Readonly<Record<string, string>>;
  /** Stops the machine when it aborts: the forge cancelled the job. */
  signal?: AbortSignal;
}

/** One applying job of a decided wave. */
export interface HostedOpWaveJob {
  spec: OpWavesSpec;
  specFile: string;
  /** 1-based. */
  wave: number;
  share?: number;
  group?: string;
  /** The commit the wave was decided at, which the machine checks out. */
  commit?: string;
  decision: OpWaveDecision;
  /** The deciding job's outcome file, when it left one. */
  decided?: WaveOutcomeFile;
  /** The targets this job holds. */
  targets: readonly string[];
  /**
   * Set in a pipeline that applies before merge: the machine runs a commit
   * that has not merged, so it gets no forge token, runs the job's `apply`
   * phase and hands its record back for the forge's record job to write.
   * `ref` is the pull request's head on the forge; a push run names none.
   */
  beforeMerge?: { ref?: string };
  /** The branch whose chant checks the decision on the machine: the one this job runs on. Default: the repository's default branch. */
  target?: string;
}

/** How a hosted applying job ended. */
export interface HostedOpWaveEnd {
  runId: string;
  status: OpRunStatus;
  /** The machine's record of the job, checked against the decision. */
  record?: OpRunRecord & { wave: NonNullable<OpRunRecord["wave"]> };
  /** Why there is no record to go by. */
  problem?: string;
  /** True when the machine wrote the job's run record, so the forge job writes no second one; false when it left none. Undefined for a record that was refused. */
  recorded?: boolean;
}

/** The part of the op a wave's applying job is, by which its machine is named: `wave-2-prod-share-1`. */
export function opWaveHostUnit(job: Pick<HostedOpWaveJob, "wave" | "share" | "group">): string {
  return [`wave-${job.wave}`, ...(job.group !== undefined ? [job.group] : []), ...(job.share !== undefined ? [`share-${job.share}`] : [])].join("-");
}

/**
 * The product's command as the machine runs it. `npx --no-install tool` is
 * `tool` there: npx takes the bin of the directory it runs in, which before
 * merge is the change's, and the path has the target branch's first.
 */
export function machineBinArgv(bin?: string): string[] {
  const argv = opWaveBinArgv(bin);
  return argv[0] === "npx" && (argv[1] === "--no-install" || argv[1] === "--no") && argv.length > 2 ? argv.slice(2) : argv;
}

/** The commands a machine keeps from the target branch once it has checked the commit out: the product's and chant. One named by a path is the commit's own file. */
export function machineBins(bin?: string): string[] {
  return [...new Set([machineBinArgv(bin)[0]!, "chant"])].filter((b) => !b.includes("/"));
}

/** The command line the machine runs for an applying job: the job's own, with the decision's base as a commit. */
export function opWaveHostLine(host: Pick<OpWaveHost, "bin" | "args" | "env">, job: Pick<HostedOpWaveJob, "specFile" | "wave" | "share" | "group" | "beforeMerge"> & { decision: Pick<OpWaveDecision, "base"> }): string {
  const env = Object.entries(host.env ?? {}).map(([name, value]) => `${name}=${value}`);
  return [
    ...(env.length > 0 ? ["env", ...env] : []),
    ...machineBinArgv(host.bin),
    "run", "wave", "--spec", job.specFile, "--wave", String(job.wave), "--base", job.decision.base,
    ...(host.args ?? []),
    ...(job.group !== undefined ? ["--group", job.group] : []),
    ...(job.share !== undefined ? ["--share", String(job.share)] : []),
    ...(job.beforeMerge ? ["--phase", "apply"] : []),
  ].map(shellQuote).join(" ");
}

/** Why `record` is not this job's record under its decision, or undefined. */
export function opWaveHostRecordProblem(record: OpRunRecord, runId: string, job: HostedOpWaveJob): string | undefined {
  const w = record.wave;
  if (record.id !== runId || !w) return "it is not a record of this run";
  if (w.spec !== job.spec.name || w.number !== job.wave || w.share !== job.share || w.group !== job.group) return "it is another job's";
  if (w.digest !== job.decision.digest) return `it is for the plan set ${w.digest ?? "(none)"}, and the wave was decided for ${job.decision.digest}`;
  if (job.commit !== undefined && record.gitSha !== job.commit) return `it is for commit ${record.gitSha ?? "(none)"}, and the wave was decided at ${job.commit}`;
  if (![w.applied, w.failed, w.moved].every(Array.isArray) || !Number.isInteger(w.exitCode)) return "it does not say how its runs ended";
  const other = [...w.applied, ...w.failed, ...w.moved].find((t) => !job.targets.includes(t));
  if (other !== undefined) return `it names ${other}, which is no run of this job`;
  return undefined;
}

/** Start an applying job on the runtime and wait for it. Rejects when the run cannot start. */
export async function runHostedOpWave(host: OpWaveHost, job: HostedOpWaveJob, log: (line: string) => void): Promise<HostedOpWaveEnd> {
  const { provider } = host;
  if (provider.runsCommands !== true) throw new Error(`the ${provider.name} runtime does not run a command line, so a wave cannot apply on it`);
  const unit = opWaveHostUnit(job);
  if (job.beforeMerge && job.commit === undefined) throw new Error("an apply before merge names the commit its machine runs, and this job knows none");
  let record: OpRunRecord | undefined;
  const files: Record<string, string> = {
    ...host.files,
    [opWaveRecordPath(job.spec, job.wave)]: `${JSON.stringify(job.decision)}\n`,
    ...(job.decided ? { [`${opWaveOutcomeDir(job.spec)}/${waveOutcomeFileName(job.wave)}`]: `${JSON.stringify(job.decided)}\n` } : {}),
  };
  const handle = await provider.start(
    { name: job.spec.name, overview: `Op waves ${job.spec.name}`, phases: [], ...(job.spec.labels ? { labels: job.spec.labels } : {}) },
    {
      ...(host.profile !== undefined ? { profile: host.profile } : {}),
      ...(host.signal ? { signal: host.signal } : {}),
      command: { unit, line: opWaveHostLine(host, job), files, ...(job.beforeMerge ? { change: { commit: job.commit!, ...job.beforeMerge } } : {}), check: { ...(job.target !== undefined ? { target: job.target } : {}), bins: machineBins(host.bin) }, record: (r) => void (record = r) },
    },
  );
  log(`wave ${job.wave}: ${unit} applies on the ${provider.name} runtime, run ${handle.runId}, under ${job.decision.digest}`);
  const status = await handle.result();
  const { runId } = handle;
  if (!record) {
    const why = status.failure ? `${status.failure.code}: ${status.failure.reason}` : `the run is ${status.state}`;
    return { runId, status, recorded: false, problem: `run ${runId} on the ${provider.name} runtime left no record (${why})` };
  }
  if (record.id === runId && record.status === "fail" && record.wave && record.wave.digest === undefined) {
    // The job stopped before it read its decision, or threw: its record says why and holds no digest.
    return { runId, status, recorded: true, problem: `run ${runId} on the ${provider.name} runtime failed: ${record.failure?.reason ?? "its record gives no reason"}` };
  }
  const wrong = opWaveHostRecordProblem(record, runId, job);
  if (wrong) return { runId, status, problem: `the record of run ${runId} on the ${provider.name} runtime is refused: ${wrong}` };
  return { runId, status, recorded: true, record: record as HostedOpWaveEnd["record"] };
}
