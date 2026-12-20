/**
 * An Organization Policy whose `spec` does nothing: TF411 (Terraform, gcp
 * set), a port of WGC502, which has its own description
 * (`org-policy-defines-rules.ts`).
 *
 * WGC502 flags a policy with no rules unless it resets. In Terraform a
 * policy with no rules is also meaningful when its `spec` sets
 * `inherit_from_parent = true` or `reset = true`, or when it carries only a
 * `dry_run_spec`. TF411 fires when none of those holds: no `spec` rules, no
 * inheritance, no reset and no dry run.
 *
 * https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/org_policy_policy
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const orgPolicyHasRules = describeRule({
  key: "gcp/org-policy-has-rules",
  cloud: "gcp",
  types: { inherit: "bool", reset: "bool" },
  require: {
    any: [
      { attr: "rules", op: "is_not_empty" },
      { attr: "inherit", op: "is_true" },
      { attr: "reset", op: "is_true" },
      { attr: "dryRun", op: "is_not_empty" },
    ],
  },
  faces: {
    terraform: {
      id: "TF411",
      description: "Organization Policy spec sets no rules",
      level: "warning",
      resources: [
        {
          type: "google_org_policy_policy",
          attrs: {
            rules: "spec.rules",
            inherit: "spec.inherit_from_parent",
            reset: "spec.reset",
            dryRun: "dry_run_spec",
          },
        },
      ],
      message: "sets no rules in `spec`, and neither inherits from its parent, resets, nor carries a `dry_run_spec`, so it binds its constraint to nothing. Add the rules the constraint needs.",
      notDetermined: "TF411 does not evaluate expressions, so it cannot tell whether the policy sets any rules.",
      plan: {
        message: "plans no rules in `spec`, and neither inherits from its parent, resets, nor carries a `dry_run_spec`, so it binds its constraint to nothing. Add the rules the constraint needs.",
        notDetermined: "so TF411 cannot tell whether the policy sets any rules. Make the value known at plan time.",
      },
      set: "gcp",
      ports: ["WGC502"],
      catalog: {
        tier: "report-only",
        category: "correctness",
        title: "Organization Policy spec sets no rules",
        remediation: "Add `rules` to the `google_org_policy_policy` `spec`, or set `inherit_from_parent` or `reset` if that is the intent.",
        authority: [GCP_SEC],
        relation: "overlaps",
      },
    },
  },
});
