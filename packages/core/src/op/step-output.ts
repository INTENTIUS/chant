/**
 * The step-output reference itself: making one, recognising one and finding
 * them. Apart from the checks in `./step-output-ref.ts`, which read activity
 * contracts and so load zod, so an Op file evaluates without it. The design
 * is described there, and it re-exports everything here.
 */

import type { ActivityStep } from "./types";

const STEP_OUTPUT_REF_BRAND = Symbol.for("chant.op.stepOutputRef");

/**
 * A typed reference to a prior step's declared return value. Inert by
 * construction — it carries a producer step id and an optional dot-path
 * into that producer's return schema, resolved by `chant build`
 * (`validateStepOutputRefs`) and compiled by a hosting lexicon's serializer
 * into a local variable holding the awaited activity result.
 */
export interface StepOutputRef {
  readonly [STEP_OUTPUT_REF_BRAND]: true;
  readonly kind: "step-output-ref";
  /** `ActivityStep.id` of the producing step. */
  readonly step: string;
  /**
   * Dot-path into the producer's declared return value (e.g.
   * `"driftedStacks"`, `"result.healthy"`). Omitted references the whole
   * return value.
   */
  readonly path?: string;
}

/**
 * `V`, or a {@link StepOutputRef} in its place, at every position inside it.
 *
 * Recurses through arrays and plain objects — including an index signature,
 * which is the case that motivated it (#2414): `shell()`'s `env` is a
 * `Record<string, string>`, and a reference in one of its values resolves at
 * run time (`local-executor`'s `resolveStepOutputRefs` deep-walks `args`) and
 * passes OPS012 (`activity-contract.ts` skips a reference at the issue path),
 * so the compiler was the only one of the three layers rejecting it.
 *
 * Functions are left alone rather than mapped — nothing in an activity's args
 * is callable, and mapping one would silently strip its call signature.
 */
type StepRefAt<V> =
  | StepOutputRef
  | (V extends Function ? V
    : V extends readonly (infer E)[] ? (V extends unknown[] ? StepRefAt<E>[] : readonly StepRefAt<E>[])
    : V extends object ? { [K in keyof V]: StepRefAt<V[K]> }
    : V);

/**
 * `T` with every property — at any depth — additionally accepting a {@link
 * StepOutputRef} in its place (chant #1288 Stage 2, deepened in #2414) — the
 * authoring-time counterpart of `args` accepting a reference anywhere in the
 * structure (#1290): a typed step-builder wrapper whose opts type is
 * `WithStepRefs<SomeActivityArgs>` lets an author pass
 * `diff.out.driftedStacks` for any field without an `as` cast, while runtime
 * validation of the reference itself is still `validateStepOutputRefs`' job,
 * not this type's.
 */
export type WithStepRefs<T> = { [K in keyof T]: StepRefAt<T[K]> };

/** Structural guard for a value produced by {@link stepOutput} (or `activity()`'s `.out`). */
export function isStepOutputRef(value: unknown): value is StepOutputRef {
  return typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[STEP_OUTPUT_REF_BRAND] === true;
}

function makeStepOutputRef(step: string, path?: string): StepOutputRef {
  const ref = { [STEP_OUTPUT_REF_BRAND]: true, kind: "step-output-ref", step, ...(path ? { path } : {}) } as StepOutputRef;
  // References only, no expressions (see module doc): coercing a reference
  // to a primitive — `diff.out.count > 0`, `` `${diff.out.name}` ``,
  // `String(diff.out.x)` — is exactly the "Op becomes a program" failure
  // mode the issue calls out, so it throws immediately on load instead of
  // silently producing a wrong value (NaN comparisons, "[object Object]").
  const rejectExpression = (): never => {
    throw new Error(
      `step-output reference (step "${step}"${path ? `, path "${path}"` : ""}) was coerced to a primitive — ` +
        "references only, no expressions: use it as a plain arg value, never inside a comparison, arithmetic, or template literal.",
    );
  };
  Object.defineProperty(ref, Symbol.toPrimitive, { value: rejectExpression, enumerable: false });
  Object.defineProperty(ref, "toString", { value: rejectExpression, enumerable: false });
  Object.defineProperty(ref, "valueOf", { value: rejectExpression, enumerable: false });
  return ref;
}

/**
 * Reference a named step's output from a later step's `args`. Works with
 * any step that has an `id` — an `activity()` builder result (which also
 * gets the `.out` proxy sugar below) or a plain `{ kind: "activity", ...,
 * id: "..." }` object literal, the shape composites author directly.
 *
 * `stepOutput(diff, "driftedStacks")` and `diff.out.driftedStacks` produce
 * an identical reference; `stepOutput` is the explicit form for authors who
 * build steps as object literals, or whose return schema has a top-level
 * field literally named `step`, `path`, or `kind` (the `.out` proxy
 * reserves those three property names for its own introspection).
 */
export function stepOutput(step: string | Pick<ActivityStep, "id">, path?: string): StepOutputRef {
  const id = typeof step === "string" ? step : step.id;
  if (!id) {
    throw new Error(
      "stepOutput(): the step has no `id` — pass one via activity(fn, args, { id: \"...\" }) or set `id` on the step object literal first.",
    );
  }
  return makeStepOutputRef(id, path);
}

/**
 * `.out` proxy attached to `activity()`'s result: `diff.out.driftedStacks`
 * builds a {@link StepOutputRef} without the explicit `stepOutput()` call.
 *
 * A single property-access level, matching `outcomeAttribute.from`'s
 * existing convention — the property name IS the dot-path, so a nested
 * field is `diff.out["result.healthy"]`, not `diff.out.result.healthy`.
 * `kind`, `step`, and `path` are reserved (the ref's own introspection
 * fields); a return schema with a top-level field by one of those names
 * needs `stepOutput(diff, "step")` instead.
 */
export function makeOutProxy(stepId: string): Record<string, StepOutputRef> {
  const whole = makeStepOutputRef(stepId);
  return new Proxy(whole as unknown as Record<string, StepOutputRef>, {
    get(target, prop, receiver) {
      if (typeof prop === "symbol" || prop === "kind" || prop === "step" || prop === "path" || prop === "toString" || prop === "valueOf") {
        return Reflect.get(target, prop, receiver);
      }
      return makeStepOutputRef(stepId, prop);
    },
  });
}

/** Every {@link StepOutputRef} found anywhere inside `value` (recursing through plain objects and arrays). */
export function collectStepOutputRefs(value: unknown): StepOutputRef[] {
  if (isStepOutputRef(value)) return [value];
  if (Array.isArray(value)) return value.flatMap(collectStepOutputRefs);
  if (value && typeof value === "object") return Object.values(value).flatMap(collectStepOutputRefs);
  return [];
}
