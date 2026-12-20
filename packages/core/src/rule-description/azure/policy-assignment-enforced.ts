/**
 * A policy assignment that enforces nothing: AZR031 (ARM). Only the literal
 * `DoNotEnforce` fails. It has no Terraform face: azurerm states it as the
 * boolean `enforce` on four scope-specific resources, and the description
 * has no way to map a string value to a boolean.
 */
import { describeRule } from "../../rule-description";

export const policyAssignmentEnforced = describeRule({
  key: "azure/policy-assignment-enforced",
  cloud: "azure",
  require: { attr: "enforcementMode", op: "not_equals", value: "DoNotEnforce" },
  faces: {
    arm: {
      id: "AZR031",
      description: "Policy assignment has enforcementMode DoNotEnforce — the guardrail is disabled",
      level: "error",
      resources: [
        { type: "Microsoft.Authorization/policyAssignments", attrs: { enforcementMode: "properties.enforcementMode" }, expressionContainersAsAbsent: true },
      ],
      unknown: "pass",
      message: 'Policy assignment "{name}" has enforcementMode DoNotEnforce — the guardrail is assigned but enforces nothing',
    },
  },
});
