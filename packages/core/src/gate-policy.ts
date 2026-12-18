/**
 * Gate-time policy (#4294): a policy engine run over a plan's change set,
 * with the policy read at base, whose rules deny a plan or hold it for a
 * person.
 *
 * The engine is any command that prints conftest's JSON result
 * (`conftest test --output json`) or OPA's (`opa eval --format json`). The
 * rules are counted as conftest counts them:
 *
 * - `deny`, `violation`, `deny_<name>` and `violation_<name>` deny the plan.
 *   A denied plan applies only under an override that counts
 *   (`./override-gate.ts`), on top of the gate's own approval.
 * - `hold` and `hold_<name>` hold the plan: it waits for a person's approval
 *   of its digest, even where the gate would let it through without one.
 *   conftest runs only deny and warn rules, so a hold needs the opa shape.
 *
 * conftest reads only rules whose value is a set or an array; a complete
 * deny rule or a hold rule under conftest is an error, since it would pass
 * even when it matches (#5661, `gatePolicyUnreadRulesProblem`). conftest
 * also skips a set item that is not a message, so chant runs one more rule
 * beside the policy that names each such item, and the run is an error
 * (#5665).
 * - `warn` and `warn_<name>` are advice. They fail nothing.
 *
 * There is no outcome that lets a plan apply with nobody approving it: a
 * non-empty change set always waits for a person (ws-104, ws-080). A rule
 * named `allow_unattended` is read as no rule at all.
 *
 * A policy that cannot run, or gives no answer this module can read, is an
 * error, and the caller stops the apply: no path waives a policy.
 *
 * Like `./override-gate.ts` this module reads what it is handed and imports
 * only node built-ins, so a product can bundle it into one file
 * (`gate-policy-bundle.test.ts`). The pull-request jobs' use of it is in
 * `./components/pr-policy.ts`.
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

// `ci.policy.source` (#4613): its shape and check, here so this module
// bundles alone (#4294). `./policy-source.ts` fetches it.

/** `ci.policy.source`: where the shared rules live. */
export interface GatePolicySource {
  /** The repository: an `https://`, `http://`, `ssh://` or `file://` URL, or `git@<host>:<path>`. */
  repo: string;
  /** A tag, a branch or a full commit. */
  ref: string;
  /** The Rego directory inside the repository. Default `policy`. */
  path?: string;
}

/** The source as fetched: what a report and a decision record. */
export interface ResolvedGatePolicySource {
  /** The repository, with any user and password left out. */
  repo: string;
  ref: string;
  /** The commit the ref named when the job fetched it. */
  commit: string;
  /** The Rego directory inside the repository. */
  path: string;
}

