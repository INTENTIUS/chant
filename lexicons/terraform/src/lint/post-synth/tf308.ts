/**
 * TF308: Policy assignment does not enforce its policy. The Terraform port of AZR031, in the `azure` rule set (#5679).
 *
 * Built from the rule description `policyAssignmentEnforce` in
 * `@intentius/chant/rule-description/azure`, which also builds the plan rule
 * `TF308` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. AZR031
 * stays as it is in its own lexicon. Off until a person turns the `azure`
 * set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { policyAssignmentEnforce } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf308: PostSynthCheck = {
  id: "TF308",
  description: "Policy assignment does not enforce its policy",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(policyAssignmentEnforce, "TF308"),
};
