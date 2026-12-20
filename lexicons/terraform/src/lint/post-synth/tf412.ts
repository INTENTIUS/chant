/**
 * TF412: Cloud Audit Logs config exempts members or logs nothing. The Terraform port of WGC503, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `auditConfigExemptions` in
 * `@intentius/chant/rule-description/gcp`, which also builds the plan rule
 * `TF412` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. WGC503
 * stays as it is in its own lexicon. Off until a person turns the `gcp`
 * set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { auditConfigExemptions } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf412: PostSynthCheck = {
  id: "TF412",
  description: "Cloud Audit Logs config exempts members or logs nothing",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(auditConfigExemptions, "TF412"),
};
