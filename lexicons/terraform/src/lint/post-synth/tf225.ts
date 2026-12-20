/**
 * TF225: RDS instance has automated backups turned off. The Terraform port of WAW039, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `dbInstanceBackupRetention` in
 * `../../described/aws.ts`; the hand-written plan rule `TF225` is in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { dbInstanceBackupRetention } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf225: PostSynthCheck = {
  id: "TF225",
  description: "RDS instance has automated backups turned off",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(dbInstanceBackupRetention, "TF225"),
};
