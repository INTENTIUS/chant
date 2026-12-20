/**
 * Rule descriptions (#5679): one declarative object per cloud rule, from which
 * every format's check is built.
 *
 * A description states a condition once, over logical attribute names
 * (`encrypted`, `rotationPeriod`). Each face says where those attributes live
 * in its own format: a CloudFormation property path, an ARM resource path, a
 * Config Connector `spec` path, a Terraform attribute path per resource shape.
 * A lexicon turns a face into a check by interpreting the description at run
 * time with the helpers here and a reader for its own format:
 *
 * - aws: `lexicons/aws/src/lint/described.ts` (CloudFormation)
 * - azure: `lexicons/azure/src/lint/described.ts` (ARM)
 * - gcp: `lexicons/gcp/src/lint/described.ts` (Config Connector)
 * - terraform: `lexicons/terraform/src/described/source.ts` (`.tf` source)
 *   and `lexicons/terraform/src/described/plan.ts` (a plan)
 *
 * The descriptions themselves live under `./rule-description/<cloud>/`, so a
 * lexicon imports the rule it builds from core and never from another lexicon.
 *
 * Every read is three-valued: a value, absent, or unknown (an expression the
 * format does not evaluate: a CloudFormation intrinsic, an ARM bracket
 * expression, a Terraform `var.`/`local.`/`module.` reference, a plan value
 * known only after apply). Conditions combine with Kleene logic, so one proved
 * fact that settles the answer settles it whatever the unknowns hold. What an
 * unknown verdict then means is the face's choice: the template faces pass or
 * fail as the hand-written rules did, the Terraform source face reports
 * `Not determined` at `info`, and the plan face fails at the rule's own level.
 *
 * This module is pure: no node imports, nothing heavy. It is bundled into the
 * sandboxed plan-policy child with every plan rule built from it.
 */

// ── The description ─────────────────────────────────────────────────

export type Cloud = "aws" | "azure" | "gcp";

/** A Terraform rule set a person turns on: one per cloud, one per outside source. */
export type RuleSet = Cloud | "checkov";

export type Level = "error" | "warning" | "info";

/** An attribute's type, used where a format writes a value as text (Terraform source writes `"true"`). */
export type AttrType = "bool" | "number" | "string";

/**
 * Operators of a leaf. The names follow Checkov's YAML policies, so a
 * converted policy keeps its operator; `truthy`/`falsy` are JavaScript
 * truthiness, which several hand-written rules test. `is_list` and
 * `is_object` test a value's type (a list; a mapping, not a list or `null`),
 * and `text_contains` tests a string for the text, or a list or mapping for it
 * in its JSON text.
 */
export type Op =
  | "exists"
  | "not_exists"
  | "equals"
  | "not_equals"
  | "equals_ignore_case"
  | "not_equals_ignore_case"
  | "within"
  | "not_within"
  | "contains"
  | "not_contains"
  | "contains_item"
  | "starting_with"
  | "not_starting_with"
  | "ending_with"
  | "not_ending_with"
  | "regex_match"
  | "not_regex_match"
  | "greater_than"
  | "greater_than_or_equal"
  | "less_than"
  | "less_than_or_equal"
  | "is_empty"
  | "is_not_empty"
  | "is_true"
  | "is_false"
  | "is_list"
  | "is_object"
  | "text_contains"
  | "intersects"
  | "not_intersects"
  | "subset"
  | "not_subset"
  | "length_greater_than"
  | "length_less_than_or_equal"
  | "number_of_words_equals"
  | "number_of_words_not_equals"
  | "truthy"
  | "falsy"
  | "is_type";

/**
 * A value's JSON type, for `is_type`: `map` is an object that is not a list.
 * An expression the format does not evaluate is unknown, absent is no type.
 */
export type ValueType = "string" | "number" | "boolean" | "null" | "list" | "map";

/**
 * The condition tree. A leaf reads one logical attribute. `some`, `every`
 * and `none` read a logical list attribute and evaluate `where` over each
 * element, whose own attribute names are the list's element names.
 */
export type Condition =
  | { attr: string; op: Op; value?: unknown }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition }
  | { some: string; where: Condition }
  | { every: string; where: Condition }
  | { none: string; where: Condition };

/**
 * A dotted path inside the format's resource root: `Encrypted`,
 * `properties.enablePurgeProtection`, `settings.ip_configuration`. In a
 * template face the empty path `""` is the root itself, so a list of strings
 * names its element as `{ list: "oauthScopes", attrs: { scope: "" } }`. The
 * Terraform faces do not read it, and {@link validate} rejects it there.
 */
export type Path = string;

/** A list attribute: where the list lives, and its elements' attributes relative to one element. */
export interface ListPath {
  list: Path;
  attrs: AttrMap;
  /** A lone object where the list is expected counts as a one-element list (an IAM `Statement`). Default off: it is no list. */
  single?: boolean;
  /** Only elements that are objects (a map or a list, as JavaScript's `typeof` has it) are elements; others are skipped. */
  objects?: boolean;
  /** As {@link Shape.expressionAsAbsent}, for the attributes of one element. */
  expressionAsAbsent?: string[];
  /** As {@link Shape.expressionContainersAsAbsent}, for one element: an element that is itself an expression reads as an empty object. */
  expressionContainersAsAbsent?: boolean;
}