const REPO = /^(https?:\/\/[^\s/]+\/\S+|ssh:\/\/[^\s/]+\/\S+|file:\/\/\/?\S+|[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:\S+)$/;
const REF = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** `source`, checked. Throws with what is wrong. `where` names it, such as `ci.policy.source`. */
export function assertGatePolicySource(where: string, raw: unknown): asserts raw is GatePolicySource {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${where} must be { repo, ref, path? }`);
  const o = raw as Record<string, unknown>;
  for (const key of Object.keys(o)) {
    if (key !== "repo" && key !== "ref" && key !== "path") throw new Error(`${where}.${key} is not a setting; the settings are repo, ref and path`);
  }
  if (typeof o.repo !== "string" || !REPO.test(o.repo) || o.repo.startsWith("-")) {
    throw new Error(`${where}.repo must be a git URL (https://, ssh://, file:// or git@<host>:<path>)`);
  }
  if (typeof o.ref !== "string" || !REF.test(o.ref) || o.ref.includes("..") || o.ref.endsWith("/")) {
    throw new Error(`${where}.ref must be a tag, a branch or a commit`);
  }
  if (o.path !== undefined) {
    if (typeof o.path !== "string" || o.path.trim() === "") throw new Error(`${where}.path must be a non-empty string`);
    if (o.path.startsWith("/") || o.path.split("/").includes("..")) throw new Error(`${where}.path must be a directory inside the source repository`);
  }
}



/** The result shapes chant reads: conftest's and OPA's. */
export const GATE_POLICY_ENGINES = ["conftest", "opa"] as const;
export type GatePolicyEngine = (typeof GATE_POLICY_ENGINES)[number];

/** Where the policy is read when the settings name no `path`. */
export const DEFAULT_POLICY_PATH = "policy";

/** The settings of one policy step, read at base. */
export interface GatePolicySettings {
  /** The result shape, and the default command. Default `conftest`. */
  engine?: GatePolicyEngine;
  /**
   * The policy directory, relative to the declaration at base. Default
   * {@link DEFAULT_POLICY_PATH}. Refused beside `source`, whose own `path`
   * names the directory inside the shared repository.
   */
  path?: string;
  /**
   * A shared policy repository pinned by ref (#4613), read in place of the
   * workspace's own directory. The ref is fetched by the job, never taken
   * from the pull request's head.
   */
  source?: GatePolicySource;
  /**
   * CrossGuard packs every Pulumi stack's preview runs (#4613): each `dir`
   * relative to the declaration at base, or to the top of `source` when it
   * is set, and copied from there, so a pull request cannot drop or edit
   * the packs that judge it. `config` is the pack's
   * `--policy-pack-config` file, read the same way.
   */
  packs?: GatePolicyPack[];
  /** The package to read. conftest default: every namespace. opa default: `main`. */
  namespace?: string;
  /**
   * The command to run instead of the engine's own, as argv. `{policy}` is
   * the policy directory exported from base and `{input}` the input file. It
   * prints the result shape `engine` names.
   */
  command?: string[];
  /**
   * Fetch the engine when it is not on PATH (#4774): conftest or OPA at the
   * release chant pins, checked against its recorded sha256
   * (`./policy-engine.ts`). Refused beside `command`, which names its own.
   */
  install?: boolean;
}

/** One CrossGuard pack named by `ci.policy.packs`. */
export interface GatePolicyPack {
  dir: string;
  config?: string;
}

/** A rule that matched, and what it said. */
export interface GatePolicyFinding {
  /** `<package>.<rule>`, such as `main.deny_public_bucket`. */
  rule: string;
  message: string;
}

/** What an engine's answer holds. */
export interface GatePolicyFindings {
  denials: GatePolicyFinding[];
  holds: GatePolicyFinding[];
  warnings: string[];
  /**
   * The deny and hold rules whose value is a shape the check does not read,
   * such as an object (#5662), each `<rule> is <what it is>`. Present only
   * when there is one; the check is then an error.
   */
  problems?: string[];
}

/** The shapes a deny, violation or hold rule's value is read in (#5662). */
const READ_SHAPES = "a deny, violation or hold rule is read when its value is a set or an array of messages, true, or a message";

/** The messages in a rule's value, or undefined when the value is not a shape the check reads. */
function ruleMessages(name: string, value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map(messageOf);
  if (value === true) return [name];
  if (typeof value === "string") return value === "" ? [] : [value];
  // A rule that did not match: false (`default deny := false`), or the empty object a partial object rule gives.
  if (value === false) return [];
  if (value !== null && typeof value === "object" && Object.keys(value).length === 0) return [];
  return undefined;
}

/** What a value is, in a problem. */
function shapeOf(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") return `the number ${value}`;
  const json = JSON.stringify(value);
  return `an object ${json.length > 80 ? `${json.slice(0, 77)}...` : json}`;
}

/**
 * One policy check's outcome. `denied` wins over `held`. `error`: the
 * policy did not run or gave no readable answer, and the apply stops.
 */
export interface GatePolicyVerdict {
  result: "passed" | "denied" | "held" | "error";
  engine: GatePolicyEngine;
  denials: GatePolicyFinding[];
  /** The ids of the rules that denied, sorted, each once: what an override names. */
  rules: string[];
  holds: GatePolicyFinding[];
  warnings: string[];
  error?: string;
  /** The shared source the rules came from (#4613), with the commit read. Absent when they came from the workspace at base. */
  source?: ResolvedGatePolicySource;
}

export const DENY_RULE = /^(deny|violation)(_[A-Za-z0-9]+)*$/;
export const WARN_RULE = /^warn(_[A-Za-z0-9]+)*$/;
export const HOLD_RULE = /^hold(_[A-Za-z0-9]+)*$/;

const ruleId = (query: string): string => query.replace(/^data\./, "");

function messageOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (v !== null && typeof v === "object" && typeof (v as { msg?: unknown }).msg === "string") return (v as { msg: string }).msg;
  return JSON.stringify(v);
}

/** The findings in `conftest test --output json`. Undefined when it is not that shape. */
export function conftestFindings(stdout: string): GatePolicyFindings | undefined {
  let results: unknown;
  try {
    results = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!Array.isArray(results)) return undefined;
  const out: GatePolicyFindings = { denials: [], holds: [], warnings: [] };
  for (const r of results as Array<{ namespace?: string; failures?: Array<{ msg?: unknown; metadata?: { query?: unknown } }>; warnings?: Array<{ msg?: unknown }> }>) {
    if (r === null || typeof r !== "object") return undefined;
    for (const f of r.failures ?? []) {
      // conftest names the query that denied in the failure's metadata; an older one gives only the namespace.
      const rule = typeof f.metadata?.query === "string" ? ruleId(f.metadata.query) : `${r.namespace ?? "main"}.deny`;
      out.denials.push({ rule, message: messageOf(f.msg) });
    }
    for (const w of r.warnings ?? []) out.warnings.push(messageOf(w.msg));
  }
  return out;
}

