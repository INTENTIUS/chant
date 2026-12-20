/**
 * TF301: Storage account allows public blob access. The Terraform port of AZR014, in the `azure` rule set (#5679).
 *
 * Built from the rule description `storageAccountPublicBlobAccess` in
 * `@intentius/chant/rule-description/azure`, which also builds AZR014 and the
 * plan rule `TF301` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. Off
 * until a person turns the `azure` set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { storageAccountPublicBlobAccess } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf301: PostSynthCheck = {
  id: "TF301",
  description: "Storage account allows public blob access",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(storageAccountPublicBlobAccess, "TF301"),
};
