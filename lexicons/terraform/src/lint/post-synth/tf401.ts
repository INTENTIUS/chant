/**
 * TF401: Cloud SQL authorized network is 0.0.0.0/0. The Terraform port of WGC105, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `sqlAuthorizedNetworkOpen` in
 * `@intentius/chant/rule-description/gcp`, which also builds WGC105 and the
 * plan rule `TF401` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. Off
 * until a person turns the `gcp` set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { sqlAuthorizedNetworkOpen } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf401: PostSynthCheck = {
  id: "TF401",
  description: "Cloud SQL authorized network is 0.0.0.0/0",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(sqlAuthorizedNetworkOpen, "TF401"),
};
