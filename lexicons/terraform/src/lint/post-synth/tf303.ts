/**
 * TF303: Web or function app does not require HTTPS. The Terraform port of AZR021, in the `azure` rule set (#5679).
 *
 * Built from the rule description `webAppHttpsOnly` in
 * `@intentius/chant/rule-description/azure`, which also builds AZR021 and the
 * plan rule `TF303` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. Off
 * until a person turns the `azure` set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { webAppHttpsOnly } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf303: PostSynthCheck = {
  id: "TF303",
  description: "Web or function app does not require HTTPS",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(webAppHttpsOnly, "TF303"),
};
