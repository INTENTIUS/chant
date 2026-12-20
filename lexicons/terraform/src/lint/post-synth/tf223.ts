/**
 * TF223: RDS instance or cluster has no deletion protection. The Terraform port of WAW040, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `rdsDeletionProtection` in
 * `../../described/aws.ts`, which also builds the plan rule `TF223` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { rdsDeletionProtection } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf223: PostSynthCheck = {
  id: "TF223",
  description: "RDS instance or cluster has no deletion protection",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(rdsDeletionProtection, "TF223"),
};
