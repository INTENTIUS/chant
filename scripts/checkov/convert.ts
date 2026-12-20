/**
 * Convert Checkov's YAML policies for Terraform into chant rule descriptions
 * (#5679). One TypeScript file per converted policy, written under
 * `lexicons/terraform/src/checkov/rules/`, plus the record of every policy the
 * pinned release has (`conversion.json`) and, from the fixture replay's
 * verdicts (`replay.json`, written by `./replay.ts`), the list of rules that
 * ship, the plan export and the set's docs page.
 *
 *   git clone --depth 1 --branch 3.4.15 https://github.com/bridgecrewio/checkov <dir>
 *   npx tsx --conditions=@intentius/chant-source scripts/checkov/convert.ts --source <dir>
 *
 * The version comes from `lexicons/terraform/src/checkov/pin.ts`. A checkout at
 * another version or commit is refused unless `--allow-other-version` is given.
 * The program reads files only: it runs nothing from the checkout and fetches
 * nothing.
 *
 * What converts: a policy whose definition is attribute conditions over the
 * resources of one or more types (`and`, `or`, `not`, attribute leaves, and
 * filters on the resource type). Everything else is recorded with the reason.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { load } from "js-yaml";
import type { AttrMap, AttrType, Condition, Op } from "../../packages/core/src/rule-description";
import { applyOp } from "../../packages/core/src/rule-description";
import { CHECKOV_PIN, checkovFileUrl } from "../../lexicons/terraform/src/checkov/pin";

export const REPO = dirname(dirname(import.meta.dirname));
export const CHECKOV_DIR = join(REPO, "lexicons/terraform/src/checkov");
export const RULES_DIR = join(CHECKOV_DIR, "rules");
export const CONVERSION = join(CHECKOV_DIR, "conversion.json");
export const REPLAY = join(CHECKOV_DIR, "replay.json");
const INDEX = join(CHECKOV_DIR, "index.ts");
const PLAN_RULES = join(REPO, "lexicons/terraform/src/plan-rules/checkov.ts");
const DOCS_PAGE = join(REPO, "lexicons/terraform/docs/pages/checkov.mdx");

/** The clouds whose rules this set holds; a rule description's `cloud`. */
const PROVIDERS: Record<string, "aws" | "azure" | "gcp"> = { aws: "aws", azure: "azure", gcp: "gcp" };

// ── Reading the source ──────────────────────────────────────────────

export interface Args {
  source: string;
  allowOtherVersion: boolean;
}

export function parseArgs(argv: string[]): Args {
  let source: string | undefined;
  let allowOtherVersion = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--source") source = argv[++i];
    else if (argv[i] === "--allow-other-version") allowOtherVersion = true;
    else throw new Error(`unknown argument ${argv[i]}`);
  }
  if (!source) throw new Error("--source <checkov checkout> is required");
  return { source, allowOtherVersion };
}

