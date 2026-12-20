/**
 * TF221: CloudWatch log group keeps its events forever. The Terraform port of WAW055, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `logGroupRetentionTerraform` in
 * `../../described/aws.ts`, which also builds the plan rule `TF221` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { logGroupRetentionTerraform } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf221: PostSynthCheck = {
  id: "TF221",
  description: "CloudWatch log group keeps its events forever",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(logGroupRetentionTerraform, "TF221"),
};