/** The rules of one package's value, and with `nested` its child packages one level down. */
function packageFindings(doc: Record<string, unknown>, out: GatePolicyFindings, pkg: string, nested: boolean): void {
  for (const [name, value] of Object.entries(doc).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    // A rule matches when its value is true, a message, or a non-empty set of messages.
    const said = ruleMessages(name, value);
    const deny = DENY_RULE.test(name);
    if ((deny || HOLD_RULE.test(name)) && said === undefined) {
      // Any other value, such as the object `deny[k] := msg` gives, is a problem and not a pass (#5662).
      (out.problems ??= []).push(`${pkg}.${name} is ${shapeOf(value)}`);
    } else if (deny) {
      for (const message of said!) out.denials.push({ rule: `${pkg}.${name}`, message });
    } else if (HOLD_RULE.test(name)) {
      for (const message of said!) out.holds.push({ rule: `${pkg}.${name}`, message });
    } else if (WARN_RULE.test(name)) {
      // A warning fails nothing, so a shape that is not read is left out.
      out.warnings.push(...(said ?? []));
    } else if (nested && value !== null && typeof value === "object" && !Array.isArray(value)) {
      packageFindings(value as Record<string, unknown>, out, `${pkg}.${name}`, false);
    }
  }
}

/**
 * The findings in `opa eval --format json data.<namespace>`. The query's
 * value is the package: its rules are read by name. An array value is a
 * deny set named after the query. A query that is undefined has no rule
 * that matched. Undefined when the output is not that shape.
 *
 * `options.rule`: the namespace names a rule and not a package, as the
 * policy's source says (`RegoRules.heads`, #5665). Its value is then read as
 * one deny rule's, whatever its name: a set or an array of messages, `true`
 * or a message denies, `false`, `""` or an empty collection passes, and any
 * other value (an object, a number, `null`) is a problem. Without it an
 * object value is read as a package, which is what a complete rule's object
 * would be mistaken for.
 */
export function opaFindings(stdout: string, namespace = "main", options: { rule?: boolean } = {}): GatePolicyFindings | undefined {
  let parsed: { result?: Array<{ expressions?: Array<{ value?: unknown }> }>; errors?: unknown };
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed) || parsed.errors !== undefined) return undefined;
  const value = parsed.result?.[0]?.expressions?.[0]?.value;
  const out: GatePolicyFindings = { denials: [], holds: [], warnings: [] };
  if (value === undefined) return out;
  if (options.rule) {
    const said = ruleMessages(ruleName(namespace), value);
    if (said === undefined) (out.problems ??= []).push(`${namespace} is ${shapeOf(value)}`);
    else out.denials.push(...said.map((message) => ({ rule: namespace, message })));
    return out;
  }
  if (Array.isArray(value)) {
    out.denials.push(...value.map((v) => ({ rule: namespace, message: messageOf(v) })));
    return out;
  }
  if (value === null || typeof value !== "object") return undefined;
  packageFindings(value as Record<string, unknown>, out, namespace, true);
  return out;
}

/** A verdict from what the engine found. */
export function gatePolicyVerdict(engine: GatePolicyEngine, found: GatePolicyFindings): GatePolicyVerdict {
  const rules = [...new Set(found.denials.map((d) => d.rule))].sort();
  return {
    result: found.denials.length > 0 ? "denied" : found.holds.length > 0 ? "held" : "passed",
    engine,
    denials: found.denials,
    rules,
    holds: found.holds,
    warnings: found.warnings,
  };
}

const errorVerdict = (engine: GatePolicyEngine, error: string): GatePolicyVerdict => ({ result: "error", engine, denials: [], rules: [], holds: [], warnings: [], error });

/** How a rule head defines its rule, read from the source (#5661). */
export type RegoHeadKind = "set" | "collection" | "complete" | "object" | "function";

/** One rule head, and how it defines its rule. */
export interface RegoHead {
  /** `<package>.<rule>`. */
  rule: string;
  /**
   * - `set`: `name contains value`.
   * - `collection`: a complete rule whose value is written as an array or a
   *   set, such as `name := [m | ...]`, `name := {"a"}` or `name := set()`.
   * - `complete`: any other complete rule, `default` and `name if { ... }`
   *   included. Its value is one value, unknown until it runs.
   * - `object`: a rule whose value is an object: `name[key] := value`,
   *   `name[key] if { ... }`, `name.key := value`, `name.key contains value`,
   *   or a complete rule whose value is written as an object.
   * - `function`: `name(args)`, which no engine reads as a rule.
   */
  kind: RegoHeadKind;
  /** The line the head is on, from 1. */
  line: number;
  /** Set on a `default` head, which gives the rule its value when no other head matches. */
  default?: true;
}

/** What the Rego source of a policy directory declares. */
export interface RegoRules {
  /** Every package, such as `main` or `infra.aws`, sorted, each once. */
  packages: string[];
  /** `<package>.<rule>` for each rule head, functions included, each once. */
  rules: string[];
  /** Each rule head in source order, with its kind (#5661). */
  heads: RegoHead[];
}

/** The Rego with comments and the insides of strings blanked, newlines kept. */
function blankRego(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === "#") {
      while (i < src.length && src[i] !== "\n") i++;
      out += "\n";
    } else if (c === '"') {
      out += '"';
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === "\\") i++;
        out += src[i] === "\n" ? "\n" : " ";
      }
      out += '"';
    } else if (c === "`") {
      out += "`";
      for (i++; i < src.length && src[i] !== "`"; i++) out += src[i] === "\n" ? "\n" : " ";
      out += "`";
    } else out += c;
  }
  return out;
}

