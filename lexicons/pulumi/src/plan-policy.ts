/**
 * Plan policies over a Pulumi preview (#5712): the typed preview that
 * `chant plan policy` hands a policy made with this module's {@link policy}.
 * The terraform lexicon's `plan-policy` module is the same surface over a
 * Terraform plan.
 *
 * The input is the document `pulumi preview --json` prints, or
 * `plunge preview --json`. The preview is typed; input values are not
 * (`after` reads as `any`), since a provider's schema is not loaded to check
 * a policy. `--show-sames` puts the resources the preview leaves alone in
 * the document; without it `resources()` holds only what changes.
 *
 * Unknown values. An input the preview knows only after the update is
 * Pulumi's unknown sentinel, and a name the engine drew for this preview is
 * drawn again by the update (`./change-set.ts`). Reading either from `after`
 * throws, naming the resource and the input, and `chant plan policy` refuses
 * the preview: a rule that cannot see the value does not pass. A rule that
 * can handle it asks first, with `r.isKnown("path")`.
 *
 * Secrets. A preview blinds a secret, so its value reads as `"[secret]"`.
 * `r.isSensitive("path")` says whether a value is one or holds one.
 *
 * Like `./change-set`, this module imports only `@intentius/chant` subpaths
 * and modules beside it that do the same, so it bundles into the sandboxed
 * policy child without the lexicon's entry point.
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
import { isPulumiNodeless, parsePulumiUrn } from "@intentius/chant/pulumi-urn";
import { PULUMI_GENERATED, pulumiPlannedInputs, pulumiSteps, pulumiStepsAction, pulumiStepStates, type PulumiStep } from "./change-set";
import { isObject, isSecret, isUnknown, propertyKeys, type Json } from "./values";

export { deny, warn, UnknownPlanValueError };
export type { AttributePath, PathStep, PlanAttributes, PlanFinding, PlanPolicy, PlanPolicyResult, PlanValue };

/** What a preview does to a resource, with a replacement as one action. */
export type PlanAction = "create" | "update" | "delete" | "replace" | "read" | "forget" | "no-op";

/** `true` in place of each value `marked` holds for, in the shape of `value`; undefined when there is none. */
function markTree(value: unknown, marked: (v: unknown) => boolean): unknown {
  if (marked(value)) return true;
  if (isSecret(value)) return undefined;
  if (Array.isArray(value)) {
    const marks = value.map((v) => markTree(v, marked));
    return marks.some((m) => m !== undefined) ? marks : undefined;
  }
  if (isObject(value)) {
    const marks = Object.entries(value).flatMap(([k, v]) => {
      const m = markTree(v, marked);
      return m === undefined ? [] : [[k, m] as const];
    });
    return marks.length > 0 ? Object.fromEntries(marks) : undefined;
  }
  return undefined;
}

/** A state's inputs, without Pulumi's own bookkeeping keys (`__defaults`). */
function inputsOf(inputs: unknown): Json {
  return isObject(inputs) ? Object.fromEntries(propertyKeys(inputs).map((k) => [k, inputs[k]])) : {};
}

/** What the preview does to one resource: every step it printed for one URN. */
export class ResourceChange {
  readonly urn: string;
  /** The URN, under the name findings read: `deny(message, r)`. */
  readonly address: string;
  /** The type token, `aws:s3/bucket:Bucket`. */
  readonly type: string;
  /** The name the program gave it. */
  readonly name: string;
  readonly project: string;
  readonly stack: string;
  /** The URN of the component or resource it was registered under, when the preview names one. */
  readonly parent?: string;
  /** False for a component, which groups resources and is none itself. */
  readonly custom: boolean;
  /** The engine's own step ops, `["replace"]` or `["create-replacement", "delete-replaced"]` for a replacement. */
  readonly ops: readonly string[];
  /** The ops as one word. */
  readonly action: PlanAction;
  /** Inputs before the change. Empty for a create. */
  readonly before: PlanAttributes;
  /** Inputs after the change. Empty for a delete. Reading a value known only after the update throws. */
  readonly after: PlanAttributes;
  /**
   * The steps as the preview has them, unguarded: a value known only after
   * the update is Pulumi's sentinel string there, not refused. Read `after`
   * instead when an unknown value must not pass.
   */
  readonly raw: readonly Readonly<PulumiStep>[];
  readonly #before: Json;
  readonly #after: Json;
  readonly #unknown: unknown;

