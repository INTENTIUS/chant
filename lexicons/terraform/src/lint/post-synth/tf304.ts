/**
 * TF304: Web or function app allows TLS older than 1.2. The Terraform port of AZR022, in the `azure` rule set (#5679).
 *
 * Built from the rule description `webAppMinTls` in
 * `@intentius/chant/rule-description/azure`, which also builds AZR022 and the
 * plan rule `TF304` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. Off
 * until a person turns the `azure` set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { webAppMinTls } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf304: PostSynthCheck = {
  id: "TF304",
  description: "Web or function app allows TLS older than 1.2",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(webAppMinTls, "TF304"),
};
