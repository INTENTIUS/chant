/**
 * A product's parsed config read against chant's vocabulary (#5710): every
 * finding of `productConfigProblems`, and the config with each vocabulary
 * key moved onto the spelling the rest of the product reads, so the checks,
 * the pipeline and the jobs see one shape.
 *
 * The product gives its moves as {@link SpellingRule}s and runs its own
 * checks on the config that comes back. Every problem is reported, so a
 * person fixes a file once.
 */

import { productConfigProblems, type ProductConfigProblem } from "../ci-product-words";

type Doc = Record<string, unknown>;
const isMap = (v: unknown): v is Doc => v !== null && typeof v === "object" && !Array.isArray(v);

/** One key moved from the vocabulary's spelling to the one the product reads. */
export interface SpellingMove {
  /** The key as written, dotted: `forge_url`, or `approval_rules.<rule>.count`, where `<rule>` is any name. */
  from: string;
  /** Where the product reads it. It may be inside `from` or hold it (`forge` to `forge.kind`, `pass.secrets` to `pass`), or be `from` itself, to change the value alone. */
  to: string;
  /** Move only a value this accepts. `parent` is the map `from`'s last key is in. */
  if?: (value: unknown, parent: Doc) => boolean;
  /** The value as the product reads it. */
  value?: (value: unknown) => unknown;
}

/** A move, or a function that changes the settings map it is given, which is a copy. */
export type SpellingRule = SpellingMove | ((settings: Doc) => void);

export interface NormaliseOptions {
  /** The product, as chant's vocabulary names it. */
  product: string;
  /**
   * Where the settings are. `single`: the file is one map of settings.
   * `projects`: each entry of `projects` is one, or the file itself when it
   * has none, and so is `defaults`. The keys beside `projects` are checked and
   * left as they are, since no project reads them.
   */
  layout: "single" | "projects";
  /** Applied in order, to each map of settings. */
  rules: readonly SpellingRule[];
  /** Which value the config keeps when both spellings are set. The pair is a problem either way. */
  whenBoth: "from" | "to";
}

/** `earlier`: a spelling still accepted, a warning. `unsupported`: a vocabulary key the product does not read, a warning. `pair`: a key set beside its earlier spelling. `value`: a value outside the vocabulary. */
export type NormaliseProblem = ProductConfigProblem & { kind: "earlier" | "unsupported" | "pair" | "value" };

export interface NormalisedConfig {
  config: Doc;
  /** Every problem, errors and warnings, in the order of the settings maps. */
  problems: NormaliseProblem[];
}

const own = (map: Doc, key: string): boolean => Object.prototype.hasOwnProperty.call(map, key);

interface Hit {
  path: string[];
  names: Record<string, string>;
}

/** Each concrete path `pattern` reaches in `doc`, with what its `<name>`s stand for. */
function hits(doc: unknown, pattern: readonly string[], path: string[] = [], names: Record<string, string> = {}): Hit[] {
  const [head, ...rest] = pattern;
  if (head === undefined) return [{ path, names }];
  if (!isMap(doc)) return [];
  if (head.startsWith("<")) return Object.keys(doc).flatMap((k) => hits(doc[k], rest, [...path, k], { ...names, [head]: k }));
  return own(doc, head) ? hits(doc[head], rest, [...path, head], names) : [];
}

const at = (doc: unknown, path: readonly string[]): unknown => path.reduce<unknown>((d, k) => (isMap(d) && own(d, k) ? d[k] : undefined), doc);
const has = (doc: Doc, path: readonly string[]): boolean => {
  const parent = at(doc, path.slice(0, -1));
  return isMap(parent) && own(parent, path.at(-1)!);
};
const within = (inner: readonly string[], outer: readonly string[]): boolean => inner.length > outer.length && outer.every((k, i) => inner[i] === k);
const targetOf = (to: string, names: Record<string, string>): string[] => to.split(".").map((k) => names[k] ?? k);

