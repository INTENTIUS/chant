/**
 * TF207: Cognito user pool does not have advanced security enabled. The Terraform port of WAW050, in the `aws` rule set (#5679).
 *
 * Built from the rule description `cognitoAdvancedSecurity` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW050 and the
 * plan rule `TF207` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cognitoAdvancedSecurity } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf207: PostSynthCheck = {
  id: "TF207",
  description: "Cognito user pool does not have advanced security enabled",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(cognitoAdvancedSecurity, "TF207"),
};
