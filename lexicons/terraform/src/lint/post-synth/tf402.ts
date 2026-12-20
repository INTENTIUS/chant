/**
 * TF402: Cloud Storage bucket without uniform bucket-level access. The Terraform port of WGC104, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `uniformBucketLevelAccess` in
 * `@intentius/chant/rule-description/gcp`, which also builds WGC104 and the
 * plan rule `TF402` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. Off
 * until a person turns the `gcp` set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { uniformBucketLevelAccess } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf402: PostSynthCheck = {
  id: "TF402",
  description: "Cloud Storage bucket without uniform bucket-level access",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(uniformBucketLevelAccess, "TF402"),
};
