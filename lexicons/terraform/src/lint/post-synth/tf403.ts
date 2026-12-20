/**
 * TF403: Cloud Storage bucket without object versioning. The Terraform port of WGC107, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `bucketVersioning` in
 * `@intentius/chant/rule-description/gcp`, which also builds WGC107 and the
 * plan rule `TF403` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. Off
 * until a person turns the `gcp` set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { bucketVersioning } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf403: PostSynthCheck = {
  id: "TF403",
  description: "Cloud Storage bucket without object versioning",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(bucketVersioning, "TF403"),
};
