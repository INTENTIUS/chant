/**
 * TF206: HTTPS or TLS listener does not use a TLS 1.2+ SSL policy. The Terraform port of WAW045, in the `aws` rule set (#5679).
 *
 * Built from the rule description `listenerTlsPolicy` in
 * `@intentius/chant/rule-description/aws`, which also builds WAW045 and the
 * plan rule `TF206` in `@intentius/chant-lexicon-terraform/plan-rules/aws`. Off
 * until a person turns the `aws` set on (`lint.presets.terraform: "aws"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { listenerTlsPolicy } from "@intentius/chant/rule-description/aws";
import { terraformSourceCheck } from "../../described/source";

export const tf206: PostSynthCheck = {
  id: "TF206",
  description: "HTTPS or TLS listener does not use a TLS 1.2+ SSL policy",
  auditOptIn: true,
  ruleSet: "aws",
  check: terraformSourceCheck(listenerTlsPolicy, "TF206"),
};
