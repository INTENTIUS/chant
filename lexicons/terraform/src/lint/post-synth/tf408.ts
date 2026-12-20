/**
 * TF408: Cloud Storage bucket or Cloud SQL instance without a customer-managed key. The Terraform port of WGC101, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `customerManagedEncryption` in
 * `@intentius/chant/rule-description/gcp`, which also builds the plan rule
 * `TF408` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. WGC101
 * stays as it is in its own lexicon. Off until a person turns the `gcp`
 * set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { customerManagedEncryption } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf408: PostSynthCheck = {
  id: "TF408",
  description: "Cloud Storage bucket or Cloud SQL instance without a customer-managed key",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(customerManagedEncryption, "TF408"),
};
