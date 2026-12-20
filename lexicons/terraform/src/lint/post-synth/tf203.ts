/**
 * TF203: DynamoDB table has no point-in-time recovery. The Terraform port of WAW027, in the `aws` rule set (#5679).
 *
 * Built from the rule description `dynamodbPointInTimeRecovery` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW027 and the
 * plan rule `TF203` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { dynamodbPointInTimeRecovery } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf203: PostSynthCheck = {
  id: "TF203",
  description: "DynamoDB table has no point-in-time recovery",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(dynamodbPointInTimeRecovery, "TF203"),
};
