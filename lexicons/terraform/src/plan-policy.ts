/**
 * Plan policies over a Terraform plan (#5654): the typed plan that
 * `chant plan policy` hands a policy made with this module's {@link policy}.
 *
 * The input is the document `terraform show -json <planfile>` prints, from
 * Terraform, OpenTofu or choudoufu alike. The plan is typed; attribute values
 * are not (`after` reads as `any`), since a provider's schema is not loaded
 * to check a policy.
 *
 * Unknown values. An attribute the plan knows only after apply is marked in
 * `after_unknown`. Reading one from `after` throws, naming the resource and
 * the attribute, and `chant plan policy` refuses the plan: a rule that cannot
 * see the value does not pass. A rule that can handle it asks first, with
 * `r.isKnown("path")`.
 *
 * Sensitive values. They are in the plan, and a policy reads them like any
 * other value. `r.isSensitive("path")` says whether one is marked, so a rule
 * can leave it out of a message.
 *
 * Like `./change-set`, this module imports only `@intentius/chant` subpaths,
 * so it bundles into the sandboxed policy child without the lexicon's entry
 * point.
 */

import {
  definePlanPolicy,
  deny,
  warn,
  UnknownPlanValueError,
  type PlanFinding,
  type PlanPolicy,
  type PlanPolicyResult,
} from "@intentius/chant/plan-policy";

export { deny, warn, UnknownPlanValueError };
export type { PlanFinding, PlanPolicy, PlanPolicyResult };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);

/** An attribute value. Untyped by design: a plan carries whatever the provider schema says. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PlanValue = any;

/** A resource's attributes as the plan has them. */
export type PlanAttributes = Readonly<Record<string, PlanValue>>;

/** One step of an attribute path: a key, or an index into a list. */
export type PathStep = string | number;

/** `"ingress.0.cidr_blocks"`, `"ingress[0].cidr_blocks"` or `["ingress", 0, "cidr_blocks"]`. */
export type AttributePath = string | readonly PathStep[];

/** What a plan does to a resource, with a replacement as one action. */
export type PlanAction = "create" | "update" | "delete" | "replace" | "read" | "no-op";

function parsePath(path: AttributePath): PathStep[] {
  if (Array.isArray(path)) return [...path];
  return String(path)
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .filter((s) => s !== "")
    .map((s) => (/^\d+$/.test(s) ? Number(s) : s));
}

function showPath(steps: readonly PathStep[]): string {
  return steps.map((s, i) => (typeof s === "number" ? `[${s}]` : i === 0 ? s : `.${s}`)).join("");
}

/** Whether a mark tree (`after_unknown`, `after_sensitive`) marks `path`: `true` on the path or on a prefix of it, or anywhere under it. */
function markedAt(tree: unknown, path: readonly PathStep[]): boolean {
  let at: unknown = tree;
  for (const step of path) {
    if (at === true) return true;
    if (Array.isArray(at) && typeof step === "number") at = at[step];
    else if (isObject(at)) at = at[String(step)];
    else return false;
  }
  return marksAnything(at);
}

function marksAnything(v: unknown): boolean {
  if (v === true) return true;
  if (Array.isArray(v)) return v.some(marksAnything);
  if (isObject(v)) return Object.values(v).some(marksAnything);
  return false;
}

function childMark(tree: unknown, key: PropertyKey): unknown {
  if (Array.isArray(tree)) return typeof key === "string" && /^\d+$/.test(key) ? tree[Number(key)] : undefined;
  if (isObject(tree) && typeof key === "string") return tree[key];
  return undefined;
}

const UNKNOWN_HINT = (path: readonly PathStep[]) =>
  `Ask r.isKnown(${JSON.stringify(showPath(path))}) first to decide what an unknown value means for this rule.`;

/** Node's inspection hook (`util.inspect.custom`), named by its registered symbol so this module needs no `node:util`. */
const INSPECT = Symbol.for("nodejs.util.inspect.custom");

/** What inspecting a guarded value shows for a value the plan knows only after apply (#5665). */
const UNKNOWN_SHOWN = Object.freeze({ [INSPECT]: () => "(known after apply)" });

