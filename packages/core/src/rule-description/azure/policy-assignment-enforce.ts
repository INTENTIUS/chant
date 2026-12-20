/**
 * A policy assignment that enforces nothing: TF308 (Terraform, azure set), a
 * port of AZR031. AZR031 reads the ARM string `enforcementMode`
 * (`DoNotEnforce`); azurerm states it as the bool `enforce` (default `true`)
 * on four scope-specific resources, so TF308 is its own description.
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/management_group_policy_assignment#enforce
 * (and `subscription_policy_assignment`, `resource_group_policy_assignment`, `resource_policy_assignment`).
 */
import { describeRule } from "../../rule-description";
import { AZ_SEC } from "../authorities";

const TYPES = [
  "azurerm_management_group_policy_assignment",
  "azurerm_subscription_policy_assignment",
  "azurerm_resource_group_policy_assignment",
  "azurerm_resource_policy_assignment",
];

export const policyAssignmentEnforce = describeRule({
  key: "azure/policy-assignment-enforce",
  cloud: "azure",
  types: { enforce: "bool" },
  require: { not: { attr: "enforce", op: "is_false" } },
  faces: {
    terraform: {
      id: "TF308",
      description: "Policy assignment does not enforce its policy",
      level: "error",
      resources: TYPES.map((type) => ({ type, attrs: { enforce: "enforce" }, defaults: { enforce: true }, computed: ["enforce"] })),
      message: "sets `enforce = false`, so the policy is assigned but enforces nothing. Remove it, or use a policy exemption for the resources that need one.",
      notDetermined: "TF308 does not evaluate expressions, so it cannot tell whether the assignment enforces its policy.",
      plan: {
        message: "plans `enforce = false`, so the policy is assigned but enforces nothing. Remove it, or use a policy exemption for the resources that need one.",
        notDetermined: "so TF308 cannot tell whether the assignment enforces its policy. Make the value known at plan time.",
      },
      set: "azure",
      ports: ["AZR031"],
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Policy assignment does not enforce its policy",
        remediation: "Remove `enforce = false` from the `azurerm_*_policy_assignment` (the default is `true`).",
        authority: [AZ_SEC],
        relation: "equivalent",
      },
    },
  },
});
