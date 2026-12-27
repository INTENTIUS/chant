/**
 * Where a release applies in each environment (#5677): the Terraform root or
 * the Pulumi stack each of its components is there.
 *
 * A release names components, and an environment holds one target of each. A
 * lexicon behind a CI product answers which target belongs to which
 * component and environment in its `./release-targets` module, a
 * {@link ReleaseTargetsHook}: a Terraform root by its directory, a Pulumi
 * stack by its project and name. The join is here, once: a target named in
 * the product's config wins over the lexicon's reading, and each component
 * takes one target per environment.
 *
 * {@link releaseTargetRun} gives a stage's waves those targets, with the
 * component each run's release record goes under, so a rollback finds the
 * component whichever environment it applied in. Pure.
 */

import type { OpWaveRun } from "../op/op-waves";

/** What a product knows of its targets. */
export interface ReleaseTargetsInput {
  /** The environments a release moves through, first to last. */
  environments: readonly string[];
  /** Every target, as its engine names it: a root's directory, or `<project>/<stack>`. */
  units: readonly string[];
  /** Targets a config names: environment, then component, then the target. */
  targets?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** The environment the config puts a target in, such as by a glob. Undefined: the lexicon reads it from the target's name. */
  environmentOf?: (unit: string) => string | undefined;
  /**
   * The config key that names a component's target in an environment, as the
   * product writes it, such as `environments.prod.targets.net`; without a
   * component, the key of the environment's targets. The problems name it.
   * Default `targets.<environment>.<component>`.
   */
  targetKey?: (environment: string, component?: string) => string;
}

/** One component and its target in each environment it has one in. */
export interface ReleaseComponentTargets {
  component: string;
  byEnvironment: Record<string, string>;
}

export interface ReleaseTargets {
  /** The components, by name. */
  components: ReleaseComponentTargets[];
  /** Why the map is not settled. Empty when each component has one target per environment it needs one in. */
  problems: string[];
  /** Differences that leave the map settled, such as a component one environment alone has. */
  notes: string[];
}

/** A lexicon's `./release-targets`. */
export type ReleaseTargetsHook = (input: ReleaseTargetsInput) => ReleaseTargets;

/** Where a lexicon reads a target to belong. `exact`: its name is the environment's, which wins over a name that only holds it. */
export interface ReleasePlace {
  component: string;
  environment?: string;
  exact?: boolean;
}

/** What differs between engines. */
export interface ReleaseTargetsEngine {
  /** What one target is called: `root` or `stack`. */
  noun: string;
  /** The component and environment of a target. `environment` is the one the config gave it, when it gave one. */
  place(unit: string, environments: readonly string[], environment: string | undefined): ReleasePlace;
  /** Whether every component needs a target in every environment, and every target an environment. Otherwise a gap is a note. */
  complete: boolean;
}

