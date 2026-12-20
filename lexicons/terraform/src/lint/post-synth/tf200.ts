/**
 * TF200: RDS instance is publicly accessible. The Terraform port of WAW038, in the `aws` rule set (#5679).
 *
 * Built from the rule description `rdsPubliclyAccessible` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW038 and the
 * plan rule `TF200` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { rdsPubliclyAccessible } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf200: PostSynthCheck = {
  id: "TF200",
  description: "RDS instance is publicly accessible",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(rdsPubliclyAccessible, "TF200"),
};