/** The resource itself as the one element of a list attribute (a standalone rule resource beside an inline list). */
export interface SelfList {
  self: true;
  attrs: AttrMap;
}

export type AttrMap = Record<string, Path | ListPath | SelfList>;

/** How one resource type of a format holds the description's attributes. */
export interface Shape {
  /** `AWS::EC2::Volume`, `Microsoft.KeyVault/vaults`, `KMSCryptoKey`, `aws_ebs_volume`. */
  type: string;
  attrs: AttrMap;
  /** Values an absent attribute takes in this format (a provider default). It replaces the absence for every operator, `exists` included. */
  defaults?: Record<string, unknown>;
  /** Attributes whose expression value reads as absent rather than unknown, where the hand-written rule did that. */
  expressionAsAbsent?: string[];
  /**
   * An expression met on the way to an attribute (`properties` itself, an
   * intermediate object) reads as absent rather than unknown, as a property
   * access on a string does in JavaScript. The hand-written ARM rules read
   * this way. The attribute's own expression value is still unknown.
   */
  expressionContainersAsAbsent?: boolean;
  /**
   * Paths that hold a JSON document, as an object or as JSON text (a
   * CloudFormation policy `Content`). Text there is parsed before the read goes
   * on; text that does not parse reads as absent. Values inside parsed text are
   * data, never expressions. Read by the template faces.
   */
  jsonText?: Path[];
}

/** What a finding says. A template replaces `{name}` (the entity's name), `{type}` (its resource type, in a template format) and `{index}` (1-based element number). */
export type Message = string | ((m: MessageArgs) => string);

export interface MessageArgs {
  /** CloudFormation logical id, ARM resource name, Config Connector `metadata.name`, Terraform address. */
  name: string;
  /** The resource type a template face judged (`AWS::RDS::DBCluster`); unset in the Terraform faces. */
  type?: string;
  /** 1-based element number, for a per-element rule. */
  index?: number;
  /** The value an attribute read as on the subject, `undefined` when absent or unknown. */
  value(attr: string): unknown;
  /** Whether the attribute is set to something, known or not: a value, or an expression the format does not evaluate. */
  present?(attr: string): boolean;
}

interface FaceBase {
  /** The rule id in this format. */
  id: string;
  /** The check's one-line description (the `PostSynthCheck.description`). */
  description: string;
  level: Level;
  message: Message;
}

/** A face for a synthesized template: CloudFormation, ARM or Config Connector. */
export interface TemplateFace extends FaceBase {
  resources: Shape[];
  /**
   * What an unknown verdict means. `"pass"`: no finding (an intrinsic is
   * skipped). `"fail"`: the same finding as a proved failure (an expression is
   * not the literal the rule asks for). The hand-written rules chose per rule;
   * a moved rule keeps that choice so its output does not change.
   */
  unknown: "pass" | "fail";
  /** Config Connector: skip a manifest with no `spec` (every hand-written WGC rule that reads `spec` does). Default true for kcc. */
  requireSpec?: boolean;
  /**
   * A finding's level by subject: the first entry whose `when` holds gives it,
   * else {@link FaceBase.level}. For a rule whose level depends on the value
   * (a deprecated runtime is an error, one nearing end of life a warning).
   */
  levels?: Array<{ when: Condition; level: Level }>;
  /**
   * The level on the strict full/production tier, where the build's
   * environment names it (`prod`, `production`, `full`); {@link FaceBase.level}
   * applies elsewhere. Read by the CloudFormation builder, whose lexicon has
   * the tier seam.
   */
  fullTierLevel?: Level;
}

/** One Terraform resource shape of a rule. */
export interface TerraformShape extends Shape {
  /**
   * Attributes whose absence the source face cannot settle (account state, a
   * computed default): reading one absent gives `Not determined` with `why`,
   * and with `tail` in place of the face's own when given.
   */
  absent?: Record<string, { why: string; tail?: string }>;
  /**
   * Attributes of the description that are nested blocks, not attributes. A
   * plan writes a block the configuration does not have as `[]`, and a list
   * attribute set to `[]` the same way, so the plan cannot say which this is:
   * the description does. The plan face reads an empty list at a path ending
   * in a listed attribute as absent. Default off: an empty list is a value.
   */
  blocks?: string[];
  /**
   * Attributes the provider marks optional and computed: a plan shows one the
   * configuration leaves unset as known only after apply, though it is unset.
   * The plan face reads such a value as absent (then {@link Shape.defaults})
   * when the plan's `configuration` sets no expression for it, and as unknown
   * otherwise. The source face reads `.tf` files and is not affected.
   */
  computed?: string[];
  /**
   * Values a reference to another object's attribute cannot hold, per
   * attribute: a service account's `email` is never the keyword `default`.
   * Both Terraform faces apply it to a read the format knows is such a
   * reference.
   */
  referenceExcludes?: Record<string, unknown[]>;
}

