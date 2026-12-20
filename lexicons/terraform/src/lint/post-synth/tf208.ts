/**
 * TF208: ECR repository does not scan images on push. The Terraform port of WAW053, in the `aws` rule set (#5679).
 *
 * Built from the rule description `ecrScanOnPush` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW053 and the
 * plan rule `TF208` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { ecrScanOnPush } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf208: PostSynthCheck = {
  id: "TF208",
  description: "ECR repository does not scan images on push",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(ecrScanOnPush, "TF208"),
};
