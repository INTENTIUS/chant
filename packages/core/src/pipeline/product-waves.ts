/**
 * Each stage's waves from the merge path's (#5710), for a product that hands
 * `pipelineFromConfig` its `waves`. A merge-path wave is cut to the runs a
 * stage has: the runs that belong to it, or each run moved to the target it
 * updates there.
 */

import type { OpWave, OpWaveRun } from "../op/op-waves";
import type { PipelineGate, PipelineWave } from "./spec";

export interface WavesPerStageOptions {
  /** The stages, first to last. */
  stages: readonly string[];
  /** The merge path's waves, in order. */
  waves: readonly OpWave[];
  /** The run a stage has for a merge path's run, or undefined when it has none. */
  run(run: OpWaveRun, stage: string, wave: OpWave): OpWaveRun | undefined;
  /** What a stage does with a wave none of its runs is in. */
  empty: "drop" | "keep";
  /** The name of a stage's `n`th wave, from 1. Default: the merge path's wave's own. */
  name?: (n: number) => string;
  /** Order each wave's runs by target. Default: as the merge path has them. */
  sort?: boolean;
  /** The wave's other settings in the stage. Default: the merge path's wave's own. Its `name` and `runs` are set here. */
  wave?: (wave: OpWave, runs: readonly OpWaveRun[], stage: string) => Partial<PipelineWave>;
  /** Mark a stage's first wave `canary` when this accepts each of its targets. `pipelineFromConfig`'s `canary: "where-it-holds"` then takes the mark off where chant would refuse it. */
  canary?: (target: string, stage: string) => boolean;
}

/** Each stage's waves by stage name, as `pipelineFromConfig` takes them. A stage with no run and `empty: "drop"` gets an empty list. */
export function wavesPerStage(o: WavesPerStageOptions): Record<string, PipelineWave[]> {
  const of = (stage: string): PipelineWave[] => {
    const cut = o.waves
      .map((wave) => ({ wave, runs: (wave.runs ?? []).flatMap((r) => o.run(structuredClone(r), stage, wave) ?? []) }))
      .filter(({ runs }) => runs.length > 0 || o.empty === "keep");
    return cut.map(({ wave, runs }, i) => {
      const own: Partial<PipelineWave> = o.wave ? o.wave(structuredClone(wave), runs, stage) : structuredClone(wave);
      if (o.canary) delete own.canary;
      const marked = o.canary !== undefined && i === 0 && runs.length > 0 && runs.every((r) => o.canary!(r.target, stage));
      const ordered = o.sort ? [...runs].sort((a, b) => (a.target < b.target ? -1 : a.target > b.target ? 1 : 0)) : runs;
      return { ...own, name: o.name ? o.name(i + 1) : wave.name, runs: ordered, ...(marked ? { canary: true } : {}) };
    });
  };
  return Object.fromEntries(o.stages.map((s) => [s, of(s)]));
}

const STRICTNESS: Readonly<Record<string, number>> = { never: 0, "on-destructive": 1, always: 2 };

/** The strictest of the runs' own gate policies, for the wave they share: `always`, then `on-destructive`, then `never`. Undefined when none sets one, so the stage's gate holds. */
export function strictestGate(policies: Iterable<NonNullable<PipelineGate["policy"]> | undefined>): PipelineGate["policy"] | undefined {
  let out: PipelineGate["policy"] | undefined;
  for (const p of policies) if (p !== undefined && (out === undefined || STRICTNESS[p]! > STRICTNESS[out]!)) out = p;
  return out;
}