/** The catalog half of a Terraform rule in a rule set: what `chant audit` shows for it. */
export interface TerraformCatalog {
  tier: "merge-worthy" | "report-only";
  category: "security" | "correctness" | "best-practice" | "efficiency";
  title: string;
  remediation: string;
  /** Sources that back the rule. The audit catalog shows them whatever the rule's category and tier. */
  authority?: Array<{ name: string; url: string }>;
  /** How this rule relates to the rule it ports, for the lineage credit. */
  relation: "equivalent" | "overlaps" | "extends";
}

export interface TerraformFace {
  /** `TF036`, `TF200`. */
  id: string;
  description: string;
  /** A source finding's level; the plan face denies an `error` and warns otherwise. */
  level: "error" | "warning";
  resources: TerraformShape[];
  /** The source finding, after `"<address>" `. */
  message: Message;
  /** The sentence after a `Not determined: "<address>" <why>.` finding. */
  notDetermined: string;
  plan: {
    /** The plan finding, after `<address> `. */
    message: Message;
    /** After `Not determined at plan time: <address>: <why>, `. */
    notDetermined: string;
  };
  /**
   * The rule set this rule belongs to. A rule in a set is off until a person
   * turns the set on (`lint.presets.terraform: "aws"`), its catalog entry comes
   * from {@link catalog}, and its lineage credits the template faces' ids. A
   * Terraform rule outside any set (TF036) keeps its hand-written catalog entry.
   */
  set?: RuleSet;
  catalog?: TerraformCatalog;
  /**
   * A gate this face adds to the description's `when`, over this face's
   * attribute names. For a condition Terraform states more exactly than the
   * template format does (a replica takes no backups of its own), so the
   * template face keeps its behaviour.
   */
  when?: Condition;
  /**
   * Chant rules this face ports that are not faces of this description,
   * because they stay hand-written in their own format (WGC501) or are built
   * from another description with a different condition (WGC101). The lineage
   * credits them after the template faces' ids.
   */
  ports?: string[];
}

/** One rule, every format. */
export interface RuleDescription {
  /** Stable name: `<cloud>/<kebab-name>`. */
  key: string;
  cloud: Cloud;
  /** Logical attribute types, for formats that write values as text. */
  types?: Record<string, AttrType>;
  /** Only subjects where this holds are judged (an exemption, a gate). Absent: every subject. */
  when?: Condition;
  /** What a compliant subject satisfies. A subject is a finding when `when` holds and `require` does not. */
  require: Condition;
  /**
   * Judge each element of this logical list attribute as its own subject (one
   * finding per element). `when` and `require` then read the element's
   * attribute names.
   *
   * A list of names walks lists inside lists, outer first: `["containers",
   * "environment"]` judges every environment entry of every container. An
   * element reads an attribute its own list does not name from the enclosing
   * element, so a message can name the container. An inner list that is an
   * expression is one unknown subject. Template faces only.
   */
  each?: string | string[];
  faces: {
    cloudformation?: TemplateFace;
    arm?: TemplateFace;
    kcc?: TemplateFace;
    terraform?: TerraformFace;
  };
  /**
   * Further findings of the same rule, for a rule that reports more than one
   * kind of finding on a resource (a missing block, else each flag of it that
   * is off). Each part is a description of its own whose template faces carry
   * this rule's ids; a template face judges each resource by this description,
   * then by each part in order. Template faces only.
   */
  parts?: RuleDescription[];
}

/** Check a description ({@link validate}) and return it, so a description file reads as data with its type checked. */
export function describeRule(d: RuleDescription): RuleDescription {
  validate(d);
  return d;
}

// ── Reads and truth ─────────────────────────────────────────────────

/** One attribute as a format read it. */
export type Read =
  | { kind: "value"; value: unknown }
  | { kind: "absent" }
  /**
   * Not evaluated. `why` is a sentence fragment naming the attribute.
   * `present` is true when the format knows the attribute is set to
   * something non-empty (a CloudFormation intrinsic, a reference to a managed
   * resource's attribute, a template with literal text), so `exists` and
   * `is_not_empty` are settled even though the value is not. `excludes`
   * lists values it is known not to be ({@link TerraformShape.referenceExcludes}),
   * which settles `equals`, `not_equals`, `within` and `not_within` against them.
   */
  | { kind: "unknown"; why: string; present?: boolean; tail?: string; excludes?: unknown[] };

/** A list attribute as a format read it: its elements, or why they cannot be listed. */
export type ListRead = { kind: "elements"; elements: Scope[] } | { kind: "unknown"; why: string; tail?: string };

/** The subject a condition is evaluated over: one resource, or one element of a list. */
export interface Scope {
  read(attr: string): Read;
  list(attr: string): ListRead;
  /** Whether this scope names the attribute; a nested `each` reads the rest from the enclosing element. */
  has?(attr: string): boolean;
}

