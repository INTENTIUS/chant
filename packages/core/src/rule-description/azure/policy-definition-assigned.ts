/**
 * A custom policy definition no assignment in the template names: AZR032
 * (ARM).
 *
 * A `Microsoft.Authorization/policyDefinitions` whose `name` is a string
 * passes when some `Microsoft.Authorization/policyAssignments` has a
 * `properties.policyDefinitionId` that is the definition's id: a
 * `resourceId(...)`-family call or a literal id of type
 * `Microsoft.Authorization/policyDefinitions` and that name, compared without
 * case. A policy set definition of the same name does not count. A definition
 * named by an expression is named by an id call over the same expression. An
 * id the ARM reader does not resolve, such as `[parameters('definitionId')]`,
 * may name it, so the definition is not judged.
 *
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.authorization/policyassignments
 * (`policyDefinitionId`: "The ID of the policy definition or policy set definition being assigned.")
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
