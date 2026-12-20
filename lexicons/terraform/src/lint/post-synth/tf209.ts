/**
 * TF209: Transit Gateway route drops traffic. The Terraform port of WAW064, in the `aws` rule set (#5679).
 *
 * Built from the rule description `tgwBlackholeRoute` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW064 and the
 * plan rule `TF209` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { tgwBlackholeRoute } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf209: PostSynthCheck = {
  id: "TF209",
  description: "Transit Gateway route drops traffic",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(tgwBlackholeRoute, "TF209"),
};
