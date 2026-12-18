/**
 * Plan policies in TypeScript (#5654): the authoring surface.
 *
 * A plan policy is a function over a plan that returns findings. `deny`
 * refuses the plan and `warn` only reports. `chant plan policy <path...>`
 * reads a plan on stdin, runs every policy the files export inside the
 * sandbox and prints the verdict as JSON (`./plan-policy/command.ts`).
 *
 * Core knows no engine. `policy(fn)` hands `fn` the parsed document as it
 * came in. A lexicon gives its plan a type by wrapping {@link definePlanPolicy}
 * with an `adapt` function, which turns the document into its own plan
 * object (the terraform lexicon's `plan-policy` module does this for
 * `terraform show -json`). The adapter travels with the policy object, so
 * the command needs no engine flag.
 *
 * This module runs inside the sandboxed child and must stay free of node
 * imports and of anything heavy: it is bundled with every policy.
 */

/** Marks a plan policy object. `Symbol.for`, so two bundled copies of this module agree. */
export const PLAN_POLICY = Symbol.for("chant.planPolicy");
/** Marks a finding made by {@link deny} or {@link warn}. */
export const PLAN_FINDING = Symbol.for("chant.planPolicyFinding");

/** What one policy reports for one thing in the plan. */
export interface PlanFinding {
  readonly [PLAN_FINDING]: true;
  readonly level: "deny" | "warn";
  readonly message: string;
  /** The resource address the finding is about, when the policy named one. */
  readonly resource?: string;
  /** The rule id, when it differs from the policy's own name. */
  readonly rule?: string;
}

/** Something a finding can be about: an address, or anything carrying one (a resource change). */
export type FindingSubject = string | { readonly address: string };

export interface FindingOptions {
  /** The resource the finding is about. */
  resource?: FindingSubject;
  /** The rule id to report instead of the policy's name. */
  rule?: string;
}

/** What a policy function may return: findings, arrays of them nested any depth, and nothing for a pass. */
export type PlanPolicyResult = PlanFinding | null | undefined | false | readonly PlanPolicyResult[];

/** A plan policy, as `export default policy(...)` produces it. */
export interface PlanPolicy<P = unknown> {
  readonly [PLAN_POLICY]: true;
  /** The rule name findings carry. Unset, the export's name, or the file's name for a default export. */
  readonly name?: string;
  /** The engine the policy reads plans of (`"terraform"`), when a lexicon made it. */
  readonly engine?: string;
  /** Turns the document on stdin into the plan `evaluate` reads. */
  readonly adapt: (document: unknown) => P;
  readonly evaluate: (plan: P) => PlanPolicyResult | Promise<PlanPolicyResult>;
}

/** The verdict one entry of the command's output carries. */
export interface PlanVerdictEntry {
  rule: string;
  resource: string;
  message: string;
}

/** What `chant plan policy` prints. Both arrays are always present. */
export interface PlanVerdict {
  denials: PlanVerdictEntry[];
  warnings: PlanVerdictEntry[];
}

/**
 * Thrown when a policy reads a value the plan does not know until apply. A
 * plan engine's adapter throws it; the command turns it into a refusal that
 * names the attribute, never a pass.
 */
export class UnknownPlanValueError extends Error {
  readonly address: string;
  readonly path: string;
  constructor(address: string, path: string, hint?: string) {
    super(
      `${address}: ${path} is known only after apply, so the policy cannot judge it from the plan.` +
        (hint ? ` ${hint}` : ""),
    );
    this.name = "UnknownPlanValueError";
    this.address = address;
    this.path = path;
  }
}

/** For a lexicon: a plan policy whose plan is `adapt(document)`. */
export function definePlanPolicy<P>(def: {
  name?: string;
  engine?: string;
  adapt: (document: unknown) => P;
  evaluate: (plan: P) => PlanPolicyResult | Promise<PlanPolicyResult>;
}): PlanPolicy<P> {
  if (typeof def.evaluate !== "function") throw new TypeError("a plan policy needs a function over the plan");
  if (def.name !== undefined && (typeof def.name !== "string" || def.name.trim() === "")) {
    throw new TypeError("a plan policy's name must be a non-empty string");
  }
  return Object.freeze({ [PLAN_POLICY]: true as const, ...def });
}

/**
 * A plan policy over the document as it came in, untyped. A lexicon's own
 * `policy` (the terraform lexicon's `@intentius/chant-lexicon-terraform/plan-policy`)
 * gives the function a typed plan instead.
 *
 * ```ts
 * export default policy("no-empty-plan", (doc) => ...);
 * ```
 */
export function policy(evaluate: (document: unknown) => PlanPolicyResult | Promise<PlanPolicyResult>): PlanPolicy<unknown>;
export function policy(name: string, evaluate: (document: unknown) => PlanPolicyResult | Promise<PlanPolicyResult>): PlanPolicy<unknown>;
export function policy(
  a: string | ((document: unknown) => PlanPolicyResult | Promise<PlanPolicyResult>),
  b?: (document: unknown) => PlanPolicyResult | Promise<PlanPolicyResult>,
): PlanPolicy<unknown> {
  const [name, evaluate] = typeof a === "string" ? [a, b] : [undefined, a];
  return definePlanPolicy({ name, adapt: (d) => d, evaluate: evaluate as (d: unknown) => PlanPolicyResult });
}

