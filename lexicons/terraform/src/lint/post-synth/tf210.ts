/**
 * TF210: S3 public access block leaves a setting off. The Terraform port of WAW018, in the `aws` rule set (#5679).
 *
 * Built from the rule description `s3PublicAccessBlock` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW018 and the
 * plan rule `TF210` in `@intentius/chant-lexicon-terraform/plan-rules/aws`.
 * Off until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { s3PublicAccessBlock } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf210: PostSynthCheck = {
  id: "TF210",
  description: "S3 public access block leaves a setting off",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(s3PublicAccessBlock, "TF210"),
};
