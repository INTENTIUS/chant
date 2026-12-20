/**
 * An Organization Policy that resets its constraint, or has a rule with
 * enforcement off: WGC501 (Config Connector).
 *
 * The policy body is found as in `org-policy-body.ts`. A body with
 * `reset: true` is one finding; otherwise each rule of the body whose
 * `enforce` is `false` or `"FALSE"` is one finding (the parts, one for a
 * nested body and one for a flat one; at most one of them has rules to judge).
 * A rule that is not a mapping, such as a null entry, has no `enforce` and
 * passes.
 *
 * TF410, the Terraform port, flags only an unconditional `enforce = "FALSE"`
 * and is its own description, `org-policy-enforced.ts`.
 */
import { describeRule, type Condition, type RuleDescription } from "../../rule-description";
import { BODY_ATTRS, FLAT, NESTED, RESETS } from "./org-policy-body";

const ID = "WGC501";
const DESCRIPTION = "Org Policy guardrail not enforced — a disabled policy constrains nothing";

/** Each rule of the body at `rules` (`innerRules` or `rules`), judged when `gate` holds on the resource. */
const disabledRules = (which: "nested" | "flat", rules: "innerRules" | "rules", gate: Condition): RuleDescription => ({
  key: `gcp/org-policy-not-enforced/${which}`,
  cloud: "gcp",
  // `body` is the resource itself as a one-element list, so each rule reads the gate's attributes from it.
  each: ["body", "rules"],
  when: { all: [gate, { not: RESETS }] },
  require: { attr: "enforce", op: "not_within", value: [false, "FALSE"] },
  faces: {
    kcc: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [
        {
          type: "OrgPolicyPolicy",
          attrs: { body: { self: true, attrs: { ...BODY_ATTRS, rules: { list: BODY_ATTRS[rules], attrs: { enforce: "enforce" } } } } },
        },
      ],
      unknown: "pass",
      requireSpec: false,
      message: (m) => `OrgPolicyPolicy "${m.name}" has a rule with enforce disabled — the guardrail is declared but not enforced`,
    },
  },
});

export const orgPolicyNotEnforced = describeRule({
  key: "gcp/org-policy-not-enforced",
  cloud: "gcp",
  require: { not: RESETS },
  faces: {
    kcc: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [{ type: "OrgPolicyPolicy", attrs: { ...BODY_ATTRS } }],
      unknown: "pass",
      requireSpec: false,
      message: (m) => `OrgPolicyPolicy "${m.name}" resets the constraint to its default — the guardrail is switched off`,
    },
  },
  parts: [disabledRules("nested", "innerRules", NESTED), disabledRules("flat", "rules", FLAT)],
});