function finding(level: "deny" | "warn", message: string, at?: FindingSubject | FindingOptions): PlanFinding {
  if (typeof message !== "string" || message.trim() === "") throw new TypeError(`${level}() needs a message`);
  let resource: string | undefined;
  let rule: string | undefined;
  if (typeof at === "string") resource = at;
  else if (at && typeof at === "object") {
    if ("address" in at && typeof at.address === "string") resource = at.address;
    else {
      const opts = at as FindingOptions;
      if (opts.resource !== undefined) resource = typeof opts.resource === "string" ? opts.resource : opts.resource.address;
      rule = opts.rule;
    }
  }
  return Object.freeze({
    [PLAN_FINDING]: true as const,
    level,
    message,
    ...(resource !== undefined ? { resource } : {}),
    ...(rule !== undefined ? { rule } : {}),
  });
}

/** Refuse the plan. `at` names the resource: an address, a resource change, or `{ resource, rule }`. */
export function deny(message: string, at?: FindingSubject | FindingOptions): PlanFinding {
  return finding("deny", message, at);
}

/** Report without refusing. Takes the same arguments as {@link deny}. */
export function warn(message: string, at?: FindingSubject | FindingOptions): PlanFinding {
  return finding("warn", message, at);
}

export function isPlanPolicy(value: unknown): value is PlanPolicy {
  return typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[PLAN_POLICY] === true;
}

export function isPlanFinding(value: unknown): value is PlanFinding {
  return typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[PLAN_FINDING] === true;
}

/** One policy as a file exports it, with the rule name findings fall back to. */
export interface LoadedPlanPolicy {
  policy: PlanPolicy;
  /** The policy file, for messages. */
  file: string;
  /** `policy.name`, else the export's name, else the file's base name for a default export. */
  rule: string;
}

/** The plan policies a module namespace exports, in export order. */
export function planPoliciesOf(namespace: Record<string, unknown>, file: string): LoadedPlanPolicy[] {
  const base = file.replace(/^.*[\\/]/, "").replace(/\.(m|c)?[jt]s$/, "");
  const out: LoadedPlanPolicy[] = [];
  const seen = new Set<unknown>();
  for (const [exportName, value] of Object.entries(namespace)) {
    if (!isPlanPolicy(value) || seen.has(value)) continue;
    seen.add(value);
    out.push({ policy: value, file, rule: value.name ?? (exportName === "default" ? base : exportName) });
  }
  return out;
}

/** Thrown when a policy cannot be run to a verdict. The command reports it and exits non-zero. */
export class PlanPolicyError extends Error {
  readonly file: string;
  readonly rule: string;
  /** What the policy threw, when it threw. */
  readonly thrown?: unknown;
  constructor(file: string, rule: string, message: string, thrown?: unknown) {
    super(`${rule} (${file}): ${message}`);
    this.name = "PlanPolicyError";
    this.file = file;
    this.rule = rule;
    if (thrown !== undefined) this.thrown = thrown;
  }
}

function collect(result: PlanPolicyResult, into: PlanFinding[], where: LoadedPlanPolicy): void {
  if (result === null || result === undefined || result === false) return;
  if (Array.isArray(result)) {
    for (const item of result) collect(item as PlanPolicyResult, into, where);
    return;
  }
  if (isPlanFinding(result)) {
    into.push(result);
    return;
  }
  const shown = typeof result === "object" ? "an object" : JSON.stringify(result);
  throw new PlanPolicyError(where.file, where.rule, `returned ${shown}, not deny(), warn(), an array of them or nothing`);
}

/**
 * Run `policies` over one plan document and gather the verdict. Any error a
 * policy throws, an unknown value read among them, stops the run: a policy
 * that could not finish has not passed.
 */
export async function evaluatePlanPolicies(policies: readonly LoadedPlanPolicy[], document: unknown): Promise<PlanVerdict> {
  const verdict: PlanVerdict = { denials: [], warnings: [] };
  const adapted = new Map<PlanPolicy["adapt"], unknown>();
  for (const loaded of policies) {
    const { policy: p } = loaded;
    let plan: unknown;
    try {
      if (!adapted.has(p.adapt)) adapted.set(p.adapt, p.adapt(document));
      plan = adapted.get(p.adapt);
    } catch (err) {
      throw new PlanPolicyError(loaded.file, loaded.rule, `the plan could not be read: ${messageOf(err)}`, err);
    }
    let result: PlanPolicyResult;
    try {
      result = await p.evaluate(plan);
    } catch (err) {
      if (err instanceof PlanPolicyError) throw err;
      throw new PlanPolicyError(loaded.file, loaded.rule, messageOf(err), err);
    }
    const findings: PlanFinding[] = [];
    collect(result, findings, loaded);
    for (const f of findings) {
      const entry: PlanVerdictEntry = { rule: f.rule ?? loaded.rule, resource: f.resource ?? "", message: f.message };
      (f.level === "deny" ? verdict.denials : verdict.warnings).push(entry);
    }
  }
  return verdict;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Whether `value` has the shape `chant plan policy` prints. */
export function isPlanVerdict(value: unknown): value is PlanVerdict {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  const entries = (xs: unknown): boolean =>
    Array.isArray(xs) &&
    xs.every(
      (e) =>
        typeof e === "object" &&
        e !== null &&
        typeof (e as PlanVerdictEntry).rule === "string" &&
        typeof (e as PlanVerdictEntry).resource === "string" &&
        typeof (e as PlanVerdictEntry).message === "string",
    );
  return entries(v.denials) && entries(v.warnings);
}
