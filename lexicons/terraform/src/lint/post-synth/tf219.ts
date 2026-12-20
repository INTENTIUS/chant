/**
 * TF219: Application Load Balancer does not write access logs. The Terraform port of WAW024, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `albAccessLogsTerraform` in
 * `../../described/aws.ts`, which also builds the plan rule `TF219` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { albAccessLogsTerraform } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf219: PostSynthCheck = {
  id: "TF219",
  description: "Application Load Balancer does not write access logs",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(albAccessLogsTerraform, "TF219"),
};
