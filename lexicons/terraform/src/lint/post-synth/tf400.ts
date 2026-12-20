/**
 * TF400: KMS crypto key has no rotation period. The Terraform port of WGC110, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `kmsCryptoKeyRotation` in
 * `@intentius/chant/rule-description/gcp`, which also builds WGC110 and the
 * plan rule `TF400` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. Off
 * until a person turns the `gcp` set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { kmsCryptoKeyRotation } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf400: PostSynthCheck = {
  id: "TF400",
  description: "KMS crypto key has no rotation period",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(kmsCryptoKeyRotation, "TF400"),
};
