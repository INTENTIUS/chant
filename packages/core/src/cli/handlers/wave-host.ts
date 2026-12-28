/**
 * `chant run wave --share <i> --on <lexicon> [--profile <name>]`: the op
 * runtime an applying job starts its apply on, in the shape `runOpWave`
 * takes as `host`. A product that runs its waves in its own process calls
 * {@link opWaveHostOn} too, with its own command.
 *
 * Only `--on` picks it. `run.on` in `chant.config.ts` is for `chant run
 * <op>`: a wave that applies on a runtime says so in its spec, and the job
 * that starts it holds what starting it takes.
 */

import { activeProductWords } from "../../ci-product-words";
import { loadChantConfig } from "../../config";
import type { LexiconPlugin } from "../../lexicon";
import { lexiconNames } from "../../lexicon-module";
import { BEFORE_MERGE_DIGEST_ENV, BEFORE_MERGE_HEAD_ENV, BEFORE_MERGE_PR_ENV } from "../../op/before-merge";
import { OP_WAVES_SPEC_COMMAND_ENV, OP_WAVES_SPEC_RUNS_ENV } from "../../op/op-waves-render-spec";
import { runMachineName } from "../../op/host/machine-runtime";
import { httpsRemote } from "../../op/host/scripts";
import { opWaveJobRuntime, opWaveJobs, type OpWavesSpec } from "../../op/op-waves";
import { opWaveHostUnit, type OpWaveHost } from "../../op/op-waves-host";
import { findOpRuntime } from "../../op/runtime-lookup";
import { loadPlugins } from "../plugins";

export interface OpWaveHostOnOptions {
  /** The lexicon's name. */
  on: string;
  profile?: string;
  /** The project's directory. Default: the working directory. */
  cwd?: string;
  /** The command the machine runs before `run wave`. Default: the product's `bin`, else `chant`. */
  bin?: string;
  /** The job runs with `--render-spec`, so the machine renders the spec too. */
  renderSpec?: boolean;
  signal?: AbortSignal;
  /** Lexicons loaded already. */
  plugins?: readonly LexiconPlugin[];
  env?: NodeJS.ProcessEnv;
}

/** One applying job of a wave with a `runtime`, and the machine its runs get. */
export interface OpWaveMachine {
  /** The forge job that starts it. */
  job: string;
  wave: number;
  waveName: string;
  group?: string;
  share?: number;
  /** The lexicon and profile it runs under. */
  runtime: string;
  profile?: string;
  /** The machine's name, the same for every run: on Fly, the end of its token's subject. */
  machine: string;
  /** The machine is one the profile keeps, and any of them may take the job. */
  kept?: true;
}

/** The machines a runtime's profile keeps for its runs to take turns on, or `undefined` when each run gets one named for it. */
export type OpWaveKeptMachines = (runtime: { name: string; profile?: string }, repo: string) => readonly string[] | undefined;

/**
 * Reads {@link OpWaveKeptMachines} from the runtimes a spec's waves name,
 * through each lexicon's `opRuntime.machineNames`, with the project's config.
 */
export async function opWaveKeptMachines(spec: OpWavesSpec, options: { cwd?: string; plugins?: readonly LexiconPlugin[] } = {}): Promise<OpWaveKeptMachines> {
  const names = [...new Set(opWaveJobs(spec, "spec").flatMap((job) => opWaveJobRuntime(spec, job)?.name ?? []))];
  if (names.length === 0) return () => undefined;
  const { config } = await loadChantConfig(options.cwd ?? process.cwd());
  const missing = names.filter((n) => !options.plugins?.some((p) => p.name === n));
  const plugins = [...(options.plugins ?? []), ...(missing.length > 0 ? await loadPlugins(missing) : [])];
  return (runtime, repo) => plugins.find((p) => p.name === runtime.name)?.opRuntime?.machineNames?.({ repo, config, ...(runtime.profile !== undefined ? { profile: runtime.profile } : {}) });
}

/**
 * The machines a spec's waves apply on, for a product that prints the
 * identity of each stage. `repo` is the repository as the runtime clones it:
 * the profile's `repo`, else `origin`. An ssh remote is read as https.
 *
 * With `kept` ({@link opWaveKeptMachines}), a job whose profile keeps
 * machines gets an entry per machine, since any of them may take it.
 */
export function opWaveMachines(spec: OpWavesSpec, repo: string, options: { kept?: OpWaveKeptMachines } = {}): OpWaveMachine[] {
  return opWaveJobs(spec, "spec").flatMap((job) => {
    const runtime = opWaveJobRuntime(spec, job);
    if (!runtime) return [];
    const kept = options.kept?.(runtime, httpsRemote(repo));
    return (kept ?? [runMachineName(httpsRemote(repo), spec.name, opWaveHostUnit(job))]).map((machine) => ({
      job: job.jobName,
      wave: job.wave,
      waveName: job.waveName,
      ...(job.group !== undefined ? { group: job.group } : {}),
      ...(job.share !== undefined ? { share: job.share } : {}),
      runtime: runtime.name,
      ...(runtime.profile !== undefined ? { profile: runtime.profile } : {}),
      machine,
      ...(kept ? { kept: true as const } : {}),
    }));
  });
}

/** The variables a rendered wave job carries that change how the job runs, which the machine's job takes too. */
const CARRIED = [OP_WAVES_SPEC_COMMAND_ENV, OP_WAVES_SPEC_RUNS_ENV, "CHANT_LOCK_WAIT", "CHANT_LOCK_POLL", BEFORE_MERGE_PR_ENV, BEFORE_MERGE_HEAD_ENV, BEFORE_MERGE_DIGEST_ENV] as const;

/** Resolve the runtime `on` names for a wave's applying job. Throws when the project configures none that runs a command line. */
export async function opWaveHostOn(options: OpWaveHostOnOptions): Promise<OpWaveHost> {
  const { on } = options;
  const env = options.env ?? process.env;
  let plugin = options.plugins?.find((p) => p.name === on);
  if (!plugin) {
    const { config } = await loadChantConfig(options.cwd ?? process.cwd());
    const configured = lexiconNames(config.lexicons ?? []);
    if (!configured.includes(on)) {
      const further = (await findOpRuntime(on, options.plugins ?? [], configured, async (name) => (await loadPlugins([name]))[0])).plugin;
      if (further) {
        const instead = further.opRuntime?.runsCommands === true ? `. Use --on ${further.name}` : "";
        throw new Error(`--on ${on}: the ${on} runtime of lexicon "${further.name}" runs single Ops, and no waves${instead}`);
      }
      throw new Error(`--on ${on}: "${on}" is not a configured lexicon; chant.config.ts configures ${configured.length > 0 ? configured.join(", ") : "none"}`);
    }
    [plugin] = await loadPlugins([on]);
  }
  const provider = plugin?.opRuntime;
  if (!provider) throw new Error(`--on ${on}: lexicon "${on}" does not host Op runs`);
  if (provider.runsCommands !== true) throw new Error(`--on ${on}: the ${on} runtime does not run a command line, so a wave cannot apply on it`);
  const carried = Object.fromEntries(CARRIED.flatMap((name) => (env[name] ? [[name, env[name]!]] : [])));
  const bin = options.bin ?? activeProductWords().bin;
  return {
    provider,
    ...(options.profile !== undefined ? { profile: options.profile } : {}),
    ...(bin !== undefined ? { bin } : {}),
    ...(options.renderSpec ? { args: ["--render-spec"] } : {}),
    ...(Object.keys(carried).length > 0 ? { env: carried } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  };
}
