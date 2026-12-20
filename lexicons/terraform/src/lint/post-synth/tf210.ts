/**
 * TF210: S3 public access block leaves a setting off. The Terraform port of WAW018, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `s3PublicAccessBlock` in
 * `../../described/aws.ts`, which also builds the plan rule `TF210` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { s3PublicAccessBlock } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf210: PostSynthCheck = {
  id: "TF210",
  description: "S3 public access block leaves a setting off",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(s3PublicAccessBlock, "TF210"),
};
