/**
 * TF205: RDS proxy does not require TLS. The Terraform port of WAW041, in the `aws` rule set (#5679).
 *
 * Built from the rule description `rdsProxyRequireTls` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW041 and the
 * plan rule `TF205` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { rdsProxyRequireTls } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf205: PostSynthCheck = {
  id: "TF205",
  description: "RDS proxy does not require TLS",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(rdsProxyRequireTls, "TF205"),
};
