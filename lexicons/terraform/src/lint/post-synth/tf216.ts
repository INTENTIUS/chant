/**
 * TF216: CloudFront distribution has no WAF web ACL. The Terraform port of WAW023, in the `aws` rule set (#5679).
 *
 * Built from the Terraform-only rule description `cloudfrontWebAcl` in
 * `../../described/aws.ts`, which also builds the plan rule `TF216` in
 * `@intentius/chant-lexicon-terraform/plan-rules/aws`. Its catalog entry and
 * lineage are in `../set-rules-aws.ts`. Off until a person turns the `aws`
 * set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { cloudfrontWebAcl } from "../../described/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf216: PostSynthCheck = {
  id: "TF216",
  description: "CloudFront distribution has no WAF web ACL",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(cloudfrontWebAcl, "TF216"),
};
