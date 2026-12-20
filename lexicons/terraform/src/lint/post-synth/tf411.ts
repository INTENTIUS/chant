/**
 * TF411: Organization Policy spec sets no rules. The Terraform port of WGC502, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `orgPolicyHasRules` in
 * `@intentius/chant/rule-description/gcp`, which also builds the plan rule
 * `TF411` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. WGC502
 * stays as it is in its own lexicon. Off until a person turns the `gcp`
 * set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { orgPolicyHasRules } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf411: PostSynthCheck = {
  id: "TF411",
  description: "Organization Policy spec sets no rules",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(orgPolicyHasRules, "TF411"),
};
