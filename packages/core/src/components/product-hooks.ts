/**
 * A product's hooks, carried from the declaration's `ci.hooks` into its waves
 * spec (#5709), so chant runs them on every path: `pr-plan` and `pr-apply`
 * read the declaration at base (#4288), and a wave job runs the spec's own
 * `hooks`, read at the merge's first parent (#3762). A product calls
 * {@link withDeclarationHooks} where it writes the spec, and runs no hook
 * itself. Moved from plywood's stage-hooks.ts.
 *
 * The copy is the hooks chant's pull request jobs run at `root`
 * ({@link prLoopHooksOf}: the top level's, then those of the member at
 * `.`). The check hooks stay in the declaration, for the check job. A pull
 * request job matches a hook's `targets` against component names, and a wave
 * against its runs' targets, so a product whose two names differ gives
 * `nameOf`: a hook's patterns select by that name, and the copy names the
 * matching runs' targets in their place. A hook that matches none of the
 * waves' runs is left out.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { opWaveHookRuns, type OpWaveHook, type OpWaveHookMoment, type OpWaveHooks, type OpWavesSpec } from "../op/op-waves";
import { parseDeclaration } from "../workspace/declaration";
import { memberAtCwd } from "../workspace/security";
import { prLoopHooksOf } from "./pr-hooks";

/** The declaration's file names, in the order chant looks. */
export const DECLARATION_FILES = ["chant.workspace.json", "chant.workspace.jsonc"] as const;

/** A declaration's text and file name. */
export interface DeclarationText {
  text: string;
  file: string;
}

/** Hooks by pull request moment, as {@link prLoopHooksOf} gives them. */
export type MomentHooks = Partial<Record<OpWaveHookMoment, OpWaveHook[]>>;

/** How {@link withDeclarationHooks} reads a run's target. */
export interface WaveHookOptions {
  /** The component name a hook's `targets` match a run by, such as plywood's `shop-dev` for `shop/dev`. Default: the run's target. */
  nameOf?: (target: string) => string;
}

/** Each moment and its place in a waves spec's `hooks`. */
const SPEC_PLACE: Readonly<Record<OpWaveHookMoment, readonly ["before" | "after", string]>> = {
  "before-observe": ["before", "observe"],
  "before-plan": ["before", "plan"],
  "after-plan": ["after", "plan"],
  "after-gate": ["after", "gate"],
  "before-apply": ["before", "apply"],
  "after-apply": ["after", "apply"],
};

/** The declaration under `root`, or undefined when there is none. */
export function readDeclarationText(root: string): DeclarationText | undefined {
  for (const file of DECLARATION_FILES) {
    const path = join(root, file);
    if (existsSync(path)) return { text: readFileSync(path, "utf8"), file };
  }
  return undefined;
}

/** The hooks chant's pull request jobs run at `root` from `declaration`, by moment. Throws chant's message on a declaration it does not read. */
export function rootHooksOf(declaration: DeclarationText, root: string): MomentHooks {
  const parsed = parseDeclaration(declaration.text, declaration.file);
  return prLoopHooksOf(parsed, memberAtCwd({ declaration: parsed, rootOnDisk: root }, root));
}

/** The waves spec's `hooks` for `hooks`, over the runs `spec`'s waves apply. Undefined when none is left. */
export function waveSpecHooksOf(hooks: MomentHooks, spec: Pick<OpWavesSpec, "waves">, options: WaveHookOptions = {}): OpWaveHooks | undefined {
  const nameOf = options.nameOf ?? ((target: string) => target);
  const runs = (spec.waves ?? []).flatMap((w) => (w.runs ?? []).map((r) => ({ target: nameOf(r.target), run: r.target })));
  const waveHook = (hook: OpWaveHook): OpWaveHook | undefined => {
    if (!hook.targets) return structuredClone(hook);
    const matched = [...new Set(opWaveHookRuns(hook, runs).map((r) => r.run))];
    return matched.length > 0 ? { ...structuredClone(hook), targets: matched } : undefined;
  };
  const out: { before?: Record<string, OpWaveHook[]>; after?: Record<string, OpWaveHook[]> } = {};
  for (const [moment, [side, stage]] of Object.entries(SPEC_PLACE) as Array<[OpWaveHookMoment, readonly ["before" | "after", string]]>) {
    const list = (hooks[moment] ?? []).map(waveHook).filter((h): h is OpWaveHook => h !== undefined);
    if (list.length > 0) (out[side] ??= {})[stage] = list;
  }
  return Object.keys(out).length > 0 ? (out as OpWaveHooks) : undefined;
}

/**
 * `spec` with its top-level `hooks` set from `declaration`'s `ci.hooks`. The
 * spec's `hooks.apply.runBy` and each wave's own hooks stay as they are, and
 * a hook the declaration no longer names goes. Without a declaration the
 * spec comes back unchanged.
 */
export function withDeclarationHooks<T extends OpWavesSpec | undefined>(spec: T, declaration: DeclarationText | undefined, root: string, options: WaveHookOptions = {}): T {
  if (!declaration || !spec) return spec;
  const hooks = waveSpecHooksOf(rootHooksOf(declaration, root), spec, options);
  const runBy = spec.hooks?.apply;
  const { hooks: _old, ...rest } = spec;
  if (!hooks && !runBy) return rest as T;
  const next: OpWaveHooks = { ...hooks, ...(runBy ? { apply: structuredClone(runBy) } : {}) };
  // `hooks` goes before `waves`, where a person reading the file looks for it.
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) {
    if (k === "waves") out.hooks = next;
    out[k] = v;
  }
  return ("hooks" in out ? out : { ...out, hooks: next }) as unknown as T;
}
