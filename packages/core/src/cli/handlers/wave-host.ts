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
import { OP_WAVES_SPEC_COMMAND_ENV, OP_WAVES_SPEC_RUNS_ENV } from "../../op/op-waves-render-spec";
import type { OpWaveHost } from "../../op/op-waves-host";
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

/** The variables a rendered wave job carries that change how the job runs, which the machine's job takes too. */
const CARRIED = [OP_WAVES_SPEC_COMMAND_ENV, OP_WAVES_SPEC_RUNS_ENV, "CHANT_LOCK_WAIT", "CHANT_LOCK_POLL"] as const;

/** Resolve the runtime `on` names for a wave's applying job. Throws when the project configures none that runs a command line. */
export async function opWaveHostOn(options: OpWaveHostOnOptions): Promise<OpWaveHost> {
  const { on } = options;
  const env = options.env ?? process.env;
  let plugin = options.plugins?.find((p) => p.name === on);
  if (!plugin) {
    const { config } = await loadChantConfig(options.cwd ?? process.cwd());
    const configured = lexiconNames(config.lexicons ?? []);
    if (!configured.includes(on)) {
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
