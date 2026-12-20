/**
 * TF214: Cognito user pool client allows the implicit OAuth grant. The Terraform port of WAW051, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `cognitoImplicitFlow` in
 * `../../described/aws.ts`, which also builds the plan rule `TF214` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cognitoImplicitFlow } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf214: PostSynthCheck = {
  id: "TF214",
  description: "Cognito user pool client allows the implicit OAuth grant",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(cognitoImplicitFlow, "TF214"),
};