export type Truth = { state: "true" } | { state: "false" } | { state: "unknown"; why: string[]; tail?: string };

const TRUE: Truth = { state: "true" };
const FALSE: Truth = { state: "false" };

function unknown(why: string[], tail?: string): Truth {
  return tail === undefined ? { state: "unknown", why } : { state: "unknown", why, tail };
}

function firstTail(ts: Truth[]): string | undefined {
  for (const t of ts) if (t.state === "unknown" && t.tail !== undefined) return t.tail;
  return undefined;
}

function both(ts: Truth[]): Truth {
  if (ts.some((t) => t.state === "false")) return FALSE;
  const why = ts.flatMap((t) => (t.state === "unknown" ? t.why : []));
  return why.length > 0 ? unknown(why, firstTail(ts)) : TRUE;
}

function either(ts: Truth[]): Truth {
  if (ts.some((t) => t.state === "true")) return TRUE;
  const why = ts.flatMap((t) => (t.state === "unknown" ? t.why : []));
  return why.length > 0 ? unknown(why, firstTail(ts)) : FALSE;
}

function negate(t: Truth): Truth {
  return t.state === "true" ? FALSE : t.state === "false" ? TRUE : t;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a as object);
    const kb = Object.keys(b as object);
    return ka.length === kb.length && ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

function lower(v: unknown): unknown {
  return typeof v === "string" ? v.toLowerCase() : v;
}

function isEmpty(v: unknown): boolean {
  if (v === undefined || v === null || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v as object).length === 0;
  return false;
}

function asList(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [v];
}

/** One operator over a known value. `undefined` stands for an absent attribute. */
export function applyOp(op: Op, actual: unknown, expected: unknown): boolean {
  switch (op) {
    case "exists":
      return actual !== undefined;
    case "not_exists":
      return actual === undefined;
    case "equals":
      return deepEqual(actual, expected);
    case "not_equals":
      return !deepEqual(actual, expected);
    case "equals_ignore_case":
      return deepEqual(lower(actual), lower(expected));
    case "not_equals_ignore_case":
      return !deepEqual(lower(actual), lower(expected));
    case "within":
      return actual !== undefined && asList(expected).some((e) => deepEqual(actual, e));
    case "not_within":
      return !(actual !== undefined && asList(expected).some((e) => deepEqual(actual, e)));
    case "contains":
      return contains(actual, expected);
    case "not_contains":
      return !contains(actual, expected);
    case "contains_item":
      return Array.isArray(actual) && actual.some((a) => deepEqual(a, expected));
    case "starting_with":
      return typeof actual === "string" && typeof expected === "string" && actual.startsWith(expected);
    case "not_starting_with":
      return !(typeof actual === "string" && typeof expected === "string" && actual.startsWith(expected));
    case "ending_with":
      return typeof actual === "string" && typeof expected === "string" && actual.endsWith(expected);
    case "not_ending_with":
      return !(typeof actual === "string" && typeof expected === "string" && actual.endsWith(expected));
    case "regex_match":
      return typeof actual === "string" && typeof expected === "string" && new RegExp(expected).test(actual);
    case "not_regex_match":
      return !(typeof actual === "string" && typeof expected === "string" && new RegExp(expected).test(actual));
    case "greater_than":
      return compare(actual, expected, (a, b) => a > b);
    case "greater_than_or_equal":
      return compare(actual, expected, (a, b) => a >= b);
    case "less_than":
      return compare(actual, expected, (a, b) => a < b);
    case "less_than_or_equal":
      return compare(actual, expected, (a, b) => a <= b);
    case "is_empty":
      return isEmpty(actual);
    case "is_not_empty":
      return !isEmpty(actual);
    case "is_true":
      return actual === true;
    case "is_false":
      return actual === false;
    case "is_list":
      return Array.isArray(actual);
    case "is_object":
      return typeof actual === "object" && actual !== null && !Array.isArray(actual);
    case "text_contains":
      return textContains(actual, expected);
    case "intersects":
      return intersects(actual, expected);
    case "not_intersects":
      return !intersects(actual, expected);
    case "subset":
      return subset(actual, expected);
    case "not_subset":
      return !subset(actual, expected);
    case "length_greater_than":
      return compareLength(actual, expected, (a, b) => a > b);
    case "length_less_than_or_equal":
      return compareLength(actual, expected, (a, b) => a <= b);
    case "number_of_words_equals":
      return words(actual) === Number(expected);
    case "number_of_words_not_equals":
      return words(actual) !== Number(expected);
    case "truthy":
      return Boolean(actual);
    case "falsy":
      return !actual;
    case "is_type":
      return actual !== undefined && asList(expected).includes(typeOf(actual));
  }
}

function typeOf(v: unknown): ValueType | undefined {
  if (v === null) return "null";
  if (Array.isArray(v)) return "list";
  const t = typeof v;
  if (t === "string" || t === "number" || t === "boolean") return t;
  return t === "object" ? "map" : undefined;
}

