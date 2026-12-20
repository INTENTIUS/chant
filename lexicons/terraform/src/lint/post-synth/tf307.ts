/**
 * TF307: Container registry has the admin user enabled. The Terraform port of AZR027, in the `azure` rule set (#5679).
 *
 * Built from the rule description `containerRegistryAdmin` in
 * `@intentius/chant/rule-description/azure`, which also builds AZR027 and the
 * plan rule `TF307` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. Off
 * until a person turns the `azure` set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { containerRegistryAdmin } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf307: PostSynthCheck = {
  id: "TF307",
  description: "Container registry has the admin user enabled",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(containerRegistryAdmin, "TF307"),
};
