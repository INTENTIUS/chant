/**
 * AZR031: Policy Assignment Not Enforced 
 *
 * Flags Microsoft.Authorization/policyAssignments with enforcementMode
 * DoNotEnforce. The assignment stays visible in the tree while denying
 * nothing — the Azure shape of a disabled guardrail.
 * The condition is the rule description `policyAssignmentEnforced` (packages/core/src/rule-description/
 * azure/policy-assignment-enforced.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { policyAssignmentEnforced } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr031: PostSynthCheck = {
  id: "AZR031",
  description: "Policy assignment has enforcementMode DoNotEnforce — the guardrail is disabled",
  check: armCheck(policyAssignmentEnforced, "AZR031"),
};
