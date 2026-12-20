/**
 * TF306: AKS cluster has no network policy. The Terraform port of AZR026, in the `azure` rule set (#5679).
 *
 * Built from the rule description `aksNetworkPolicy` in
 * `@intentius/chant/rule-description/azure`, which also builds AZR026 and the
 * plan rule `TF306` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. Off
 * until a person turns the `azure` set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { aksNetworkPolicy } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf306: PostSynthCheck = {
  id: "TF306",
  description: "AKS cluster has no network policy",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(aksNetworkPolicy, "TF306"),
};
