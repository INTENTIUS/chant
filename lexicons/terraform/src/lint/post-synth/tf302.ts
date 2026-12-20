/**
 * TF302: Web or function app has no managed identity. The Terraform port of AZR020, in the `azure` rule set (#5679).
 *
 * Built from the rule description `webAppIdentity` in
 * `@intentius/chant/rule-description/azure`, which also builds AZR020 and the
 * plan rule `TF302` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. Off
 * until a person turns the `azure` set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { webAppIdentity } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf302: PostSynthCheck = {
  id: "TF302",
  description: "Web or function app has no managed identity",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(webAppIdentity, "TF302"),
};
