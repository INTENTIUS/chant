/**
 * The order a CI product's `init` gives its waves (the product contract's
 * `stage.wave order`): by environment, dev before staging before prod, and
 * inside each environment by dependency, a target after every one it reads.
 *
 * A dependency is always kept. A target that reads one of a later
 * environment moves to that environment's waves, and `moved` names it, since
 * the environment order alone would apply it before what it reads.
 */

/** The environments in the order a change usually goes through them. */
export const ENVIRONMENT_ORDER: readonly string[] = Object.freeze(["local", "dev", "development", "sandbox", "test", "testing", "qa", "ci", "stage", "staging", "preprod", "uat", "prod", "production"]);

/** One target: a root, a stack, a database, with the environment it belongs to. */
export interface OrderedTarget {
  target: string;
  /** Absent for a target of no environment, such as a shared network. Those apply first. */
  environment?: string;
}

/** `reader` applies after `upstream`: it reads its outputs, or the config says so. */
export interface TargetEdge {
  reader: string;
  upstream: string;
}

export interface WaveOrderInput<T extends OrderedTarget> {
  targets: readonly T[];
  edges: readonly TargetEdge[];
  /** The environments first to last, such as the config's `promotion`. One it leaves out comes where {@link ENVIRONMENT_ORDER} puts it among the rest, after these. */
  environments?: readonly string[];
  /** The targets of a first wave of their own. */
  canary?: readonly string[];
  /** `environment`, the default, or `dependency`: layers over every target, whatever its environment. */
  by?: "environment" | "dependency";
}

export interface OrderedWaves<T extends OrderedTarget> {
  /** Each wave's name (`canary`, `dev`, `dev-2`, or `wave-<n>` with no environment) and its targets, in the order given. */
  waves: { name: string; targets: T[] }[];
  /** A target that applies with a later environment than its own, for what it reads. */
  moved: { target: string; from: string | undefined; to: string | undefined; because: string }[];
  /** Edges no order meets, each with the reason: a cycle, or a canary that reads a target of a later wave. */
  unmet: (TargetEdge & { why: string })[];
}

/** Where an environment comes: the listed ones in order, any other between staging and prod. */
export function environmentRank(environment: string): number {
  const at = ENVIRONMENT_ORDER.indexOf(environment.toLowerCase());
  return at >= 0 ? at : ENVIRONMENT_ORDER.indexOf("prod") - 0.5;
}

const WAVE_NAME = /^[a-z0-9][a-z0-9-]*$/;

/** The waves of `targets`. See the module comment. */
export function orderTargetWaves<T extends OrderedTarget>(input: WaveOrderInput<T>): OrderedWaves<T> {
  const { targets, by = "environment", environments = [], canary = [] } = input;
  const byName = new Map(targets.map((t) => [t.target, t]));
  const edges = input.edges.filter((e) => e.reader !== e.upstream && byName.has(e.reader) && byName.has(e.upstream));
  const ups = new Map<string, string[]>();
  for (const e of edges) ups.set(e.reader, [...(ups.get(e.reader) ?? []), e.upstream]);
  const unmet: OrderedWaves<T>["unmet"] = [];
  const moved: OrderedWaves<T>["moved"] = [];

  // The groups in order: no environment, the environments named, then the others by rank and name.
  const named = [...new Set(targets.flatMap((t) => (t.environment === undefined ? [] : [t.environment])))];
  const place = (e: string): number => (environments.includes(e) ? environments.indexOf(e) - environments.length : environmentRank(e));
  const groups: (string | undefined)[] = by === "dependency" ? [undefined] : [undefined, ...named.sort((a, b) => place(a) - place(b) || a.localeCompare(b))];
  const isCanary = (t: string): boolean => canary.includes(t);
  const ownGroup = (t: string): number => (by === "dependency" ? 0 : groups.indexOf(byName.get(t)!.environment));

  // Each target's place is its group and its layer there: after everything it reads. The canary keeps its first wave.
  const settled = new Map<string, { group: number; layer: number }>();
  const open = new Set<string>();
  const settle = (t: string): { group: number; layer: number } => {
    const known = settled.get(t);
    if (known) return known;
    open.add(t);
    let at = { group: isCanary(t) ? -1 : ownGroup(t), layer: 0 };
    let because: string | undefined;
    for (const u of ups.get(t) ?? []) {
      if (open.has(u)) {
        unmet.push({ reader: t, upstream: u, why: `${t} and ${u} read each other` });
        continue;
      }
      const up = settle(u);
      if (isCanary(t) && !isCanary(u)) {
        unmet.push({ reader: t, upstream: u, why: `${t} is a canary, which applies before ${u}` });
        continue;
      }
      if (up.group > at.group) {
        at = { group: up.group, layer: up.layer + 1 };
        because = u;
      } else if (up.group === at.group) at = { group: at.group, layer: Math.max(at.layer, up.layer + 1) };
    }
    open.delete(t);
    settled.set(t, at);
    if (because !== undefined) moved.push({ target: t, from: byName.get(t)!.environment, to: groups[at.group], because });
    return at;
  };
  for (const t of targets) settle(t.target);

  const waves: OrderedWaves<T>["waves"] = [];
  for (let group = -1; group < groups.length; group++) {
    const own = targets.filter((t) => settled.get(t.target)!.group === group);
    const layers = [...new Set(own.map((t) => settled.get(t.target)!.layer))].sort((a, b) => a - b);
    layers.forEach((layer, i) => {
      const base = group === -1 ? "canary" : groups[group]?.toLowerCase();
      const name = base !== undefined && WAVE_NAME.test(base) ? (i === 0 ? base : `${base}-${i + 1}`) : `wave-${waves.length + 1}`;
      waves.push({ name, targets: own.filter((t) => settled.get(t.target)!.layer === layer) });
    });
  }
  return { waves, moved, unmet };
}