function contains(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(actual)) return actual.some((a) => deepEqual(a, expected));
  if (typeof actual === "string" && typeof expected === "string") return actual.includes(expected);
  if (actual && typeof actual === "object" && typeof expected === "string") return expected in (actual as object);
  return false;
}

/** A string holds `expected`; a list or mapping holds it in its JSON text; anything else never does. */
function textContains(actual: unknown, expected: unknown): boolean {
  if (typeof expected !== "string") return false;
  if (typeof actual === "string") return actual.includes(expected);
  if (typeof actual === "object" && actual !== null) return JSON.stringify(actual).includes(expected);
  return false;
}

/** Some member of `actual` is a member of `expected`. A scalar counts as a one-element list; absent intersects nothing. */
function intersects(actual: unknown, expected: unknown): boolean {
  if (actual === undefined) return false;
  const want = asList(expected);
  return asList(actual).some((a) => want.some((e) => deepEqual(a, e)));
}

/** Every member of `actual` is a member of `expected`. A scalar counts as a one-element list; absent is no subset. */
function subset(actual: unknown, expected: unknown): boolean {
  if (actual === undefined) return false;
  const allowed = asList(expected);
  return asList(actual).every((a) => allowed.some((e) => deepEqual(a, e)));
}

/** The length of a string or a list (an object counts as one); absent or another type is never compared. */
function compareLength(actual: unknown, expected: unknown, f: (a: number, b: number) => boolean): boolean {
  const n = Number(expected);
  if (Number.isNaN(n) || actual === undefined || actual === null) return false;
  if (typeof actual === "string" || Array.isArray(actual)) return f(actual.length, n);
  if (typeof actual === "object") return f(1, n);
  return false;
}

/** The number of whitespace-separated words in a string; `NaN` for anything else, so it equals no number. */
function words(actual: unknown): number {
  return typeof actual === "string" ? actual.split(/\s+/).filter(Boolean).length : NaN;
}

function compare(actual: unknown, expected: unknown, f: (a: number, b: number) => boolean): boolean {
  const a = typeof actual === "number" ? actual : typeof actual === "string" && actual.trim() !== "" ? Number(actual) : NaN;
  const b = typeof expected === "number" ? expected : Number(expected);
  return !Number.isNaN(a) && !Number.isNaN(b) && f(a, b);
}

/** Evaluate a condition over a subject, three-valued. */
export function evaluate(cond: Condition, scope: Scope): Truth {
  if ("all" in cond) return both(cond.all.map((c) => evaluate(c, scope)));
  if ("any" in cond) return either(cond.any.map((c) => evaluate(c, scope)));
  if ("not" in cond) return negate(evaluate(cond.not, scope));
  if ("some" in cond || "every" in cond || "none" in cond) {
    const name = "some" in cond ? cond.some : "every" in cond ? cond.every : cond.none;
    const listed = scope.list(name);
    if (listed.kind === "unknown") return unknown([listed.why], listed.tail);
    const each = listed.elements.map((e) => evaluate(cond.where, e));
    if ("some" in cond) return either(each);
    if ("every" in cond) return both(each);
    return negate(either(each));
  }
  const read = scope.read(cond.attr);
  if (read.kind === "unknown") {
    if (cond.op === "exists" && read.present) return TRUE;
    if (cond.op === "not_exists" && read.present) return FALSE;
    if (cond.op === "is_not_empty" && read.present) return TRUE;
    if (cond.op === "is_empty" && read.present) return FALSE;
    const ex = read.excludes;
    if (ex?.length) {
      const excluded = (v: unknown) => ex.some((e) => deepEqual(e, v));
      if ((cond.op === "equals" || cond.op === "within") && asList(cond.value).every(excluded)) return FALSE;
      if ((cond.op === "not_equals" || cond.op === "not_within") && asList(cond.value).every(excluded)) return TRUE;
    }
    return unknown([read.why], read.tail);
  }
  return applyOp(cond.op, read.kind === "value" ? read.value : undefined, cond.value) ? TRUE : FALSE;
}

/** What one subject comes to. */
export type Verdict = { state: "pass" } | { state: "fail" } | { state: "unknown"; why: string[]; tail?: string };

/**
 * Judge one subject: a finding when `when` holds and `require` does not.
 * `faceWhen` is a face's own gate ({@link TerraformFace.when}), joined to `when`.
 */
export function judge(d: RuleDescription, scope: Scope, faceWhen?: Condition): Verdict {
  const when = d.when ? evaluate(d.when, scope) : TRUE;
  const gate = faceWhen ? evaluate(faceWhen, scope) : TRUE;
  const violation = both([when, gate, negate(evaluate(d.require, scope))]);
  if (violation.state === "true") return { state: "fail" };
  if (violation.state === "false") return { state: "pass" };
  return violation.tail === undefined
    ? { state: "unknown", why: violation.why }
    : { state: "unknown", why: violation.why, tail: violation.tail };
}

