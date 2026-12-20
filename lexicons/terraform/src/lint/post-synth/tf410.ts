/**
 * TF410: Organization Policy rule turns its constraint off. The Terraform port of WGC501, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `orgPolicyEnforced` in
 * `@intentius/chant/rule-description/gcp`, which also builds the plan rule
 * `TF410` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. WGC501
 * stays as it is in its own lexicon. Off until a person turns the `gcp`
 * set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { orgPolicyEnforced } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf410: PostSynthCheck = {
  id: "TF410",
  description: "Organization Policy rule turns its constraint off",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(orgPolicyEnforced, "TF410"),
};
