/**
 * An Organization Policy that defines no rules and does not reset: WGC502
 * (Config Connector).
 *
 * `OrgPolicyPolicy` mirrors the API's own `spec` inside the CRD `spec`, so
 * the policy body is `spec.spec` when that is a mapping or a list, and `spec`
 * itself otherwise (a hand-written manifest). A body with `reset: true` is
 * WGC501's finding and is skipped; any other body fails unless its `rules` is
 * a list with at least one rule.
 *
 * TF411, the Terraform port, also accepts inheritance and a dry run and is its
 * own description, `org-policy-has-rules.ts`.
 */
import { describeRule, type Condition } from "../../rule-description";

const NESTED: Condition = { any: [{ attr: "inner", op: "is_object" }, { attr: "inner", op: "is_list" }] };
const FLAT: Condition = { not: NESTED };

export const orgPolicyDefinesRules = describeRule({
  key: "gcp/org-policy-defines-rules",
  cloud: "gcp",
  when: {
    not: {
      any: [
        { all: [NESTED, { attr: "innerReset", op: "is_true" }] },
        { all: [FLAT, { attr: "reset", op: "is_true" }] },
      ],
    },
  },
  require: {
    any: [
      { all: [NESTED, { attr: "innerRules", op: "is_list" }, { attr: "innerRules", op: "is_not_empty" }] },
      { all: [FLAT, { attr: "rules", op: "is_list" }, { attr: "rules", op: "is_not_empty" }] },
    ],
  },
  faces: {
    kcc: {
      id: "WGC502",
      description: "Org Policy guardrail defines no rules — it binds its constraint to nothing",
      level: "error",
      resources: [
        {
          type: "OrgPolicyPolicy",
          attrs: { inner: "spec", innerReset: "spec.reset", innerRules: "spec.rules", reset: "reset", rules: "rules" },
        },
      ],
      unknown: "pass",
      requireSpec: false,
      message: (m) => `OrgPolicyPolicy "${m.name}" defines no rules — the guardrail constrains nothing`,
    },
  },
});