/**
 * A read-only view of `value` that throws {@link UnknownPlanValueError} when
 * a read reaches a value `unknown` marks. Enumerating keys includes the
 * unknown ones, so `Object.entries` and `JSON.stringify` refuse too rather
 * than skip them.
 *
 * Every trap that hands back a value or a descriptor is guarded (#5663):
 * `get`; `getOwnPropertyDescriptor` (and so `Object.getOwnPropertyDescriptors`,
 * `Object.keys`, `Object.assign`, spread and `for...in`), which gives a
 * known value guarded and refuses an unknown one, as a read of it would;
 * `has` and `ownKeys`, which give names only. Every trap that would change
 * the target refuses: `set`, `defineProperty`, `deleteProperty`,
 * `setPrototypeOf` and `preventExtensions` (so `Object.freeze` too).
 * `getPrototypeOf` and `isExtensible` give what the target has; `apply` and
 * `construct` do not apply to plan values, which are data.
 *
 * Inspection (#5665): the proxy's target is a shadow holding only Node's
 * `util.inspect.custom` hook, which renders the guarded value with
 * `(known after apply)` for each unknown one. `util.inspect`, `console.log`
 * and `%o` therefore never see the plan's own object.
 */
function guarded(value: unknown, unknown: unknown, address: string, base: string, path: PathStep[]): unknown {
  if (value === null || typeof value !== "object") return value;
  const target = value as Json;
  const cache = new Map<PropertyKey, unknown>();
  const unknownKeys = (): string[] => {
    if (Array.isArray(unknown)) return unknown.flatMap((m, i) => (m === true ? [String(i)] : []));
    if (isObject(unknown)) return Object.entries(unknown).flatMap(([k, m]) => (m === true ? [k] : []));
    return [];
  };
  const refuse = (): never => {
    throw new Error(`${address}: ${base} is read-only in a plan policy`);
  };
  const stepsTo = (t: Json, key: PropertyKey): PathStep[] => [
    ...path,
    typeof key === "string" && Array.isArray(t) && /^\d+$/.test(key) ? Number(key) : (key as string),
  ];
  /** The guarded value at an own key, or a throw when the plan knows it only after apply. */
  const read = (t: Json, key: string): unknown => {
    const mark = childMark(unknown, key);
    if (mark === true) {
      const steps = stepsTo(t, key);
      throw new UnknownPlanValueError(address, `${base}.${showPath(steps)}`, UNKNOWN_HINT(steps));
    }
    if (cache.has(key)) return cache.get(key);
    const out = guarded(t[key as keyof typeof t], mark, address, base, stepsTo(t, key));
    cache.set(key, out);
    return out;
  };
  /**
   * What inspecting this value shows (#5665): each known value, guarded, and
   * `(known after apply)` for each unknown one, so `util.inspect` and
   * `console.log` show no more than `after` gives and nothing `raw` hides.
   */
  const shown = (): unknown => {
    const out: Json = Array.isArray(target) ? ([] as unknown as Json) : {};
    const keys = Array.isArray(target)
      ? Array.from({ length: Math.max(target.length, Array.isArray(unknown) ? unknown.length : 0) }, (_, i) => String(i))
      : [...new Set([...Object.keys(target), ...unknownKeys()])];
    for (const key of keys) {
      const value = childMark(unknown, key) === true ? UNKNOWN_SHOWN : read(target, key);
      Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
    }
    return out;
  };
  // Node's util.inspect formats a proxy's target and reads the inspection hook from it, without any trap. So the
  // target is a shadow that holds no plan value, only the hook: every trap below reads the plan's own object (#5665).
  const shadow: Json = Array.isArray(target) ? (new Array(target.length) as unknown as Json) : Object.create(Object.getPrototypeOf(target));
  Object.defineProperty(shadow, INSPECT, { value: shown, configurable: true });
  return new Proxy(shadow, {
    get(s, key, receiver) {
      // A symbol names no plan value: the hook above, or what the prototype gives.
      if (typeof key === "symbol") return Reflect.get(s, key, receiver);
      if (childMark(unknown, key) === true) return read(target, key);
      if (!Object.prototype.hasOwnProperty.call(target, key)) return Reflect.get(target, key, receiver);
      return read(target, key);
    },
    has(_s, key) {
      return Reflect.has(target, key) || (typeof key === "string" && unknownKeys().includes(key));
    },
    ownKeys() {
      const keys = Reflect.ownKeys(target);
      for (const k of unknownKeys()) if (!keys.includes(k)) keys.push(k);
      return keys;
    },
    getOwnPropertyDescriptor(_s, key) {
      const t = target;
      if (typeof key === "symbol") return Reflect.getOwnPropertyDescriptor(t, key);
      const own = Reflect.getOwnPropertyDescriptor(t, key);
      if (childMark(unknown, key) === true) return read(t, key) as never;
      if (!own) return undefined;
      // A non-configurable property (an array's length) must be reported as it is; it holds no plan value.
      if (!("value" in own) || !own.configurable) return own;
      // Reported configurable, so the proxy may give a value other than the target's.
      return { value: read(t, key), writable: false, enumerable: own.enumerable, configurable: true };
    },
    set: refuse,
    defineProperty: refuse,
    deleteProperty: refuse,
    setPrototypeOf: refuse,
    preventExtensions: refuse,
  });
}

