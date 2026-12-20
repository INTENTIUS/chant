/**
 * TF202: Lambda function is not attached to a VPC. The Terraform port of WAW022, in the `aws` rule set (#5679).
 *
 * Built from the rule description `lambdaVpcConfig` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW022 and the
 * plan rule `TF202` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { lambdaVpcConfig } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf202: PostSynthCheck = {
  id: "TF202",
  description: "Lambda function is not attached to a VPC",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(lambdaVpcConfig, "TF202"),
};
