/**
 * TF300: Key Vault purge protection not enabled. The Terraform port of AZR017, in the `azure` rule set (#5679).
 *
 * Built from the rule description `keyVaultPurgeProtection` in
 * `@intentius/chant/rule-description/azure`, which also builds AZR017 and the
 * plan rule `TF300` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. Off
 * until a person turns the `azure` set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { keyVaultPurgeProtection } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf300: PostSynthCheck = {
  id: "TF300",
  description: "Key Vault purge protection not enabled",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(keyVaultPurgeProtection, "TF300"),
};
