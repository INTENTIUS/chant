/**
 * TF222: CloudTrail trail is not logging, or an organization trail covers one Region. The Terraform port of WAW058, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `cloudtrailLogging` in
 * `../../described/aws.ts`, which also builds the plan rule `TF222` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cloudtrailLogging } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf222: PostSynthCheck = {
  id: "TF222",
  description: "CloudTrail trail is not logging, or an organization trail covers one Region",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(cloudtrailLogging, "TF222"),
};