/** Refuse a checkout that is not the pinned release, unless told otherwise. */
export function checkVersion(source: string, allowOtherVersion: boolean): void {
  const problems: string[] = [];
  const versionFile = join(source, "checkov/version.py");
  const version = existsSync(versionFile) ? /version\s*=\s*['"]([^'"]+)['"]/.exec(readFileSync(versionFile, "utf-8"))?.[1] : undefined;
  if (version !== CHECKOV_PIN.version) problems.push(`checkov/version.py says ${version ?? "nothing"}, the pin is ${CHECKOV_PIN.version}`);
  let commit: string | undefined;
  try {
    commit = execFileSync("git", ["-C", source, "rev-parse", "HEAD"], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    commit = undefined;
  }
  if (commit !== CHECKOV_PIN.commit) problems.push(`the checkout is at commit ${commit ?? "(unreadable)"}, the pin is ${CHECKOV_PIN.commit}`);
  if (problems.length === 0) return;
  if (allowOtherVersion) {
    for (const p of problems) console.warn(`warning: ${p}`);
    return;
  }
  throw new Error(`${problems.join("; ")}. Clone the pinned tag, or pass --allow-other-version.`);
}

interface Policy {
  metadata: { id: string; name: string; category?: string };
  definition: unknown;
}

export interface SourcePolicy {
  id: string;
  name: string;
  category: string;
  /** Relative to the checkout. */
  file: string;
  provider: string;
  definition: unknown;
  /** The fixture directory, relative to the checkout, if one exists. */
  fixture?: string;
}

export function readPolicies(source: string): SourcePolicy[] {
  const root = join(source, CHECKOV_PIN.policies);
  const fixtureRoot = join(source, CHECKOV_PIN.fixtures);
  const fixtureDirs = existsSync(fixtureRoot) ? readdirSync(fixtureRoot) : [];
  const out: SourcePolicy[] = [];
  for (const provider of readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
    const dir = join(root, provider);
    for (const f of readdirSync(dir).sort()) {
      if (!f.endsWith(".yaml")) continue;
      const doc = load(readFileSync(join(dir, f), "utf-8")) as Policy;
      const stem = basename(f, ".yaml");
      const fixture = fixtureDirs.find((d) => d === stem) ?? fixtureDirs.find((d) => d.toLowerCase() === stem.toLowerCase());
      out.push({
        id: String(doc.metadata.id),
        name: String(doc.metadata.name).trim(),
        category: String(doc.metadata.category ?? "GENERAL_SECURITY").toUpperCase(),
        file: relative(source, join(dir, f)),
        provider,
        definition: doc.definition,
        ...(fixture ? { fixture: join(CHECKOV_PIN.fixtures, fixture) } : {}),
      });
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
}

// ── Converting one definition ───────────────────────────────────────

export class NotConvertible extends Error {}

interface Block {
  cond_type?: string;
  resource_types?: string | string[];
  connected_resource_types?: unknown;
  attribute?: string;
  operator?: string;
  value?: unknown;
  and?: unknown[];
  or?: unknown[];
  not?: unknown;
}

const OPS = new Set<Op>([
  "exists",
  "not_exists",
  "equals",
  "not_equals",
  "equals_ignore_case",
  "not_equals_ignore_case",
  "within",
  "not_within",
  "contains",
  "not_contains",
  "starting_with",
  "not_starting_with",
  "ending_with",
  "not_ending_with",
  "regex_match",
  "not_regex_match",
  "greater_than",
  "greater_than_or_equal",
  "less_than",
  "less_than_or_equal",
  "is_empty",
  "is_not_empty",
  "is_true",
  "is_false",
  "intersects",
  "not_intersects",
  "subset",
  "not_subset",
  "length_greater_than",
  "length_less_than_or_equal",
  "number_of_words_equals",
  "number_of_words_not_equals",
]);

/** Operators Checkov applies to every wildcard match rather than to any one (`should_check_all_condition`). */
const UNIVERSAL = new Set<Op>(["not_contains"]);
const EQUALITY = new Set<Op>(["equals", "not_equals", "equals_ignore_case", "not_equals_ignore_case"]);

function typesOf(b: Block): string[] {
  const t = b.resource_types;
  return t === undefined ? [] : Array.isArray(t) ? t.map(String) : [String(t)];
}

function blocks(def: unknown, out: Block[] = []): Block[] {
  if (Array.isArray(def)) def.forEach((d) => blocks(d, out));
  else if (def && typeof def === "object") {
    const b = def as Block;
    if (b.and) blocks(b.and, out);
    if (b.or) blocks(b.or, out);
    if (b.not !== undefined) blocks(b.not, out);
    if (b.cond_type) out.push(b);
  }
  return out;
}

/** Why a policy does not convert, in the order the research classified shapes; `undefined` when it converts. */
export function shapeReason(p: SourcePolicy): string | undefined {
  const all = blocks(p.definition);
  if (all.some((b) => String(b.operator ?? "").startsWith("jsonpath_"))) return "uses a jsonpath expression";
  if (all.some((b) => b.cond_type === "filter" && b.attribute !== "resource_type")) return "filters on an attribute other than the resource type";
  if (all.some((b) => b.cond_type === "connection")) return "relates two or more resources (`connection`)";
  if (all.some((b) => b.cond_type !== "attribute" && b.cond_type !== "filter")) return `uses \`cond_type: ${all.find((b) => b.cond_type !== "attribute" && b.cond_type !== "filter")!.cond_type}\``;
  if (!PROVIDERS[p.provider]) return `provider \`${p.provider}\` is outside the aws, azure and gcp clouds of chant's rule descriptions`;
  if (all.some((b) => typesOf(b).some((t) => t === "all" || t === "taggable"))) return "applies to `all` or `taggable` resource types";
  if (all.some((b) => typesOf(b).some((t) => t.startsWith("data.")))) return "reads a data source, which the source face does not judge";
  return undefined;
}

/** A converted policy: the condition, its resource types, the attribute paths and types. */
export interface Converted {
  types: string[];
  require: Condition;
  attrs: AttrMap;
  attrTypes: Record<string, AttrType>;
  /** True when leaves name different resource types, so each is guarded by the resource's type. */
  guarded: boolean;
}

const GUARD = "@resource_type";
const GUARD_PATH = "__chant_resource_type__";
const TRUE_C: Condition = { all: [] };
const FALSE_C: Condition = { any: [] };

interface Leaf {
  attr: string;
  op: Op;
  value?: unknown;
}

export function convertDefinition(def: unknown): Converted {
  const attrs: AttrMap = {};
  const leaves: Leaf[] = [];
  const leafTypes = new Set<string>();

  // Collect every type, to decide whether leaves need a type guard.
  for (const b of blocks(def)) {
    if (b.cond_type === "attribute") leafTypes.add(JSON.stringify(typesOf(b).slice().sort()));
  }
  const guarded = leafTypes.size > 1;
  const types = [...new Set(blocks(def).filter((b) => b.cond_type === "attribute").flatMap(typesOf))].sort();
  if (types.length === 0) throw new NotConvertible("names no resource type in an attribute condition");

  const leafCondition = (b: Block): Condition => {
    const op = String(b.operator ?? "") as Op;
    if (!OPS.has(op)) throw new NotConvertible(`operator \`${b.operator}\` has no rule-description equivalent`);
    if (b.value === null) throw new NotConvertible("compares with `null`");
    const path = String(b.attribute ?? "");
    if (path === "") throw new NotConvertible("an attribute condition without an attribute");
    const steps = path.split(".");
    if (steps.some((s) => /^\d+$/.test(s))) throw new NotConvertible("a path with a list index");
    const stars = steps.filter((s) => s === "*").length;
    let cond: Condition;
    if (stars === 0) {
      attrs[path] = path;
      const leaf: Leaf = { attr: path, op, value: b.value };
      leaves.push(leaf);
      cond = leaf;
    } else {
      if (stars > 1) throw new NotConvertible("a path with more than one `*`");
      const at = steps.indexOf("*");
      if (at === steps.length - 1) throw new NotConvertible("a `*` at the end of a path (a list of values)");
      if (at === 0) throw new NotConvertible("a `*` at the start of a path");
      const list = steps.slice(0, at).join(".");
      const rest = steps.slice(at + 1).join(".");
      const listName = `${list}.*`;
      const name = `${list}.*.${rest}`;
      const existing = attrs[listName];
      const elementAttrs: AttrMap = existing && typeof existing === "object" && "list" in existing ? existing.attrs : {};
      elementAttrs[name] = rest;
      attrs[listName] = { list, attrs: elementAttrs };
      const leaf: Leaf = { attr: name, op, value: b.value };
      leaves.push(leaf);
      const present: Condition = { attr: name, op: "exists" };
      // Checkov matches the elements that set the attribute. With a match, an
      // operator holds if it holds for one match (`not_contains`: for every
      // match); with none, it is applied to the absent attribute.
      const onAbsent = applyOp(op, undefined, b.value) ? TRUE_C : FALSE_C;
      if (op === "exists") cond = { some: listName, where: present };
      else if (op === "not_exists") cond = { none: listName, where: present };
      else if (UNIVERSAL.has(op)) {
        const every: Condition = { every: listName, where: { any: [{ attr: name, op: "not_exists" }, leaf] } };
        cond = onAbsent === TRUE_C ? every : { all: [every, { some: listName, where: present }] };
      } else {
        const some: Condition = { some: listName, where: { all: [present, leaf] } };
        cond = onAbsent === FALSE_C ? some : { any: [some, { none: listName, where: present }] };
      }
    }
    if (!guarded) return cond;
    return { all: [{ attr: GUARD, op: "within", value: typesOf(b) }, cond] };
  };

  const walk = (node: unknown): Condition => {
    if (Array.isArray(node)) {
      if (node.length !== 1) throw new NotConvertible("a list where one condition is expected");
      return walk(node[0]);
    }
    const b = node as Block;
    if (b.and) {
      const parts = b.and.filter((x) => !isTypeFilter(x)).map(walk);
      return parts.length === 1 ? parts[0]! : { all: parts };
    }
    if (b.or) {
      if (b.or.some(isTypeFilter)) throw new NotConvertible("a resource-type filter inside `or`");
      return { any: b.or.map(walk) };
    }
    if (b.not !== undefined) return { not: walk(b.not) };
    if (b.cond_type === "attribute") return leafCondition(b);
    throw new NotConvertible(`a \`${b.cond_type}\` block where a condition is expected`);
  };

  // A top-level `filter` on resource_type narrows the types the policy reads.
  const topFilters = isAnd(def) ? (def as Block).and!.filter(isTypeFilter) : [];
  const require = walk(def);
  let judged = types;
  for (const f of topFilters) {
    const allowed = new Set(Array.isArray((f as Block).value) ? ((f as Block).value as unknown[]).map(String) : [String((f as Block).value)]);
    judged = judged.filter((t) => allowed.has(t));
  }
  if (judged.length === 0) throw new NotConvertible("its resource-type filter excludes every type its conditions read");

  const attrTypes = normalise(leaves);
  if (guarded) attrs[GUARD] = GUARD_PATH;
  return { types: judged, require, attrs, attrTypes, guarded };
}

function isAnd(def: unknown): boolean {
  return !!def && typeof def === "object" && Array.isArray((def as Block).and);
}

function isTypeFilter(x: unknown): boolean {
  return !!x && typeof x === "object" && (x as Block).cond_type === "filter" && (x as Block).attribute === "resource_type";
}

function boolish(v: unknown): boolean {
  return typeof v === "boolean" || (typeof v === "string" && /^(true|false)$/i.test(v));
}

function numeric(v: unknown): boolean {
  return typeof v === "number" || (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v));
}

/**
 * Checkov compares as text (`str(attribute) == str(value)`, booleans lower
 * case). chant compares typed values, so each attribute an equality reads
 * gets a type from the values it is compared with, and the values are written
 * in that type: `"true"` becomes `true` on a `bool` attribute. An attribute
 * compared with values of different kinds keeps no type and its values stay
 * as written.
 */
function normalise(leaves: Leaf[]): Record<string, AttrType> {
  const kinds = new Map<string, Set<AttrType>>();
  for (const l of leaves) {
    if (!EQUALITY.has(l.op) && l.op !== "within" && l.op !== "not_within" && l.op !== "starting_with" && l.op !== "not_starting_with") continue;
    const values = Array.isArray(l.value) ? l.value : [l.value];
    const set = kinds.get(l.attr) ?? new Set<AttrType>();
    for (const v of values) set.add(boolish(v) ? "bool" : numeric(v) ? "number" : "string");
    kinds.set(l.attr, set);
  }
  const types: Record<string, AttrType> = {};
  for (const [name, set] of kinds) if (set.size === 1) types[name] = [...set][0]!;
  for (const l of leaves) {
    const t = types[l.attr];
    const fix = (v: unknown): unknown =>
      t === "bool" ? (typeof v === "boolean" ? v : String(v).toLowerCase() === "true") : t === "number" ? Number(v) : t === "string" ? String(v) : v;
    if (t === undefined) continue;
    l.value = Array.isArray(l.value) ? l.value.map(fix) : fix(l.value);
    if (t !== "string" && l.op === "equals_ignore_case") l.op = "equals";
    if (t !== "string" && l.op === "not_equals_ignore_case") l.op = "not_equals";
  }
  for (const l of leaves) if (l.op === "exists" || l.op === "not_exists" || l.value === undefined) delete l.value;
  return types;
}

// ── Writing the rule files ──────────────────────────────────────────

const CATEGORY: Record<string, "security" | "best-practice"> = {
  LOGGING: "best-practice",
  BACKUP_AND_RECOVERY: "best-practice",
};

export function exportName(id: string): string {
  return id.replace(/[^A-Za-z0-9_]/g, "_");
}

export function fileName(id: string): string {
  return `${id.toLowerCase().replace(/_/g, "-")}.ts`;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

/** Serialise a JSON value as a TypeScript literal, with identifier keys unquoted. */
function ts(v: unknown, indent = ""): string {
  const next = `${indent}  `;
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    const flat = v.map((x) => ts(x, next));
    const one = `[${flat.join(", ")}]`;
    if (one.length <= 80 && !one.includes("\n")) return one;
    return `[\n${flat.map((x) => `${next}${x}`).join(",\n")},\n${indent}]`;
  }
  if (v && typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined);
    if (entries.length === 0) return "{}";
    const parts = entries.map(([k, x]) => `${IDENT.test(k) ? k : JSON.stringify(k)}: ${ts(x, next)}`);
    const one = `{ ${parts.join(", ")} }`;
    if (one.length <= 80 && !one.includes("\n")) return one;
    return `{\n${parts.map((x) => `${next}${x}`).join(",\n")},\n${indent}}`;
  }
  return JSON.stringify(v);
}

export function header(p: SourcePolicy): string {
  return [
    "/**",
    ` * checkov:${p.id}: ${p.name}`,
    " *",
    ` * Converted from Checkov ${CHECKOV_PIN.version} (commit ${CHECKOV_PIN.commit}),`,
    ` * ${p.file}.`,
    " * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,",
    " * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.",
    " *",
    " * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy",
    " * as a chant rule description. Do not edit it; re-run the converter.",
    " */",
  ].join("\n");
}

function ruleSource(p: SourcePolicy, c: Converted): string {
  const id = `checkov:${p.id}`;
  const cloud = PROVIDERS[p.provider]!;
  const resources = c.types.map((type) => ({
    type,
    attrs: c.attrs,
    ...(c.guarded ? { defaults: { [GUARD]: type } } : {}),
  }));
  const description = {
    key: `${cloud}/checkov-${p.id.toLowerCase().replace(/_/g, "-")}`,
    cloud,
    ...(Object.keys(c.attrTypes).length ? { types: c.attrTypes } : {}),
    require: c.require,
    faces: {
      terraform: {
        id,
        description: p.name,
        level: "warning",
        resources,
        message: `does not meet Checkov ${p.id}, "${p.name}".`,
        notDetermined: `${id} does not evaluate expressions, so it cannot tell whether this resource meets the policy.`,
        plan: {
          message: `does not meet Checkov ${p.id}, "${p.name}".`,
          notDetermined: `so ${id} cannot tell whether the resource meets the policy. Make the value known at plan time.`,
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: CATEGORY[p.category] ?? "security",
          title: p.name,
          remediation: `Change the resource so it meets Checkov ${p.id}. The condition is in the policy linked under lineage.`,
          relation: "overlaps",
        },
      },
    },
  };
  const source = { id: p.id, name: p.name, file: p.file, url: checkovFileUrl(p.file) };
  return [
    header(p),
    'import { describeRule } from "@intentius/chant/rule-description";',
    'import type { CheckovRule } from "../types";',
    "",
    `export const ${exportName(p.id)}: CheckovRule = {`,
    `  source: ${ts(source, "  ")},`,
    `  description: describeRule(${ts(description, "  ")}),`,
    "};",
    "",
  ].join("\n");
}

// ── The record, the registration and the page ───────────────────────

export interface PolicyRecord {
  id: string;
  name: string;
  file: string;
  provider: string;
  fixture?: string;
  /** `converted` has a rule file; whether it ships is the replay's verdict. */
  status: "converted" | "not-converted";
  reason?: string;
}

export interface ReplayVerdict {
  ships: boolean;
  /** Why it does not ship, one sentence. */
  reason?: string;
  source: string[];
  plan: string[];
}

export interface Conversion {
  version: string;
  commit: string;
  policies: PolicyRecord[];
}

function readReplay(): Record<string, ReplayVerdict> {
  return existsSync(REPLAY) ? (JSON.parse(readFileSync(REPLAY, "utf-8")) as Record<string, ReplayVerdict>) : {};
}

function writeIndex(shipped: PolicyRecord[]): void {
  const imports = shipped.map((p) => `import { ${exportName(p.id)} } from "./rules/${fileName(p.id).replace(/\.ts$/, "")}";`);
  writeFileSync(
    INDEX,
    [
      "// Code generated by scripts/checkov/convert.ts. DO NOT EDIT.",
      "/**",
      ` * The \`checkov\` rule set: the rules converted from Checkov ${CHECKOV_PIN.version} whose`,
      " * source and plan faces both agree with the policy's own fixture.",
      " */",
      'import type { CheckovRule } from "./types";',
      ...imports,
      "",
      `export const checkovRules: readonly CheckovRule[] = [${shipped.map((p) => exportName(p.id)).join(", ")}];`,
      "",
    ].join("\n"),
  );
  writeFileSync(
    PLAN_RULES,
    [
      "// Code generated by scripts/checkov/convert.ts. DO NOT EDIT.",
      "/**",
      " * The `checkov` rule set over a plan (#5679): every rule converted from",
      ` * Checkov ${CHECKOV_PIN.version} that ships, as a plan policy named by its rule id`,
      " * (`checkov:CKV2_AWS_41`), exported under the Checkov id.",
      " *",
      " * ```ts",
      " * // policy/checkov.ts",
      ' * export * from "@intentius/chant-lexicon-terraform/plan-rules/checkov";',
      " * ```",
      " */",
      'import { terraformPlanRule } from "../described/plan";',
      ...shipped.map((p) => `import { ${exportName(p.id)} as ${exportName(p.id)}_RULE } from "../checkov/rules/${fileName(p.id).replace(/\.ts$/, "")}";`),
      "",
      ...shipped.map((p) => `export const ${exportName(p.id)} = terraformPlanRule(${exportName(p.id)}_RULE.description, "checkov:${p.id}");`),
      "",
    ].join("\n"),
  );
}

const PROVIDER_LABEL: Record<string, string> = { aws: "AWS", azure: "Azure", gcp: "Google Cloud" };

export function renderPage(conv: Conversion, replay: Record<string, ReplayVerdict>): string {
  const shipped = conv.policies.filter((p) => p.status === "converted" && replay[p.id]?.ships);
  const notShipped = conv.policies.filter((p) => !(p.status === "converted" && replay[p.id]?.ships));
  const why = (p: PolicyRecord): string =>
    p.status === "not-converted" ? `Not converted: ${p.reason}.` : replay[p.id] ? `Converted; ${replay[p.id]!.reason}` : "Converted; the fixture was not replayed.";
  const link = (p: PolicyRecord) => `[${p.id}](${checkovFileUrl(p.file)})`;
  const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/[{}<>]/g, (c) => `\\${c}`);
  const ex = shipped[0]?.id ?? "CKV2_AWS_34";
  const counts = new Map<string, number>();
  for (const p of notShipped) {
    const r = replay[p.id]?.reason ?? "";
    const key =
      p.status === "not-converted"
        ? p.reason!
        : r.includes("needs the network")
          ? "converted; planning the fixture needs the network"
          : r.startsWith("the fixture does not plan")
            ? "converted; the fixture does not plan as written"
            : "converted; a face disagrees with the fixture";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const lines: string[] = [
    "---",
    "title: Checkov rule set",
    `description: Rules converted from Checkov ${conv.version}'s YAML policies, how to turn them on, and which policies are in the set`,
    "diataxis: reference",
    "---",
    "",
    "{/* Written by scripts/checkov/convert.ts from conversion.json and replay.json. Re-run the converter; do not edit. */}",
    "",
    `The \`checkov\` rule set holds rules converted by a program from the YAML policies of`,
    `[Checkov](https://www.checkov.io/) ${conv.version} (commit \`${conv.commit.slice(0, 8)}\`).`,
    "Each rule has a source face, which `chant audit` and `chant lint` run over `.tf`",
    "files, and a plan face, which `chant plan policy` runs over a plan. Both are",
    "built from one rule description.",
    "",
    "A rule's id is Checkov's id with `checkov:` in front, such as",
    `\`checkov:${ex}\`. Every rule is a \`warning\` and \`report-only\`. Its message is`,
    "the policy's name, and its lineage links the policy file at the pinned release.",
    "",
    "## Turn it on",
    "",
    "For `chant lint`, `chant build` and `chant audit`, in `chant.config.ts`:",
    "",
    "```ts",
    'export default { lint: { presets: { terraform: "checkov" } } };',
    "```",
    "",
    "`checkov` runs the `recommended` rules and the set. `\"aws+checkov\"` joins two sets.",
    "",
    "Over a plan, re-export the set from a policy file:",
    "",
    "```ts",
    "// policy/checkov.ts",
    'export * from "@intentius/chant-lexicon-terraform/plan-rules/checkov";',
    "```",
    "",
    `The plan export names each policy by its Checkov id (\`${ex}\`); its findings`,
    `carry the rule id (\`checkov:${ex}\`). Suppress a finding in a \`.tf\` file with`,
    `\`# chant-ignore checkov:${ex}\`.`,
    "",
    "## What agrees with Checkov means",
    "",
    "A policy is in the set only when both faces agree with the policy's own fixture",
    `at ${conv.version}: the \`.tf\` files under \`${CHECKOV_PIN.fixtures}/<policy>/\` and`,
    "their `expected.yaml`. The source face runs over the `.tf` files. The plan face",
    "runs over a plan made from the same files with placeholder provider settings,",
    "no credentials and no network. Every address the fixture expects to fail must",
    "fail, no address it expects to pass may fail, and neither face may report an",
    "expected address as not determined. Fixtures are not edited. A fixture that does",
    "not plan as written keeps its policy out of the set.",
    "",
    "This is agreement on those fixtures. It is not a claim that a rule and its",
    "policy agree on every input.",
    "",
    "## Unknown values",
    "",
    "Checkov reports a value it cannot resolve as neither passing nor failing, and",
    "substitutes a variable's default. chant does not substitute defaults. A value",
    "from a variable, a local, a module output or another resource's attribute is",
    "unknown:",
    "",
    "| Face | Unknown verdict |",
    "|---|---|",
    "| Source | an `info` finding, `Not determined: \"<address>\" <why>.` |",
    "| Plan | a value known only after apply fails at the rule's level, a warning |",
    "",
    "A known value that settles the condition still settles it: in an `or`, one",
    "branch that holds is enough.",
    "On a plan, a value the configuration takes from one other resource is",
    "known to be set, which settles `exists` and `not_exists`.",
    "",
    "## How a policy is converted",
    "",
    "`scripts/checkov/convert.ts` reads each YAML file and writes a rule description",
    "to `lexicons/terraform/src/checkov/rules/<id>.ts`, with a header naming the",
    "source file and its licence.",
    "",
    "| Checkov | Rule description |",
    "|---|---|",
    "| `and`, `or`, `not` | `all`, `any`, `not` |",
    "| an attribute block | a leaf with the same operator |",
    "| `filter` on `resource_type` | the resource types the rule judges |",
    "| `resource_types` that differ between blocks | each leaf guarded by the resource's type |",
    "| `a.*.b` | `some`, `every` or `none` over the list `a` |",
    "",
    "A policy that relates two resources (`connection`) is not converted: a rule",
    "description judges one resource at a time. Nor is a policy with a jsonpath",
    "expression, or one for a provider other than aws, azurerm and google.",
    "",
    "A path with `*` matches the list elements that set the attribute. The operator",
    "holds when it holds for one match, or for every match for `not_contains`, and",
    "when nothing matches it is applied to the absent attribute, as Checkov does.",
    "Checkov compares values as text, so an attribute compared with `true` or",
    "`\"true\"` is read as a bool, and one compared with a number as a number.",
    "",
    "## Re-run the conversion",
    "",
    "The version is pinned in `lexicons/terraform/src/checkov/pin.ts`. Both programs",
    "refuse a checkout at another version or commit unless given",
    "`--allow-other-version`. Neither runs code from the checkout.",
    "",
    "```sh",
    `git clone --depth 1 --branch ${conv.version} ${CHECKOV_PIN.repository} /tmp/checkov-src`,
    "npx tsx --conditions=@intentius/chant-source scripts/checkov/convert.ts --source /tmp/checkov-src",
    "npx tsx --conditions=@intentius/chant-source scripts/checkov/replay.ts --source /tmp/checkov-src --work /tmp/checkov-replay",
    "npx tsx --conditions=@intentius/chant-source scripts/checkov/convert.ts --source /tmp/checkov-src",
    "```",
    "",
    "The replay needs `terraform` and downloads the providers pinned in `pin.ts` once",
    "into `<work>/plugin-cache`. It copies each shipped policy's fixture and the plan",
    "made from it to `lexicons/terraform/src/checkov/__fixtures__/<id>/`, which the",
    "set's tests replay without `terraform` or the network.",
    "",
    "Every proxy variable points at a closed local port during the plan, so a",
    "provider that contacts a cloud fails it. The `azurerm` provider asks for a token",
    "while it is configured. The replay configures it for a managed identity",
    "(`use_msi = true`, `use_cli = false`, `skip_provider_registration = true`), runs",
    "a stand-in on 127.0.0.1 for the plan and points `ARM_MSI_ENDPOINT` at it. The",
    "stand-in answers the token request with an unsigned placeholder token and",
    "refuses anything else. `ARM_PROVIDER_ENHANCED_VALIDATION=false` stops the",
    "provider listing resource providers from Resource Manager.",
    "",
    `## Rules in the set (${shipped.length})`,
    "",
    "| Rule | Cloud | Policy |",
    "|---|---|---|",
    ...shipped.map((p) => `| \`checkov:${p.id}\` | ${PROVIDER_LABEL[p.provider] ?? p.provider} | ${link(p)}: ${esc(p.name)} |`),
    "",
    `## Policies not in the set (${notShipped.length})`,
    "",
    `Of the ${conv.policies.length} YAML policies for Terraform at ${conv.version}:`,
    "",
    "| Reason | Policies |",
    "|---|---|",
    ...[...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([r, n]) => `| ${esc(r)} | ${n} |`),
    "",
    "| Policy | Why |",
    "|---|---|",
    ...notShipped.map((p) => `| ${link(p)} | ${esc(why(p))} |`),
    "",
  ];
  return lines.join("\n");
}

// ── Main ────────────────────────────────────────────────────────────

export function convertAll(source: string): { conversion: Conversion; files: Map<string, string> } {
  const files = new Map<string, string>();
  const policies: PolicyRecord[] = [];
  for (const p of readPolicies(source)) {
    const base = { id: p.id, name: p.name, file: p.file, provider: p.provider, ...(p.fixture ? { fixture: p.fixture } : {}) };
    const reason = shapeReason(p);
    if (reason) {
      policies.push({ ...base, status: "not-converted", reason });
      continue;
    }
    try {
      const c = convertDefinition(p.definition);
      files.set(fileName(p.id), ruleSource(p, c));
      policies.push({ ...base, status: "converted" });
    } catch (e) {
      if (!(e instanceof NotConvertible)) throw e;
      policies.push({ ...base, status: "not-converted", reason: e.message });
    }
  }
  return { conversion: { version: CHECKOV_PIN.version, commit: CHECKOV_PIN.commit, policies }, files };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  checkVersion(args.source, args.allowOtherVersion);
  const { conversion, files } = convertAll(args.source);
  mkdirSync(RULES_DIR, { recursive: true });
  for (const [name, text] of files) writeFileSync(join(RULES_DIR, name), text);
  writeFileSync(CONVERSION, `${JSON.stringify(conversion, null, 2)}\n`);
  const replay = readReplay();
  const shipped = conversion.policies.filter((p) => p.status === "converted" && replay[p.id]?.ships);
  writeIndex(shipped);
  writeFileSync(DOCS_PAGE, renderPage(conversion, replay));
  const converted = conversion.policies.filter((p) => p.status === "converted").length;
  console.log(`${conversion.policies.length} policies, ${converted} converted, ${shipped.length} ship (replay.json: ${Object.keys(replay).length} verdicts)`);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) main();