/** One thing a face reports on: a resource, or one element of the rule's `each` list. */
export interface Subject {
  scope: Scope;
  /** 1-based element number for a per-element rule. */
  index?: number;
  /** A nested `each`: an inner list that could not be listed, judged as unknown. */
  unknown?: { why: string; tail?: string };
}

/** The subjects of one resource: itself, or the elements of `d.each` (or why they cannot be listed). */
export function subjectsOf(d: RuleDescription, resource: Scope): { kind: "subjects"; subjects: Subject[] } | { kind: "unknown"; why: string; tail?: string } {
  if (!d.each) return { kind: "subjects", subjects: [{ scope: resource }] };
  const [first, ...inner] = typeof d.each === "string" ? [d.each] : d.each;
  const listed = resource.list(first!);
  if (listed.kind === "unknown") return listed;
  let level: Subject[] = listed.elements.map((scope, i) => ({ scope, index: i + 1 }));
  for (const name of inner) {
    level = level.flatMap((outer): Subject[] => {
      if (outer.unknown) return [outer];
      const l = outer.scope.list(name);
      if (l.kind === "unknown") return [{ scope: outer.scope, unknown: l.tail === undefined ? { why: l.why } : { why: l.why, tail: l.tail } }];
      return l.elements.map((scope, i) => ({ scope: enclosed(scope, outer.scope), index: i + 1 }));
    });
  }
  return { kind: "subjects", subjects: level };
}

/** An element's scope that reads an attribute it does not name from the enclosing element. */
function enclosed(inner: Scope, outer: Scope): Scope {
  const at = (attr: string) => (inner.has?.(attr) === false ? outer : inner);
  return {
    read: (attr) => at(attr).read(attr),
    list: (attr) => at(attr).list(attr),
    has: (attr) => inner.has?.(attr) !== false || outer.has?.(attr) === true,
  };
}

/** Render a message for a subject. */
export function renderMessage(m: Message, args: MessageArgs): string {
  if (typeof m === "function") return m(args);
  // One pass with a function: a name is put in as written, so `$&` or `{type}` in it is not read as a pattern.
  const values: Record<string, string> = { name: args.name, type: args.type ?? "", index: args.index === undefined ? "" : String(args.index) };
  return m.replace(/\{(name|type|index)\}/g, (_all, key: string) => values[key]!);
}

/** `MessageArgs` over a scope. */
export function messageArgs(name: string, scope: Scope, index?: number, type?: string): MessageArgs {
  return {
    name,
    ...(type !== undefined ? { type } : {}),
    ...(index !== undefined ? { index } : {}),
    value(attr: string) {
      const r = scope.read(attr);
      return r.kind === "value" ? r.value : undefined;
    },
    present(attr: string) {
      const r = scope.read(attr);
      return r.kind === "value" || (r.kind === "unknown" && r.present === true);
    },
  };
}

// ── A reader for typed JSON documents ───────────────────────────────

/**
 * A scope over a parsed JSON object (a CloudFormation `Properties`, an ARM
 * resource, a Config Connector `spec`). Paths are dotted keys. `isExpression`
 * says which values the format does not evaluate; such a value reads as
 * unknown, and present. Only `undefined` is absent: a JSON `null` is a value,
 * as it is to the hand-written rules.
 */
export function jsonScope(root: unknown, shape: Pick<Shape, "attrs" | "defaults" | "expressionAsAbsent" | "expressionContainersAsAbsent" | "jsonText">, isExpression: (v: unknown) => boolean): Scope {
  /** Read a path; `text` is true once the read has gone through parsed JSON text, where nothing is an expression. */
  const walkText = (path: Path): Read & { text?: boolean } => {
    let at: unknown = root;
    let text = false;
    const expr = (v: unknown) => !text && isExpression(v);
    const why = path === "" ? "the value is an expression" : `\`${path}\` is an expression`;
    const steps = path === "" ? [] : path.split(".");
    for (let i = 0; i <= steps.length; i++) {
      if (i > 0 && typeof at === "string" && shape.jsonText?.includes(steps.slice(0, i).join("."))) {
        try {
          at = JSON.parse(at);
        } catch {
          return { kind: "absent" };
        }
        text = true;
      }
      if (i === steps.length) break;
      if (expr(at)) return shape.expressionContainersAsAbsent ? { kind: "absent" } : { kind: "unknown", why, present: true };
      if (at === null || typeof at !== "object" || Array.isArray(at)) return { kind: "absent" };
      at = (at as Record<string, unknown>)[steps[i]!];
    }
    if (at === undefined) return { kind: "absent" };
    if (expr(at)) return { kind: "unknown", why, present: true };
    return text ? { kind: "value", value: at, text } : { kind: "value", value: at };
  };
  const walk = (path: Path): Read => {
    const r = walkText(path);
    if (r.kind !== "value" || !r.text) return r;
    return { kind: "value", value: r.value };
  };
  return {
    has(attr) {
      return attr in shape.attrs;
    },
    read(attr) {
      const where = shape.attrs[attr];
      if (where === undefined) throw new Error(`rule description: no path for attribute "${attr}" on this shape`);
      if (typeof where !== "string") throw new Error(`rule description: "${attr}" is a list; read it with some/every/none or each`);
      const r = walk(where);
      if (r.kind === "unknown" && shape.expressionAsAbsent?.includes(attr)) return withDefault({ kind: "absent" }, shape.defaults, attr);
      return withDefault(r, shape.defaults, attr);
    },
    list(attr) {
      const where = shape.attrs[attr];
      if (where === undefined || typeof where === "string") throw new Error(`rule description: "${attr}" is not a list attribute on this shape`);
      if ("self" in where) return { kind: "elements", elements: [jsonScope(root, { attrs: where.attrs, defaults: shape.defaults }, isExpression)] };
      const r = walkText(where.list);
      if (r.kind === "unknown") return { kind: "unknown", why: r.why };
      if (r.kind === "absent") return { kind: "elements", elements: [] };
      const listed = Array.isArray(r.value) ? r.value : where.single && r.value !== null && typeof r.value === "object" ? [r.value] : [];
      const items = where.objects ? listed.filter((item) => item !== null && typeof item === "object") : listed;
      const inner = r.text ? () => false : isExpression;
      const { attrs, expressionAsAbsent, expressionContainersAsAbsent } = where;
      return { kind: "elements", elements: items.map((item) => jsonScope(item, { attrs, expressionAsAbsent, expressionContainersAsAbsent }, inner)) };
    },
  };
}