/** One entry of the plan's `resource_changes`. */
export class ResourceChange {
  /** `module.app.aws_instance.web[0]` */
  readonly address: string;
  /** The address before a `moved` block, when there was one. */
  readonly previousAddress?: string;
  /** `module.app`, or `""` in the root module. */
  readonly moduleAddress: string;
  readonly mode: "managed" | "data";
  readonly type: string;
  readonly name: string;
  readonly index?: string | number;
  readonly providerName: string;
  /** The plan's own action list, `["delete", "create"]` for a replacement. */
  readonly actions: readonly string[];
  /** The actions as one word. */
  readonly action: PlanAction;
  /** Attributes before the change. Empty for a create. */
  readonly before: PlanAttributes;
  /** Attributes after the change. Empty for a delete. Reading a value known only after apply throws. */
  readonly after: PlanAttributes;
  /**
   * The entry as the plan has it, unguarded: a value known only after apply
   * is absent from `raw.change.after`, not refused. Read `after` instead
   * when an unknown value must not pass.
   */
  readonly raw: Readonly<Json>;
  readonly #change: Json;

  constructor(entry: Json) {
    const change = isObject(entry.change) ? entry.change : {};
    this.raw = entry;
    this.#change = change;
    this.address = String(entry.address ?? "");
    if (typeof entry.previous_address === "string") this.previousAddress = entry.previous_address;
    this.moduleAddress = typeof entry.module_address === "string" ? entry.module_address : "";
    this.mode = entry.mode === "data" ? "data" : "managed";
    this.type = String(entry.type ?? "");
    this.name = String(entry.name ?? "");
    if (typeof entry.index === "string" || typeof entry.index === "number") this.index = entry.index;
    this.providerName = String(entry.provider_name ?? "");
    this.actions = Object.freeze(Array.isArray(change.actions) ? change.actions.map(String) : []);
    this.action = actionOf(this.actions);
    this.before = guarded(isObject(change.before) ? change.before : {}, undefined, this.address, "before", []) as PlanAttributes;
    this.after = guarded(isObject(change.after) ? change.after : {}, change.after_unknown, this.address, "after", []) as PlanAttributes;
  }

  /** Whether the plan knows the value at `path` in `after`; false when it, or anything under it, is known only after apply. */
  isKnown(path: AttributePath): boolean {
    return !markedAt(this.#change.after_unknown, parsePath(path));
  }

  /** Whether the value at `path` in `after` (or in `before`, with `{ before: true }`) is marked sensitive, or holds one that is. */
  isSensitive(path: AttributePath, opts?: { before?: boolean }): boolean {
    const tree = opts?.before ? this.#change.before_sensitive : this.#change.after_sensitive;
    return markedAt(tree, parsePath(path));
  }
}

function actionOf(actions: readonly string[]): PlanAction {
  if (actions.includes("delete") && actions.includes("create")) return "replace";
  const one = actions[0];
  if (one === "create" || one === "update" || one === "delete" || one === "read") return one;
  return "no-op";
}

/** Thrown when stdin is not a Terraform plan. */
export class NotAPlanError extends Error {
  constructor(why: string) {
    super(`the input is not a Terraform plan (${why}); pipe in the document \`terraform show -json <planfile>\` prints`);
    this.name = "NotAPlanError";
  }
}

/**
 * Thrown when the plan errored (`"errored": true`): the engine stopped
 * planning part way, so the plan does not say what an apply would do. A
 * plan that errored is not evaluated.
 */
export class ErroredPlanError extends Error {
  constructor() {
    super("the plan errored (\"errored\": true), so it does not say what an apply would do; a plan that errored is not evaluated. Fix the error the plan reported and plan again");
    this.name = "ErroredPlanError";
  }
}

/** A Terraform plan, from `show -json`. */
export class TerraformPlan {
  readonly formatVersion: string;
  readonly terraformVersion?: string;
  /** Every `resource_changes` entry, in plan order. */
  readonly resourceChanges: readonly ResourceChange[];
  /**
   * The document as `show -json` printed it, unguarded: a value known only
   * after apply is absent here, not refused, so read attributes through
   * `resourceChanges` (`r.after`) when an unknown value must not pass.
   */
  readonly raw: Readonly<Json>;

