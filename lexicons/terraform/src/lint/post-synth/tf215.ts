/**
 * TF215: ECS task definition mounts EFS without transit encryption. The Terraform port of WAW032, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `efsTransitEncryption` in
 * `../../described/aws.ts`, which also builds the plan rule `TF215` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { efsTransitEncryption } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf215: PostSynthCheck = {
  id: "TF215",
  description: "ECS task definition mounts EFS without transit encryption",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(efsTransitEncryption, "TF215"),
};