/**
 * The packages and rule heads one Rego file declares, read from its source
 * and not from any result: an old-style rule such as `deny = msg { ... }` is
 * undefined when it does not match, so the engine's output cannot say it
 * exists. A rule head is a name at the start of a line outside every bracket.
 */
export function regoRules(source: string): RegoRules {
  const text = blankRego(source);
  let pkg = "";
  const rules = new Set<string>();
  const heads: RegoHead[] = [];
  let depth = 0;
  let start = 0;
  text.split("\n").forEach((line, n) => {
    if (depth === 0) {
      const p = /^\s*package\s+([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*)/.exec(line);
      if (p) pkg = p[1]!;
      else {
        const h = /^\s*(default\s+)?([A-Za-z_]\w*)/.exec(line);
        if (h && /^\s*(?:[[.={(:]|contains\b|if\b)/.test(line.slice(h[0].length)) && h[2] !== "import" && h[2] !== "package" && pkg) {
          const rule = `${pkg}.${h[2]}`;
          rules.add(rule);
          heads.push({ rule, kind: headKind(text, start + h[0].length), line: n + 1, ...(h[1] ? { default: true as const } : {}) });
        }
      }
    }
    for (const ch of line) {
      if (ch === "{" || ch === "[" || ch === "(") depth++;
      else if (ch === "}" || ch === "]" || ch === ")") depth = Math.max(0, depth - 1);
    }
    start += line.length + 1;
  });
  return { packages: pkg ? [pkg] : [], rules: [...rules], heads };
}

const skipSpace = (text: string, i: number): number => {
  while (i < text.length && /\s/.test(text[i]!)) i++;
  return i;
};

/** The kind of the rule whose name ends at `at` in blanked Rego. */
function headKind(text: string, at: number): RegoHeadKind {
  const i = skipSpace(text, at);
  const c = text[i];
  if (c === "(") return "function";
  if (c === "[" || c === ".") return "object";
  if (/^contains\b/.test(text.slice(i, i + 9))) return "set";
  const v = text.startsWith(":=", i) ? i + 2 : c === "=" && text[i + 1] !== "=" ? i + 1 : undefined;
  if (v === undefined) return "complete";
  const at2 = skipSpace(text, v);
  if (text[at2] === "[" || /^set\s*\(/.test(text.slice(at2, at2 + 8))) return "collection";
  if (text[at2] !== "{") return "complete";
  // `{` opens a set or an object: an object has a `key:` before any `|`, and `{}` is the empty object.
  let depth = 0;
  let filled = false;
  for (let j = at2; j < text.length; j++) {
    const ch = text[j]!;
    if (depth === 1 && !/\s/.test(ch) && ch !== "}") filled = true;
    if (depth === 1 && ch === "|") return "collection";
    if (depth === 1 && ch === ":" && text[j + 1] !== "=") return "object";
    if (ch === "{" || ch === "[" || ch === "(") depth++;
    else if (ch === "}" || ch === "]" || ch === ")") {
      depth--;
      if (depth === 0) return filled ? "collection" : "object";
    }
  }
  return "complete";
}

/**
 * The Rego files the engines read under `path`: every `.rego` file in it and
 * its subdirectories, dot entries and `_test.rego` files included, through
 * links (#5661). A path that is a file is that file. Throws when the path
 * cannot be read.
 */
function regoFiles(path: string, seen = new Set<string>()): string[] {
  if (!statSync(path).isDirectory()) return [path];
  const real = realpathSync(path);
  if (seen.has(real)) return [];
  seen.add(real);
  const out: string[] = [];
  for (const name of readdirSync(path).sort()) {
    const full = join(path, name);
    let dir: boolean;
    try {
      dir = statSync(full).isDirectory();
    } catch {
      continue;
    }
    if (dir) out.push(...regoFiles(full, seen));
    else if (name.endsWith(".rego")) out.push(full);
  }
  return out;
}

/** Each Rego file under `policyDir` with what it declares, or undefined when the path cannot be read. */
function declaredRules(policyDir: string): Array<{ file: string; declared: RegoRules }> | undefined {
  try {
    const top = statSync(policyDir).isDirectory() ? policyDir : dirname(policyDir);
    return regoFiles(policyDir).map((f) => ({ file: relative(top, f), declared: regoRules(readFileSync(f, "utf-8")) }));
  } catch {
    return undefined;
  }
}

/** Whether `engine` reads `rule` (`<package>.<name>`) for the check, by its package. */
function ruleScope(engine: GatePolicyEngine, namespace: string | undefined): (rule: string) => boolean {
  const ns = namespace ?? (engine === "opa" ? "main" : undefined);
  return (rule) => {
    if (ns === undefined) return true;
    const pkg = rule.slice(0, rule.lastIndexOf("."));
    // opa reads the package and its children one level down; a namespace that names a rule is read through its package.
    if (pkg === ns || (engine === "opa" && pkg.startsWith(`${ns}.`) && !pkg.slice(ns.length + 1).includes("."))) return true;
    return engine === "opa" && rule === ns;
  };
}

const ruleName = (rule: string): string => rule.slice(rule.lastIndexOf(".") + 1);

/**
 * Whether `namespace` names a rule the policy's source declares, and not a
 * package (#5665): opa then gives the rule's value, which is read as a rule
 * and never as a package. False when the source cannot be read.
 */
function namespaceIsRule(policyDir: string, namespace: string | undefined): boolean {
  if (namespace === undefined) return false;
  return (declaredRules(policyDir) ?? []).some((f) => f.declared.heads.some((h) => h.rule === namespace && h.kind !== "function"));
}

/**
 * Whether `engine` reads a rule head as a deny, hold or warn rule (#5661).
 * conftest reads `deny`, `violation` and `warn` rules whose value is a set
 * or an array, and never `hold`. opa reads every rule but a function and an
 * object rule (#5662).
 */
function headCounts(engine: GatePolicyEngine, head: RegoHead): boolean {
  const name = ruleName(head.rule);
  if (engine === "conftest") return (DENY_RULE.test(name) || WARN_RULE.test(name)) && (head.kind === "set" || head.kind === "collection");
  return (DENY_RULE.test(name) || HOLD_RULE.test(name) || WARN_RULE.test(name)) && head.kind !== "function" && head.kind !== "object";
}

/**
 * Why a deny or hold rule in a package the engine reads would pass even
 * when it matches (#5661), or is an object rule the check does not read
 * (#5662), or undefined when there is none. Under opa that is an object
 * rule such as `deny[k] := msg` or `deny.x := msg`. Under conftest
 * that is a `deny` or `violation` rule whose value is not a set or an array
 * (conftest counts such a rule as a success), and any `hold` rule (conftest
 * never runs one). A `warn` rule conftest cannot read is no problem: it
 * fails nothing either way. Undefined when the path cannot be read.
 */
export function gatePolicyUnreadRulesProblem(policyDir: string, options: { engine?: GatePolicyEngine; namespace?: string } = {}): string | undefined {
  const engine = options.engine ?? "conftest";
  const files = declaredRules(policyDir);
  if (files === undefined) return undefined;
  const inScope = ruleScope(engine, options.namespace);
  const problems: string[] = [];
  for (const { file, declared } of files) {
    for (const head of declared.heads) {
      if (!inScope(head.rule) || head.kind === "function") continue;
      const name = ruleName(head.rule);
      const at = `${head.rule} (${file}:${head.line})`;
      if (engine === "opa" && head.kind === "object" && (DENY_RULE.test(name) || HOLD_RULE.test(name))) {
        problems.push(`${at} is an object rule, and ${READ_SHAPES}, so it is an error when it matches; write it as ${name} contains msg if { ... }`);
      } else if (engine === "conftest" && HOLD_RULE.test(name)) {
        problems.push(`${at} is a hold rule, and conftest never runs hold rules; a hold needs engine opa`);
      } else if (engine === "conftest" && DENY_RULE.test(name) && (head.kind === "complete" || head.kind === "object")) {
        problems.push(
          `${at} is ${head.kind === "complete" ? "a complete rule" : "an object rule"}, and conftest reads only set rules, so it passes even when it matches; write it as ${name} contains msg if { ... }${head.kind === "complete" ? ", or set engine opa" : ""}`,
        );
      }
    }
  }
  return problems.length === 0 ? undefined : `ci.policy cannot read ${problems.length === 1 ? "a rule" : `${problems.length} rules`}: ${problems.join("; ")}`;
}

/**
 * Why a policy directory holds no rule the check reads (#5653), or a deny or
 * hold rule the engine would pass even when it matches
 * (`gatePolicyUnreadRulesProblem`, #5661), or undefined. Undefined too when
 * the path cannot be read (the engine then says why). A path that is a file
 * is checked like a directory holding that file.
 *
 * A rule counts when its name is `deny`, `violation`, `hold` or `warn`, or
 * one of those with a `_<name>` suffix, in a package the engine reads:
 * `namespace` for opa (default `main`, and its child packages one level
 * down), every package for conftest unless `namespace` is set. Under opa a
 * set or a complete rule counts, and a function or an object rule does not.
 * Under conftest a
 * set rule counts, and so does a complete rule whose value is written as an
 * array or a set; `hold` never counts. A `default` head alone does not
 * count, since it never matches. The rules are read from the `.rego`
 * source, so a rule that exists and does not match is not a problem.
 */
export function gatePolicyRulesProblem(policyDir: string, options: { engine?: GatePolicyEngine; namespace?: string } = {}): string | undefined {
  const engine = options.engine ?? "conftest";
  const files = declaredRules(policyDir);
  if (files === undefined) return undefined;
  const unread = gatePolicyUnreadRulesProblem(policyDir, options);
  if (unread) return unread;
  const packages = [...new Set(files.flatMap((f) => f.declared.packages))].sort();
  const inScope = ruleScope(engine, options.namespace);
  // A rule whose only head is `default` never matches (#5661).
  if (files.some((f) => f.declared.heads.some((h) => !h.default && inScope(h.rule) && headCounts(engine, h)))) return undefined;
  const ns = options.namespace ?? (engine === "opa" ? "main" : undefined);
  const where = ns === undefined ? "every package" : `package ${ns}`;
  const names = "deny, violation, hold or warn, or one of them with a _<name> suffix such as deny_public_bucket";
  const kinds =
    engine === "conftest"
      ? "; conftest reads only set rules (deny contains msg if { ... }) and rules whose value is an array or a set, and no hold rule"
      : "; opa reads set and complete rules, and no function";
  const has = packages.length === 0 ? "the policy directory holds no Rego package" : `the policy directory defines package${packages.length === 1 ? "" : "s"} ${packages.join(", ")}`;
  return `${has}, and none has a rule ci.policy reads: ${engine} reads ${where}, and counts rules named ${names}${kinds}`;
}

/**
 * The deny rule chant adds beside a policy under conftest (#5665). conftest
 * skips a set item that is not a message: a number, `true`, `false`,
 * `null`, an array, `""` or an object whose `msg` is `""`. A rule whose
 * items are all such passes even when it matches, and conftest's output is
 * the same as when it does not match. This rule reads each deny and
 * violation rule's items again and gives one message for each such item.
 */
const CONFTEST_ITEM_CHECK = "deny_chant_unread_item";

/** A Rego string literal. */
const regoString = (s: string): string => JSON.stringify(s);

/**
 * The Rego of {@link CONFTEST_ITEM_CHECK} for each deny and violation rule
 * conftest reads under `namespace` (every package when unset), by package,
 * or undefined when there is none or the source cannot be read. The rules
 * are named from the source (`regoRules`), so a rule the scanner does not
 * see is not checked.
 */
function conftestItemChecks(policyDir: string, namespace: string | undefined): Map<string, string> | undefined {
  const files = declaredRules(policyDir);
  if (files === undefined) return undefined;
  const inScope = ruleScope("conftest", namespace);
  const byPackage = new Map<string, Set<string>>();
  for (const { declared } of files) {
    for (const head of declared.heads) {
      if (!inScope(head.rule) || !DENY_RULE.test(ruleName(head.rule)) || ruleName(head.rule) === CONFTEST_ITEM_CHECK) continue;
      if (head.kind !== "set" && head.kind !== "collection") continue;
      const pkg = head.rule.slice(0, head.rule.lastIndexOf("."));
      (byPackage.get(pkg) ?? byPackage.set(pkg, new Set()).get(pkg)!).add(ruleName(head.rule));
    }
  }
  if (byPackage.size === 0) return undefined;
  const out = new Map<string, string>();
  for (const [pkg, names] of [...byPackage].sort(([a], [b]) => (a < b ? -1 : 1))) {
    // The item goes through JSON so the type checker, which knows the rule's item type, refuses none of the tests.
    const each = (name: string): string => `some x in data.${pkg}[${regoString(name)}]\n\titem := json.unmarshal(json.marshal(x))`;
    const bodies = [...names].sort().flatMap((name) => {
      const id = `${pkg}.${name}`;
      return [
        `${CONFTEST_ITEM_CHECK} contains sprintf("%s gives %s, an item that is not a message", [${regoString(id)}, json.marshal(item)]) if {\n\t${each(name)}\n\tnot is_string(item)\n\tnot is_object(item)\n}`,
        `${CONFTEST_ITEM_CHECK} contains ${regoString(`${id} gives "", an empty message`)} if {\n\t${each(name)}\n\titem == ""\n}`,
        `${CONFTEST_ITEM_CHECK} contains ${regoString(`${id} gives an object whose msg is ""`)} if {\n\t${each(name)}\n\tis_object(item)\n\titem.msg == ""\n}`,
      ];
    });
    out.set(pkg, `package ${pkg}\n\nimport rego.v1\n\n${bodies.join("\n\n")}\n`);
  }
  return out;
}

/**
 * The argv one check runs: the settings' `command` with its placeholders
 * filled, or the engine's own. `binary` is the engine's executable when it
 * is not the one on PATH, such as one `./policy-engine.ts` installed.
 * `checks` is a second policy directory conftest reads beside the policy:
 * chant's check of the items conftest would skip (#5665). It is not used
 * with `command` or opa.
 */
export function gatePolicyArgv(settings: GatePolicySettings, at: { policy: string; input: string; binary?: string; checks?: string }): string[] {
  if (settings.command) return settings.command.map((a) => a.replaceAll("{policy}", at.policy).replaceAll("{input}", at.input));
  if ((settings.engine ?? "conftest") === "opa") {
    // --strict-builtin-errors: a builtin that fails inside a rule is an error, not a rule that quietly does not match (#5652).
    return [at.binary ?? "opa", "eval", "--format", "json", "--strict-builtin-errors", "--data", at.policy, "--input", at.input, `data.${settings.namespace ?? "main"}`];
  }
  // --show-builtin-errors: the same, for conftest (#5652).
  return [at.binary ?? "conftest", "test", "--no-color", "--output", "json", "--show-builtin-errors", "--policy", at.policy, ...(at.checks ? ["--policy", at.checks] : []), ...(settings.namespace ? ["--namespace", settings.namespace] : ["--all-namespaces"]), at.input];
}

/** What one run of the engine printed and how it exited. `status` is null when it did not start. */
export interface GatePolicyRun {
  status: number | null;
  stdout: string;
  stderr: string;
}

export type GatePolicyExec = (argv: string[], cwd: string) => GatePolicyRun;

/** Runs the engine with the job's environment. */
export const defaultGatePolicyExec: GatePolicyExec = (argv, cwd) => {
  const r = spawnSync(argv[0]!, argv.slice(1), { cwd, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? "", stderr: `${r.stderr ?? ""}${r.error ? r.error.message : ""}` };
};

export interface CheckGatePolicyOptions {
  settings: GatePolicySettings;
  /** The input document, or its JSON text. */
  input: unknown;
  /** The policy directory, already exported from base, or one policy file. */
  policyDir: string;
  /** Where the engine runs. Default the policy directory. */
  cwd?: string;
  exec?: GatePolicyExec;
  /** The engine's executable, when it is not the one on PATH. Not used with `command`. */
  binary?: string;
}

/** The directory the engine runs in: the policy directory, or the one holding a policy file. */
function policyCwd(policyDir: string): string {
  try {
    return statSync(policyDir).isDirectory() ? policyDir : dirname(policyDir);
  } catch {
    return policyDir;
  }
}

const tail = (text: string): string => text.trim().split("\n").slice(-3).join(" ");

/** The messages in opa's `errors` document, such as a builtin that failed: `to_number: strconv.ParseFloat: ...`. */
function opaErrorMessages(stdout: string): string {
  try {
    const errors = (JSON.parse(stdout) as { errors?: Array<{ message?: unknown; location?: { file?: string; row?: number } }> }).errors;
    if (!Array.isArray(errors)) return "";
    return errors
      .map((e) => (typeof e.message === "string" ? `${e.message}${e.location?.file ? ` (${e.location.file.split("/").pop()}:${e.location.row ?? 0})` : ""}` : ""))
      .filter((m) => m !== "")
      .join("; ");
  } catch {
    return "";
  }
}

/** Run the engine once over `input` and read its answer. */
export function checkGatePolicy(options: CheckGatePolicyOptions): GatePolicyVerdict {
  const { settings } = options;
  const engine = settings.engine ?? "conftest";
  const work = mkdtempSync(join(tmpdir(), "chant-policy-input-"));
  try {
    const file = join(work, "input.json");
    writeFileSync(file, typeof options.input === "string" ? options.input : JSON.stringify(options.input));
    // Under conftest, chant's check of the set items conftest would skip runs beside the policy (#5665).
    const itemChecks = engine === "conftest" && !settings.command ? conftestItemChecks(options.policyDir, settings.namespace) : undefined;
    let checks: string | undefined;
    if (itemChecks) {
      checks = join(work, "chant-checks");
      mkdirSync(checks);
      [...itemChecks.values()].forEach((rego, i) => writeFileSync(join(checks!, `items_${i}.rego`), rego));
    }
    const argv = gatePolicyArgv(settings, { policy: options.policyDir, input: file, ...(options.binary ? { binary: options.binary } : {}), ...(checks ? { checks } : {}) });
    const r = (options.exec ?? defaultGatePolicyExec)(argv, options.cwd ?? policyCwd(options.policyDir));
    if (r.status === null) return errorVerdict(engine, `${argv[0]} did not run: ${tail(r.stderr) || "no such command"}`);
    const found = engine === "opa" ? opaFindings(r.stdout, settings.namespace ?? "main", { rule: namespaceIsRule(options.policyDir, settings.namespace) }) : conftestFindings(r.stdout);
    if (found === undefined) return errorVerdict(engine, `${argv[0]} gave no ${engine} result (exit ${r.status}): ${(engine === "opa" ? opaErrorMessages(r.stdout) : "") || tail(r.stderr || r.stdout)}`);
    if (checks) {
      const skipped = found.denials.filter((d) => ruleName(d.rule) === CONFTEST_ITEM_CHECK);
      if (skipped.length > 0) {
        return errorVerdict(
          engine,
          `conftest skips ${skipped.length === 1 ? "a set item" : "set items"} that ${skipped.length === 1 ? "is" : "are"} not a message, and passes the rule even when it matches: ${skipped.map((d) => d.message).join("; ")}. A deny or violation item is read when it is a non-empty string or an object with a non-empty string msg; write it as deny contains msg if { ... } with msg a string`,
        );
      }
    }
    if (found.problems?.length) {
      return errorVerdict(engine, `${engine} gave ${found.problems.length === 1 ? "a rule value" : "rule values"} ci.policy does not read: ${found.problems.join("; ")}. ${READ_SHAPES}; write it as deny contains msg if { ... }`);
    }
    // conftest exits 1 on a denial and 2 or more when it could not run; opa exits 0 on a query it ran.
    if (found.denials.length === 0 && r.status !== 0) return errorVerdict(engine, `${argv[0]} exited ${r.status}: ${tail(r.stderr)}`);
    // A policy that passes only because no rule it reads exists is not a pass (#5653).
    if (found.denials.length === 0 && found.holds.length === 0 && !settings.command) {
      const problem = gatePolicyRulesProblem(options.policyDir, { engine, ...(settings.namespace ? { namespace: settings.namespace } : {}) });
      if (problem) return errorVerdict(engine, problem);
    }
    return gatePolicyVerdict(engine, found);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The part of a tree a policy is exported from: a workspace tree at base fits. */
export interface GatePolicyTree {
  stat(path: string): "file" | "dir" | undefined;
  list(path: string): Array<{ name: string; type: "file" | "dir" }> | undefined;
  read(path: string): string;
  bytes?(path: string): Uint8Array;
}

/**
 * Copy the policy directory `path` out of `tree` (the tree at base) into a
 * new temporary directory, so the engine reads the policy as the base has
 * it and never the change's copy. Returns the directory and how to remove
 * it, or the reason there is no policy to read.
 */
export function exportGatePolicy(tree: GatePolicyTree, path: string): { dir: string; cleanup: () => void } | { error: string } {
  const root = path.replace(/^\.\/+/, "").replace(/\/+$/, "");
  const kind = root === "" || root === "." ? "dir" : tree.stat(root);
  if (kind === undefined) return { error: `the policy directory ${path} does not exist at base` };
  const dir = mkdtempSync(join(tmpdir(), "chant-policy-"));
  const cleanup = (): void => rmSync(dir, { recursive: true, force: true });
  const copy = (from: string, to: string): void => {
    for (const entry of tree.list(from) ?? []) {
      const src = from === "" || from === "." ? entry.name : `${from}/${entry.name}`;
      const dest = join(to, entry.name);
      if (entry.type === "dir") {
        mkdirSync(dest, { recursive: true });
        copy(src, dest);
      } else {
        writeFileSync(dest, tree.bytes ? tree.bytes(src) : tree.read(src));
      }
    }
  };
  try {
    if (kind === "file") writeFileSync(join(dir, root.split("/").pop()!), tree.bytes ? tree.bytes(root) : tree.read(root));
    else copy(root, dir);
  } catch (err) {
    cleanup();
    return { error: `the policy at ${path} could not be read at base: ${err instanceof Error ? err.message : String(err)}` };
  }
  return { dir, cleanup };
}

/** The settings, checked. Throws with what is wrong. `where` names them, such as `ci.policy`. */
export function assertGatePolicySettings(where: string, raw: unknown): asserts raw is GatePolicySettings {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${where} must be { engine?, path?, source?, namespace?, command?, packs?, install? }`);
  if ("install" in raw && "command" in raw) throw new Error(`${where}.install and ${where}.command cannot both be set; install fetches conftest or opa, and the command names its own executable`);
  if ("path" in raw && "source" in raw) throw new Error(`${where}.path and ${where}.source cannot both be set; with a source, ${where}.source.path names the directory inside it`);
  for (const [key, value] of Object.entries(raw)) {
    if (key === "engine") {
      if (!(GATE_POLICY_ENGINES as readonly unknown[]).includes(value)) throw new Error(`${where}.engine must be ${GATE_POLICY_ENGINES.join(" or ")}, the result shape the command prints`);
    } else if (key === "path" || key === "namespace") {
      if (typeof value !== "string" || value.trim() === "") throw new Error(`${where}.${key} must be a non-empty string`);
      if (key === "path" && (value.startsWith("/") || value.split("/").includes(".."))) throw new Error(`${where}.path must be a directory inside the workspace, relative to its declaration`);
    } else if (key === "source") {
      assertGatePolicySource(`${where}.source`, value);
    } else if (key === "packs") {
      if (!Array.isArray(value) || value.length === 0) throw new Error(`${where}.packs must be a non-empty list of { dir, config? }`);
      value.forEach((p: unknown, i: number) => {
        const at = `${where}.packs[${i}]`;
        if (p === null || typeof p !== "object" || Array.isArray(p)) throw new Error(`${at} must be { dir, config? }`);
        for (const [k, v] of Object.entries(p)) {
          if (k !== "dir" && k !== "config") throw new Error(`${at}.${k} is not a setting; the settings are dir and config`);
          if (typeof v !== "string" || v.trim() === "") throw new Error(`${at}.${k} must be a non-empty string`);
          if (v.startsWith("/") || v.split("/").includes("..")) throw new Error(`${at}.${k} must be a path inside the workspace, or inside the source when one is set`);
        }
        if (typeof (p as { dir?: unknown }).dir !== "string") throw new Error(`${at}.dir is required`);
      });
    } else if (key === "command") {
      if (!Array.isArray(value) || value.length === 0 || !value.every((a) => typeof a === "string" && a !== "")) throw new Error(`${where}.command must be argv, a non-empty list of strings`);
      if (!value.some((a: string) => a.includes("{input}"))) throw new Error(`${where}.command must pass the input file as {input}`);
    } else if (key === "install") {
      if (typeof value !== "boolean") throw new Error(`${where}.install must be true or false`);
    } else if (key === "outcomes" || key === "allow_unattended" || key === "allowUnattended") {
      throw new Error(`${where}.${key}: chant's policy step denies and holds only; a non-empty plan always waits for a person (ws-104), so there is no unattended outcome`);
    } else {
      throw new Error(`${where}.${key} is not a setting; the settings are engine, path, source, namespace, command, packs and install`);
    }
  }
}