function set(doc: Doc, path: readonly string[], value: unknown, over: boolean): void {
  let map = doc;
  for (const k of path.slice(0, -1)) {
    if (!isMap(map[k])) {
      // A value where the product reads a map: the winner of the pair stays.
      if (map[k] !== undefined && !over) return;
      map[k] = {};
    }
    map = map[k] as Doc;
  }
  const last = path.at(-1)!;
  if (over || !own(map, last)) map[last] = value;
}

function apply(doc: Doc, rule: SpellingMove, whenBoth: "from" | "to"): void {
  for (const { path, names } of hits(doc, rule.from.split("."))) {
    const parent = at(doc, path.slice(0, -1)) as Doc;
    const last = path.at(-1)!;
    const raw = parent[last];
    if (rule.if && !rule.if(raw, parent)) continue;
    const value = rule.value ? rule.value(raw) : raw;
    const to = targetOf(rule.to, names);
    if (to.join("\0") === path.join("\0")) parent[last] = value;
    else if (within(to, path)) {
      // Into the key's own map: `forge: x` to `forge: { kind: x }`.
      parent[last] = to.slice(path.length).reduceRight<unknown>((v, k) => ({ [k]: v }), value);
    } else {
      delete parent[last];
      // Out of the map that holds it, the value takes the map's place.
      set(doc, to, value, whenBoth === "from" || within(path, to));
    }
  }
}

/** The pairs under a varying name, which chant's check does not look for. */
function namedPairs(doc: Doc, rules: readonly SpellingRule[]): NormaliseProblem[] {
  return rules.flatMap((rule) => {
    if (typeof rule === "function" || !rule.from.includes("<")) return [];
    return hits(doc, rule.from.split(".")).flatMap(({ path, names }): NormaliseProblem[] => {
      const to = targetOf(rule.to, names);
      if (to.join("\0") === path.join("\0") || within(to, path) || within(path, to) || !has(doc, to)) return [];
      const key = path.join(".");
      return [{ level: "error", kind: "pair", path: to.join("."), key: rule.from, message: `and ${key} are both set; set ${key} alone` }];
    });
  });
}

function problemsOf(settings: Doc, where: string, o: NormaliseOptions): NormaliseProblem[] {
  const kindOf = (p: ProductConfigProblem): NormaliseProblem["kind"] => (p.level === "warning" ? (p.message === `is not supported by ${o.product}` ? "unsupported" : "earlier") : p.message.includes("are both set") ? "pair" : "value");
  const found = productConfigProblems(settings, { product: o.product }).map((p): NormaliseProblem => ({ ...p, kind: kindOf(p) }));
  return [...found, ...namedPairs(settings, o.rules)].map((p) => (where === "" ? p : { ...p, path: `${where}.${p.path}` }));
}

/** `config` in the spelling the product reads, and every problem the vocabulary finds in it as written. The input is not changed. */
export function normaliseProductConfig(config: Readonly<Doc>, options: NormaliseOptions): NormalisedConfig {
  const problems: NormaliseProblem[] = [];
  const read = (settings: Doc, where: string): Doc => {
    problems.push(...problemsOf(settings, where, options));
    const out = structuredClone(settings);
    for (const rule of options.rules) {
      if (typeof rule === "function") rule(out);
      else apply(out, rule, options.whenBoth);
    }
    return out;
  };
  if (options.layout === "single") return { config: read(config, ""), problems };
  const { defaults, projects, ...rest } = config;
  if (isMap(projects)) problems.push(...problemsOf(rest, "", options));
  const out: Doc = isMap(projects)
    ? { ...structuredClone(rest), projects: Object.fromEntries(Object.entries(projects).map(([k, s]) => [k, isMap(s) ? read(s, `projects["${k}"]`) : s])) }
    : { ...read(rest, ""), ...(projects !== undefined ? { projects } : {}) };
  if (defaults !== undefined) out.defaults = isMap(defaults) ? read(defaults, "defaults") : defaults;
  return { config: out, problems };
}
