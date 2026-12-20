/**
 * AZR032: Policy Definition Assigned Nowhere
 *
 * Flags custom Microsoft.Authorization/policyDefinitions with no
 * policyAssignments referencing them in the same template. The
 * GovernanceBaseline composite always pairs definition and assignment; a
 * definition alone is the leftover of a dropped guardrail assignment.
 * The condition is the rule description `policyDefinitionAssigned`
 * (packages/core/src/rule-description/azure/policy-definition-assigned.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { policyDefinitionAssigned } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr032: PostSynthCheck = {
  id: "AZR032",
  description: "Custom policy definition assigned nowhere — a defined but unassigned guardrail enforces nothing",
  check: armCheck(policyDefinitionAssigned, "AZR032"),
};