/** Apply a shape's default to an absent read. */
export function withDefault(r: Read, defaults: Record<string, unknown> | undefined, attr: string): Read {
  if (r.kind !== "absent" || !defaults || !(attr in defaults)) return r;
  return { kind: "value", value: defaults[attr] };
}

/** One resource of a template, as a face enumerates them. */
export interface TemplateResource {
  type: string;
  /** The entity a finding names. */
  name: string;
  /** The object the shape's paths are relative to. */
  root: unknown;
}

/** A finding a template face produces, before the lexicon names itself on it. */
export interface TemplateFinding {
  checkId: string;
  severity: Level;
  message: string;
  entity: string;
}

/**
 * Run a template face over resources in document order: the loop every
 * hand-written CloudFormation, ARM and Config Connector rule ran.
 */
export function runTemplateFace(
  d: RuleDescription,
  face: TemplateFace,
  resources: Iterable<TemplateResource>,
  isExpression: (v: unknown) => boolean,
): TemplateFinding[] {
  const out: TemplateFinding[] = [];
  const rules = [{ d, face }, ...(d.parts ?? []).map((p) => ({ d: p, face: partFace(p, face.id) }))];
  const byType = rules.map((r) => new Map(r.face.resources.map((s) => [s.type, s])));
  for (const res of resources) {
    rules.forEach((r, i) => {
      const shape = byType[i]!.get(res.type);
      if (shape) out.push(...judgeResource(r.d, r.face, shape, res, isExpression));
    });
  }
  return out;
}

/** A part's template face for the rule id `id`. */
function partFace(p: RuleDescription, id: string): TemplateFace {
  const face = (["cloudformation", "arm", "kcc"] as const).map((f) => p.faces[f]).find((f) => f?.id === id);
  if (!face) throw new Error(`rule description ${p.key}: a part has no template face ${id}`);
  return face;
}

function judgeResource(d: RuleDescription, face: TemplateFace, shape: Shape, res: TemplateResource, isExpression: (v: unknown) => boolean): TemplateFinding[] {
  const out: TemplateFinding[] = [];
  const scope = jsonScope(res.root, shape, isExpression);
  const subjects = subjectsOf(d, scope);
  if (subjects.kind === "unknown") {
    if (face.unknown === "fail") out.push(templateFinding(face, res.name, scope, undefined, res.type));
    return out;
  }
  for (const s of subjects.subjects) {
    const v = s.unknown ? { state: "unknown" as const } : judge(d, s.scope);
    if (v.state === "fail" || (v.state === "unknown" && face.unknown === "fail")) {
      out.push(templateFinding(face, res.name, s.scope, s.index, res.type));
    }
  }
  return out;
}

function templateFinding(face: TemplateFace, name: string, scope: Scope, index?: number, type?: string): TemplateFinding {
  const level = face.levels?.find((l) => evaluate(l.when, scope).state === "true")?.level ?? face.level;
  return { checkId: face.id, severity: level, message: renderMessage(face.message, messageArgs(name, scope, index, type)), entity: name };
}

// ── Faces, sets and checks on a description ─────────────────────────

export type TemplateFormat = "cloudformation" | "arm" | "kcc";

/** The face of `d` for `format`, checked against the id the rule file declares. */
export function faceOf(d: RuleDescription, format: TemplateFormat, id: string): TemplateFace {
  const face = d.faces[format];
  if (!face) throw new Error(`rule description ${d.key} has no ${format} face`);
  if (face.id !== id) throw new Error(`rule description ${d.key}: the ${format} face is ${face.id}, not ${id}`);
  return face;
}

