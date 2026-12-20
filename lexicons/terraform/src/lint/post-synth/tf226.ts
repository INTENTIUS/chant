/**
 * TF226: Lambda function uses a deprecated runtime. The Terraform port of WAW011, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `lambdaDeprecatedRuntime` in
 * `../../described/aws.ts`; the plan rule `TF226` is in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { lambdaDeprecatedRuntime } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf226: PostSynthCheck = {
  id: "TF226",
  description: "Lambda function uses a deprecated runtime",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(lambdaDeprecatedRuntime, "TF226"),
};
