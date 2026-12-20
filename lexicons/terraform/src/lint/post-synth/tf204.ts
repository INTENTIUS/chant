/**
 * TF204: RDS cluster has automated backups turned off. The Terraform port of WAW039, in the `aws` rule set (#5679).
 *
 * Built from the rule description `rdsBackupRetention` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW039 and the
 * plan rule `TF204` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { rdsBackupRetention } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf204: PostSynthCheck = {
  id: "TF204",
  description: "RDS cluster has automated backups turned off",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(rdsBackupRetention, "TF204"),
};