  constructor(document: unknown) {
    if (!isObject(document)) throw new NotAPlanError("not a JSON object");
    if (typeof document.format_version !== "string") throw new NotAPlanError("no format_version");
    if (!("planned_values" in document) && !("resource_changes" in document)) {
      throw new NotAPlanError("no planned_values or resource_changes: `show -json` of a state, not a plan");
    }
    if ("resource_changes" in document && !Array.isArray(document.resource_changes)) {
      throw new NotAPlanError("resource_changes is not a list");
    }
    if (document.errored === true) throw new ErroredPlanError();
    this.raw = document;
    this.formatVersion = document.format_version;
    if (typeof document.terraform_version === "string") this.terraformVersion = document.terraform_version;
    const entries = (document.resource_changes as unknown[] | undefined) ?? [];
    this.resourceChanges = Object.freeze(entries.filter(isObject).map((e) => new ResourceChange(e)));
  }

  #managed(type: string | undefined, keep: (r: ResourceChange) => boolean): ResourceChange[] {
    return this.resourceChanges.filter((r) => r.mode === "managed" && (type === undefined || r.type === type) && keep(r));
  }

  /** Managed resources the plan creates, of `type` when given. A replacement counts, as a delete and a create. */
  creates(type?: string): ResourceChange[] {
    return this.#managed(type, (r) => r.actions.includes("create"));
  }

  /** Managed resources the plan updates in place. */
  updates(type?: string): ResourceChange[] {
    return this.#managed(type, (r) => r.action === "update");
  }

  /** Managed resources the plan deletes. A replacement counts. */
  deletes(type?: string): ResourceChange[] {
    return this.#managed(type, (r) => r.actions.includes("delete"));
  }

  /** Managed resources the plan replaces. */
  replaces(type?: string): ResourceChange[] {
    return this.#managed(type, (r) => r.action === "replace");
  }

  /** Managed resources the plan changes in any way: creates, updates, deletes, replaces. */
  changes(type?: string): ResourceChange[] {
    return this.#managed(type, (r) => r.action !== "no-op" && r.action !== "read");
  }

  /** Managed resources that exist after the plan applies: created, updated, replaced, or left alone. */
  resources(type?: string): ResourceChange[] {
    return this.#managed(type, (r) => r.action !== "delete" && r.action !== "read");
  }

  /** Data sources the plan reads during apply, because their arguments are known only then. */
  reads(type?: string): ResourceChange[] {
    return this.resourceChanges.filter((r) => r.mode === "data" && (type === undefined || r.type === type) && r.action === "read");
  }
}

/** Read `document` as a Terraform plan. Throws {@link NotAPlanError} when it is not one. */
export function terraformPlan(document: unknown): TerraformPlan {
  return new TerraformPlan(document);
}

type Evaluate = (plan: TerraformPlan) => PlanPolicyResult | Promise<PlanPolicyResult>;

/**
 * A plan policy over a Terraform plan.
 *
 * ```ts
 * export default policy((plan) =>
 *   plan.creates("aws_instance")
 *     .filter((r) => r.after.instance_type !== "t3.micro")
 *     .map((r) => deny(`${r.address} must be t3.micro`, r)),
 * );
 * ```
 */
export function policy(evaluate: Evaluate): PlanPolicy<TerraformPlan>;
export function policy(name: string, evaluate: Evaluate): PlanPolicy<TerraformPlan>;
export function policy(a: string | Evaluate, b?: Evaluate): PlanPolicy<TerraformPlan> {
  const [name, evaluate] = typeof a === "string" ? [a, b] : [undefined, a];
  return definePlanPolicy({ name, engine: "terraform", adapt: terraformPlan, evaluate: evaluate as Evaluate });
}
