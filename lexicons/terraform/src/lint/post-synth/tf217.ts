/**
 * TF217: Cognito user pool does not require MFA. The Terraform port of WAW052, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `cognitoMfa` in
 * `../../described/aws.ts`, which also builds the plan rule `TF217` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cognitoMfa } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf217: PostSynthCheck = {
  id: "TF217",
  description: "Cognito user pool does not require MFA",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(cognitoMfa, "TF217"),
};
