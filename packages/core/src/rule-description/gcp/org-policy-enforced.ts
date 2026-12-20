/**
 * An Organization Policy whose unconditional rule turns its constraint off:
 * TF410 (Terraform, gcp set), a port of WGC501, which has its own
 * description (`org-policy-not-enforced.ts`).
 *
 * WGC501 flags `reset: true` and any rule with `enforce` false. In Terraform
 * the condition is narrower, so a safe policy does not fire:
 *
 * - For a boolean constraint, rules with a `condition` must set `enforce`
 *   opposite to the one unconditional rule, so `enforce = "FALSE"` under a
 *   condition is a scoped exception beside an enforced default. Only an
 *   unconditional `enforce = "FALSE"` switches the guardrail off.
 * - `reset = true` restores the constraint's default, which is enforced for
 *   some constraints, so it cannot be told apart from a safe policy and is
 *   not read.
 *
 * Only `spec` is read: `dry_run_spec` enforces nothing by design. Only
 * `google_org_policy_policy` (the v2 API, as Config Connector's
 * `OrgPolicyPolicy`) is read, not the v1 `google_*_organization_policy`
 * resources. `enforce` is a string; a bool literal converts to `"false"`.
 *
 * https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/org_policy_policy
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const orgPolicyEnforced = describeRule({
  key: "gcp/org-policy-enforced",
  cloud: "gcp",
  types: { enforce: "string" },
  each: "rules",
  require: { not: { all: [{ attr: "enforce", op: "equals_ignore_case", value: "FALSE" }, { attr: "condition", op: "is_empty" }] } },
  faces: {
    terraform: {
      id: "TF410",
      description: "Organization Policy rule turns its constraint off",
      level: "error",
      resources: [{ type: "google_org_policy_policy", attrs: { rules: { list: "spec.rules", attrs: { enforce: "enforce", condition: "condition" } } } }],
      message: 'sets `enforce = "FALSE"` on rule {index} of `spec`, with no `condition`, so the constraint is not enforced here. Remove the rule, or scope it with a `condition`.',
      notDetermined: "TF410 does not evaluate expressions, so it cannot tell whether the policy enforces its constraint.",
      plan: {
        message: 'plans `enforce = "FALSE"` on rule {index} of `spec`, with no `condition`, so the constraint is not enforced here. Remove the rule, or scope it with a `condition`.',
        notDetermined: "so TF410 cannot tell whether the policy enforces its constraint. Make the value known at plan time.",
      },
      set: "gcp",
      ports: ["WGC501"],
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Organization Policy rule turns its constraint off",
        remediation: 'Remove the unconditional `enforce = "FALSE"` rule from the `google_org_policy_policy` `spec`, or give it a `condition` that scopes the exception.',
        authority: [GCP_SEC],
        relation: "overlaps",
      },
    },
  },
});
