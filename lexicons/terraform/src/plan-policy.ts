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
  guardPlanValue,
  planPathMarked,
  planPathSteps,
  warn,
  UnknownPlanValueError,
  type AttributePath,
  type PathStep,
  type PlanAttributes,
  type PlanFinding,
  type PlanPolicy,
  type PlanPolicyResult,
  type PlanValue,
} from "@intentius/chant/plan-policy";

export { deny, warn, UnknownPlanValueError };
export type { AttributePath, PathStep, PlanAttributes, PlanFinding, PlanPolicy, PlanPolicyResult, PlanValue };

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);

/** What a plan does to a resource, with a replacement as one action. */
export type PlanAction = "create" | "update" | "delete" | "replace" | "read" | "no-op";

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
    this.before = guardPlanValue(isObject(change.before) ? change.before : {}, undefined, this.address, "before", []) as PlanAttributes;
    this.after = guardPlanValue(isObject(change.after) ? change.after : {}, change.after_unknown, this.address, "after", []) as PlanAttributes;
  }

  /** Whether the plan knows the value at `path` in `after`; false when it, or anything under it, is known only after apply. */
  isKnown(path: AttributePath): boolean {
    return !planPathMarked(this.#change.after_unknown, planPathSteps(path));
  }

  /** Whether the value at `path` in `after` (or in `before`, with `{ before: true }`) is marked sensitive, or holds one that is. */
  isSensitive(path: AttributePath, opts?: { before?: boolean }): boolean {
    const tree = opts?.before ? this.#change.before_sensitive : this.#change.after_sensitive;
    return planPathMarked(tree, planPathSteps(path));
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