  constructor(urn: string, steps: readonly PulumiStep[]) {
    const list = [...steps];
    const decided = pulumiStepsAction(list);
    this.ops = Object.freeze(list.map((s) => s.op ?? ""));
    if (!decided) throw new NotAPreviewError(`${urn} has a step chant does not know: ${this.ops.join(", ")}`);
    const states = pulumiStepStates(list);
    const state = states.after ?? states.before;
    const parsed = parsePulumiUrn(urn);
    this.raw = Object.freeze(list);
    this.urn = urn;
    this.address = urn;
    this.type = parsed?.type ?? state?.type ?? "";
    this.name = parsed?.name ?? urn;
    this.project = parsed?.project ?? "";
    this.stack = parsed?.stack ?? "";
    if (state?.parent) this.parent = state.parent;
    this.custom = state?.custom !== false;
    this.action = decided.action;
    this.#before = inputsOf(states.before?.inputs);
    this.#after = this.action === "delete" ? {} : inputsOf(states.after?.inputs);
    const step = list.find((s) => s.newState !== undefined && s.newState === states.after);
    const planned = step ? pulumiPlannedInputs(step) : null;
    const drawn = Object.keys(this.#after).filter((k) => isObject(planned) && planned[k] === PULUMI_GENERATED && this.#after[k] !== PULUMI_GENERATED);
    const marks = markTree(this.#after, isUnknown);
    this.#unknown = { ...(isObject(marks) ? marks : {}), ...Object.fromEntries(drawn.map((k) => [k, true])) };
    this.before = guardPlanValue(this.#before, undefined, urn, "before") as PlanAttributes;
    this.after = guardPlanValue(this.#after, this.#unknown, urn, "after") as PlanAttributes;
  }

  /** Whether the preview knows the value at `path` in `after`; false when it, or anything under it, is known only after the update. */
  isKnown(path: AttributePath): boolean {
    return !planPathMarked(this.#unknown, planPathSteps(path));
  }

  /** Whether the value at `path` in `after` (or in `before`, with `{ before: true }`) is a secret, or holds one. */
  isSensitive(path: AttributePath, opts?: { before?: boolean }): boolean {
    return planPathMarked(markTree(opts?.before ? this.#before : this.#after, isSecret), planPathSteps(path));
  }
}

/** Thrown when stdin is not a Pulumi preview. */
export class NotAPreviewError extends Error {
  constructor(why: string) {
    super(`the input is not a Pulumi preview (${why}); pipe in the document \`pulumi preview --json\` prints`);
    this.name = "NotAPreviewError";
  }
}

/**
 * Thrown when the preview holds an error diagnostic: the program or a
 * provider stopped it part way, so it does not say what an update would do.
 */
export class ErroredPreviewError extends Error {
  constructor(message: string) {
    super(`the preview errored, so it does not say what an update would do; a preview that errored is not evaluated: ${message}`);
    this.name = "ErroredPreviewError";
  }
}

/** A Pulumi preview, from `preview --json`. */
export class PulumiPreview {
  /** What the preview says of every resource it lists, one per URN, in preview order. The stack and its providers are among them. */
  readonly resourceChanges: readonly ResourceChange[];
  /** The stack the preview ran against, as its URNs name it. */
  readonly stack?: string;
  /** The project, as its URNs name it. */
  readonly project?: string;
  /** The document as `preview --json` printed it, unguarded; see {@link ResourceChange.raw}. */
  readonly raw: Readonly<Json>;

  constructor(document: unknown) {
    if (!isObject(document)) throw new NotAPreviewError("not a JSON object");
    const diagnostics: unknown[] = Array.isArray(document.diagnostics) ? document.diagnostics : [];
    const error = diagnostics.find((d): d is Json => isObject(d) && d.severity === "error");
    if (error) throw new ErroredPreviewError(typeof error.message === "string" ? error.message.trim() : "no message");
    const steps = pulumiSteps(document);
    // An update of a stack with nothing in it prints no steps, and does print the summary.
    if (!steps && !isObject(document.changeSummary)) throw new NotAPreviewError("no steps");
    this.raw = document;
    const byUrn = new Map<string, PulumiStep[]>();
    for (const s of steps ?? []) byUrn.set(s.urn!, [...(byUrn.get(s.urn!) ?? []), s]);
    this.resourceChanges = Object.freeze([...byUrn].map(([urn, list]) => new ResourceChange(urn, list)));
    const named = this.resourceChanges.find((r) => r.stack !== "");
    if (named) {
      this.stack = named.stack;
      this.project = named.project;
    }
  }

  #of(type: string | undefined, keep: (r: ResourceChange) => boolean): ResourceChange[] {
    return this.resourceChanges.filter((r) => (type === undefined ? !isPulumiNodeless(r.type) : r.type === type) && keep(r));
  }

  /** Resources the preview creates, of `type` when given. A replacement counts, as a delete and a create. */
  creates(type?: string): ResourceChange[] {
    return this.#of(type, (r) => r.action === "create" || r.action === "replace");
  }

  /** Resources the preview updates in place. */
  updates(type?: string): ResourceChange[] {
    return this.#of(type, (r) => r.action === "update");
  }

  /** Resources the preview deletes. A replacement counts. */
  deletes(type?: string): ResourceChange[] {
    return this.#of(type, (r) => r.action === "delete" || r.action === "replace");
  }

  /** Resources the preview replaces. */
  replaces(type?: string): ResourceChange[] {
    return this.#of(type, (r) => r.action === "replace");
  }

  /** Resources the preview creates, updates, deletes or replaces. */
  changes(type?: string): ResourceChange[] {
    return this.#of(type, (r) => r.action !== "no-op" && r.action !== "read" && r.action !== "forget");
  }

  /** Resources of the stack after the update: created, updated, replaced, or left alone where the preview lists those (`--show-sames`). */
  resources(type?: string): ResourceChange[] {
    return this.#of(type, (r) => r.action !== "delete" && r.action !== "read" && r.action !== "forget");
  }

  /** Resources the program reads and does not manage (`.get()`). */
  reads(type?: string): ResourceChange[] {
    return this.#of(type, (r) => r.action === "read");
  }
}

/** Read `document` as a Pulumi preview. Throws {@link NotAPreviewError} when it is not one. */
export function pulumiPreview(document: unknown): PulumiPreview {
  return new PulumiPreview(document);
}

type Evaluate = (preview: PulumiPreview) => PlanPolicyResult | Promise<PlanPolicyResult>;

/**
 * A plan policy over a Pulumi preview.
 *
 * ```ts
 * export default policy((preview) =>
 *   preview.creates("aws:ec2/instance:Instance")
 *     .filter((r) => r.after.instanceType !== "t3.micro")
 *     .map((r) => deny(`${r.name} must be t3.micro`, r)),
 * );
 * ```
 */
export function policy(evaluate: Evaluate): PlanPolicy<PulumiPreview>;
export function policy(name: string, evaluate: Evaluate): PlanPolicy<PulumiPreview>;
export function policy(a: string | Evaluate, b?: Evaluate): PlanPolicy<PulumiPreview> {
  const [name, evaluate] = typeof a === "string" ? [a, b] : [undefined, a];
  return definePlanPolicy({ name, engine: "pulumi", adapt: pulumiPreview, evaluate: evaluate as Evaluate });
}
