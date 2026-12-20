/**
 * TF405: Compute firewall source range is 0.0.0.0/0. The Terraform port of WGC109, in the `gcp` rule set (#5679).
 *
 * Built from the rule description `firewallOpenSource` in
 * `@intentius/chant/rule-description/gcp`, which also builds WGC109 and the
 * plan rule `TF405` in `@intentius/chant-lexicon-terraform/plan-rules/gcp`. Off
 * until a person turns the `gcp` set on (`lint.presets.terraform: "gcp"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { firewallOpenSource } from "@intentius/chant/rule-description/gcp";
import { terraformSourceCheck } from "../../described/source";

export const tf405: PostSynthCheck = {
  id: "TF405",
  description: "Compute firewall source range is 0.0.0.0/0",
  auditOptIn: true,
  ruleSet: "gcp",
  check: terraformSourceCheck(firewallOpenSource, "TF405"),
};
