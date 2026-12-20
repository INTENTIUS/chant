/**
 * Where an `OrgPolicyPolicy` keeps its policy body, for WGC501 and WGC502.
 * Config Connector mirrors the API's own `spec` inside the CRD `spec`, so the
 * body is `spec.spec` when that is a mapping or a list, and `spec` itself
 * otherwise (a hand-written manifest). Not a description: shared conditions
 * and attribute paths, relative to the CRD `spec`.
 */
import type { Condition } from "../../rule-description";

/** Attribute paths for the conditions below. */
export const BODY_ATTRS = { inner: "spec", innerReset: "spec.reset", innerRules: "spec.rules", reset: "reset", rules: "rules" } as const;

/** The body is `spec.spec`. */
export const NESTED: Condition = { any: [{ attr: "inner", op: "is_object" }, { attr: "inner", op: "is_list" }] };

/** The body is `spec` itself. */
export const FLAT: Condition = { not: NESTED };

/** The body sets `reset: true`. */
export const RESETS: Condition = {
  any: [
    { all: [NESTED, { attr: "innerReset", op: "is_true" }] },
    { all: [FLAT, { attr: "reset", op: "is_true" }] },
  ],
};
