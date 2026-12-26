/**
 * The wave plan of a rollout: which roots move in which pull request.
 *
 * The declared canaries form wave 1. Every other root lands in the earliest
 * wave after every root it depends on, the Kahn layering
 * `chant components fan-out` uses. A canary that depends on a root outside
 * the canaries is refused, since wave 1 would apply before what it reads. A
 * dependency on a root outside the rollout orders nothing: it is not moving.
 *
 * It imports the layering alone, so it bundles into an action or a function.
 */
import { kahnLayers } from "../components/layers";

/** One root in a rollout. `root` is its directory, relative to the repository, with `/` separators. */
export interface PinRoot {
  root: string;
  /** Roots this one reads, by directory. They land in an earlier wave. */
  dependsOn?: string[];
  /**
   * The TypeScript file a generated root is built from, for an engine whose
   * pin edit goes to the declaration there.
   */
  tsSource?: string;
}

/** One wave: its number from 1, whether the declared canaries form it, and its roots, sorted. */
export interface PinWave {
  wave: number;
  canary: boolean;
  roots: string[];
}

/** Thrown when the roots cannot be split into waves. The message names the roots. */
export class PinWavePlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PinWavePlanError";
  }
}

/** Canaries first, then dependency order. */
export function planPinWaves(roots: readonly PinRoot[], canaries: readonly string[] = []): PinWave[] {
  const names = new Set(roots.map((r) => r.root));
  for (const c of canaries) {
    if (!names.has(c)) throw new PinWavePlanError(`canary ${c} is not a root of this rollout (roots: ${[...names].sort().join(", ") || "none"})`);
  }
  const canarySet = new Set(canaries);
  const deps = new Map<string, Set<string>>();
  for (const r of roots) deps.set(r.root, new Set((r.dependsOn ?? []).filter((d) => names.has(d) && d !== r.root)));

  for (const c of canarySet) {
    const outside = [...deps.get(c)!].filter((d) => !canarySet.has(d));
    if (outside.length > 0) throw new PinWavePlanError(`canary ${c} depends on ${outside.join(", ")}, which is not a canary, so wave 1 would move it first`);
  }

  const waves: PinWave[] = [];
  if (canarySet.size > 0) waves.push({ wave: 1, canary: true, roots: [...canarySet].sort() });
  const rest = new Map([...deps].filter(([n]) => !canarySet.has(n)).map(([n, d]) => [n, new Set([...d].filter((x) => !canarySet.has(x)))]));
  const layered = kahnLayers(rest);
  if (layered.cycle) throw new PinWavePlanError(`dependency cycle among roots: ${layered.cycle.join(", ")}`);
  for (const layer of layered.waves) waves.push({ wave: waves.length + 1, canary: false, roots: layer });
  return waves;
}

/**
 * Keep only the roots in `keep`, renumbering the waves and dropping any left
 * empty: a wave plan made elsewhere covers every root it was given, and the
 * rollout moves only the ones at the old or new pin.
 */
export function restrictWaves(waves: readonly PinWave[], keep: ReadonlySet<string>): PinWave[] {
  const out: PinWave[] = [];
  for (const w of waves) {
    const roots = w.roots.filter((r) => keep.has(r));
    if (roots.length > 0) out.push({ wave: out.length + 1, canary: w.canary, roots });
  }
  return out;
}

/** One project's roots in a rollout. */
export interface ProjectRoots {
  key: string;
  roots: string[];
  /** The roots each one depends on, by directory. */
  dependsOn: ReadonlyMap<string, ReadonlySet<string>>;
  /** The roots of the first wave. */
  canary: string[];
  /** Roots that move right after the canaries, such as ones pinned to a yanked version. */
  first?: string[];
}

/** One project's share of a wave: one pull request. */
export interface RolloutWavePart {
  project: string;
  roots: string[];
}

export interface RolloutWave {
  wave: number;
  canary: boolean;
  parts: RolloutWavePart[];
}

/**
 * The waves across one project or many. Wave 1 holds every project's
 * canaries. The roots in `first` come next, when every root they depend on
 * is a canary; one that waits on another root keeps its place in the
 * dependency order. Each project's other waves follow, one project after
 * another, since no dependency is read across projects.
 */
export function planRolloutWaves(projects: readonly ProjectRoots[]): RolloutWave[] {
  const canaries: RolloutWavePart[] = [];
  const firsts: RolloutWavePart[] = [];
  const rest: { project: string; layers: string[][] }[] = [];
  for (const p of projects) {
    const inRollout = new Set(p.roots);
    const canary = p.canary.filter((r) => inRollout.has(r));
    const planned = planPinWaves(p.roots.map((root) => ({ root, dependsOn: [...(p.dependsOn.get(root) ?? [])] })), canary);
    if (canary.length > 0) canaries.push({ project: p.key, roots: planned[0]!.roots });
    const first = (p.first ?? [])
      .filter((r) => inRollout.has(r) && !canary.includes(r))
      .filter((r) => [...(p.dependsOn.get(r) ?? [])].every((d) => d === r || !inRollout.has(d) || canary.includes(d)))
      .sort();
    if (first.length > 0) firsts.push({ project: p.key, roots: first });
    const layers = planned.filter((w) => !w.canary).map((w) => w.roots.filter((r) => !first.includes(r))).filter((l) => l.length > 0);
    rest.push({ project: p.key, layers });
  }
  const waves: RolloutWave[] = [];
  if (canaries.length > 0) waves.push({ wave: 1, canary: true, parts: canaries });
  if (firsts.length > 0) waves.push({ wave: waves.length + 1, canary: false, parts: firsts });
  for (const { project, layers } of rest) for (const roots of layers) waves.push({ wave: waves.length + 1, canary: false, parts: [{ project, roots }] });
  return waves;
}