/** The map a lexicon's hook answers, joined from its reading of each target. */
export function mapReleaseTargets(input: ReleaseTargetsInput, engine: ReleaseTargetsEngine): ReleaseTargets {
  const { environments, targets = {} } = input;
  const problems: string[] = [];
  const notes: string[] = [];
  const gap = engine.complete ? problems : notes;
  const keyOf = (env: string, component: string): string => input.targetKey?.(env, component) ?? `targets.${env}.${component}`;
  // A target that is ambiguous or named wrongly is one problem, so what only follows from it is left out.
  const unsettled = new Set<string>();
  const placed = [...input.units].sort().map((unit) => ({ unit, ...engine.place(unit, environments, input.environmentOf?.(unit)) }));
  const components = [...new Set(placed.map((p) => p.component))].sort();
  for (const [env, named] of Object.entries(targets)) {
    if (!environments.includes(env)) problems.push(`${input.targetKey?.(env) ?? "targets"} names environment ${env}, which is not one of ${environments.join(", ")}`);
    for (const component of Object.keys(named)) if (!components.includes(component)) problems.push(`${keyOf(env, component)} names a component with no ${engine.noun}; the components are ${components.join(", ") || "none"}`);
  }
  const out: ReleaseComponentTargets[] = [];
  for (const component of components) {
    const own = placed.filter((p) => p.component === component);
    const byEnvironment: Record<string, string> = {};
    const candidates = new Set<string>();
    const unsettle = (env: string): void => {
      unsettled.add(env);
      for (const p of own) if (p.environment === env) candidates.add(p.unit);
    };
    for (const env of environments) {
      const named = targets[env]?.[component];
      if (named !== undefined) {
        const unit = own.find((p) => p.unit === named || p.unit === `${component}/${named}`)?.unit;
        if (unit) byEnvironment[env] = unit;
        else {
          problems.push(`${keyOf(env, component)} is ${named}, which is not a ${engine.noun} of ${component}; it has ${own.map((p) => p.unit).join(", ")}`);
          unsettle(env);
        }
        continue;
      }
      const there = own.filter((p) => p.environment === env);
      const exact = there.filter((p) => p.exact);
      const found = exact.length > 0 ? exact : there;
      if (found.length === 1) byEnvironment[env] = found[0]!.unit;
      else if (found.length === 0) gap.push(`${component} has no ${engine.noun} in environment ${env}`);
      else {
        problems.push(`${component} is ${found.map((p) => p.unit).join(" and ")} in environment ${env}, and a release applies one ${engine.noun} of a component there; name one under ${keyOf(env, component)}`);
        unsettle(env);
      }
    }
    for (const { unit } of own) {
      const envs = Object.keys(byEnvironment).filter((e) => byEnvironment[e] === unit);
      if (envs.length === 0 && !candidates.has(unit)) gap.push(`${unit} is no environment's ${engine.noun}`);
      if (envs.length > 1) problems.push(`${unit} is the ${engine.noun} of ${envs.join(" and ")}; each environment takes one of its own`);
    }
    if (Object.keys(byEnvironment).length > 0) out.push({ component, byEnvironment });
  }
  for (const env of environments) if (!unsettled.has(env) && !out.some((c) => c.byEnvironment[env] !== undefined)) problems.push(`environment ${env} has no ${engine.noun}, so a release applies nothing there`);
  return { components: out, problems, notes };
}

/** The target `component` has in `environment`, or undefined when it has none. */
export function releaseTargetOf(map: Pick<ReleaseTargets, "components">, component: string, environment: string): string | undefined {
  return map.components.find((c) => c.component === component)?.byEnvironment[environment];
}

/**
 * The run a stage has for a run of the merge path's waves, for
 * `wavesPerStage`: the stage's own target, with its release record under
 * the stage and the component. A run of another environment's target has no
 * run in the stage, or with `moveFrom` (the environment the waves are
 * written for) the run of the same component's target there. `dependsOn`
 * follows its targets.
 */
export function releaseTargetRun(map: Pick<ReleaseTargets, "components">, options: { moveFrom?: string } = {}): (run: OpWaveRun, stage: string) => OpWaveRun | undefined {
  const at = new Map(map.components.flatMap((c) => Object.entries(c.byEnvironment).map(([environment, unit]) => [unit, { component: c.component, environment }] as const)));
  const inStage = (target: string, stage: string): { target: string; component: string } | undefined => {
    const own = at.get(target);
    if (!own || (own.environment !== stage && own.environment !== options.moveFrom)) return undefined;
    const there = releaseTargetOf(map, own.component, stage);
    return there === undefined ? undefined : { target: there, component: own.component };
  };
  return (run, stage) => {
    const there = inStage(run.target, stage);
    if (!there) return undefined;
    const { dependsOn, ...rest } = run;
    const deps = (dependsOn ?? []).flatMap((d) => inStage(d, stage)?.target ?? []);
    return { ...rest, target: there.target, ...(deps.length > 0 ? { dependsOn: deps } : {}), release: { ...run.release, env: stage, component: there.component } };
  };
}