/** The Terraform face of `d`, checked against the id the rule file declares. */
export function terraformFaceOf(d: RuleDescription, id: string): TerraformFace {
  const face = d.faces.terraform;
  if (!face) throw new Error(`rule description ${d.key} has no terraform face`);
  if (face.id !== id) throw new Error(`rule description ${d.key}: the terraform face is ${face.id}, not ${id}`);
  return face;
}

/** The chant rules a Terraform port credits: the template faces' ids, then the face's {@link TerraformFace.ports}. */
export function portedIds(d: RuleDescription): string[] {
  const faces = (["cloudformation", "arm", "kcc"] as const).flatMap((f) => (d.faces[f] ? [d.faces[f]!.id] : []));
  return [...faces, ...(d.faces.terraform?.ports ?? [])];
}

function names(c: Condition, out: Set<string>, lists: Set<string>): void {
  if ("all" in c) c.all.forEach((x) => names(x, out, lists));
  else if ("any" in c) c.any.forEach((x) => names(x, out, lists));
  else if ("not" in c) names(c.not, out, lists);
  else if ("some" in c || "every" in c || "none" in c) {
    lists.add("some" in c ? c.some : "every" in c ? c.every : c.none);
  } else out.add(c.attr);
}

/**
 * Check a description is complete: every attribute the condition reads has a
 * path on every shape of every face, and a set rule has its catalog. Thrown at
 * module load, so a description with a hole fails the first test that imports it.
 */
export function validate(d: RuleDescription): void {
  const scalars = new Set<string>();
  const lists = new Set<string>();
  if (d.when) names(d.when, scalars, lists);
  names(d.require, scalars, lists);
  if (Array.isArray(d.each) && d.faces.terraform) throw new Error(`rule description ${d.key}: a nested each is for template faces; the terraform face cannot read it`);
  if (d.parts?.length && d.faces.terraform) throw new Error(`rule description ${d.key}: parts are for template faces; the terraform face cannot read them`);
  for (const p of d.parts ?? []) {
    for (const f of ["cloudformation", "arm", "kcc"] as const) {
      if (d.faces[f] && p.faces[f]?.id !== d.faces[f]!.id) throw new Error(`rule description ${d.key}: part ${p.key} has no ${f} face ${d.faces[f]!.id}`);
    }
    validate(p);
  }
  for (const face of Object.values(d.faces) as Array<TemplateFace | TerraformFace | undefined>) {
    for (const l of (face && "levels" in face ? face.levels : undefined) ?? []) names(l.when, scalars, lists);
  }
  const tfScalars = new Set<string>();
  const tfLists = new Set<string>();
  if (d.faces.terraform?.when) names(d.faces.terraform.when, tfScalars, tfLists);
  for (const [format, face] of Object.entries(d.faces) as Array<[string, TemplateFace | TerraformFace | undefined]>) {
    if (!face) continue;
    const own = format === "terraform";
    const faceScalars = own ? new Set([...scalars, ...tfScalars]) : scalars;
    const faceLists = own ? new Set([...lists, ...tfLists]) : lists;
    for (const shape of face.resources) {
      let where: AttrMap = shape.attrs;
      for (const name of d.each === undefined ? [] : typeof d.each === "string" ? [d.each] : d.each) {
        const top = where[name];
        if (top === undefined || typeof top === "string") throw new Error(`rule description ${d.key}: ${format} ${shape.type} has no list path for "${name}"`);
        // A nested each reads what an element does not name from the enclosing element.
        where = typeof d.each === "string" ? top.attrs : { ...where, ...top.attrs };
      }
      for (const a of faceScalars) {
        if (typeof where[a] !== "string") throw new Error(`rule description ${d.key}: ${format} ${shape.type} has no path for "${a}"`);
      }
      for (const l of faceLists) {
        const p = where[l];
        if (p === undefined || typeof p === "string") throw new Error(`rule description ${d.key}: ${format} ${shape.type} has no list path for "${l}"`);
      }
    }
  }
  for (const s of d.faces.terraform?.resources ?? []) {
    for (const [a, p] of Object.entries(s.attrs)) {
      const paths = typeof p === "string" ? [p] : [..."list" in p ? [p.list] : [], ...Object.values(p.attrs).filter((x): x is string => typeof x === "string")];
      if (paths.includes("")) throw new Error(`rule description ${d.key}: terraform ${s.type} gives "${a}" the empty path, which only a template face reads`);
    }
    for (const b of s.blocks ?? []) {
      if (typeof s.attrs[b] !== "string") throw new Error(`rule description ${d.key}: terraform ${s.type} lists "${b}" in blocks, which has no path in attrs`);
    }
  }
  const tf = d.faces.terraform;
  if (tf && tf.set !== undefined && !tf.catalog) throw new Error(`rule description ${d.key}: ${tf.id} is in the ${tf.set} set but has no catalog entry`);
}
