/**
 * A custom policy definition no assignment in the template names: AZR032
 * (ARM).
 *
 * A `Microsoft.Authorization/policyDefinitions` whose `name` is a string
 * passes when some `Microsoft.Authorization/policyAssignments` has a
 * `properties.policyDefinitionId` text that names it. The name is compared as
 * written, an expression included. Matching by text can miss or overmatch
 * (#5681).
 */
import { describeRule } from "../../rule-description";

export const policyDefinitionAssigned = describeRule({
  key: "azure/policy-definition-assigned",
  cloud: "azure",
  when: { attr: "name", op: "is_type", value: "string" },
  require: { some: "assignments" },
  faces: {
    arm: {
      id: "AZR032",
      description: "Custom policy definition assigned nowhere — a defined but unassigned guardrail enforces nothing",
      level: "error",
      resources: [
        {
          type: "Microsoft.Authorization/policyDefinitions",
          attrs: {
            name: "name",
            assignments: {
              related: ["Microsoft.Authorization/policyAssignments"],
              by: { refersFrom: "definition" },
              attrs: { definition: "properties.policyDefinitionId" },
            },
          },
          asWritten: ["name"],
        },
      ],
      unknown: "pass",
      message: 'Policy definition "{name}" is assigned nowhere in this template — pair it with a policy assignment or the guardrail enforces nothing',
    },
  },
});
