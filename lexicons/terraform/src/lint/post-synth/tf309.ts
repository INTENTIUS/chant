/**
 * TF309: Azure SQL database with Transparent Data Encryption off. The Terraform port of AZR019, in the `azure` rule set (#5679).
 *
 * Built from the rule description `sqlDatabaseTde` in
 * `@intentius/chant/rule-description/azure`, which also builds the plan rule
 * `TF309` in `@intentius/chant-lexicon-terraform/plan-rules/azure`. AZR019
 * stays as it is in its own lexicon. Off until a person turns the `azure`
 * set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { sqlDatabaseTde } from "@intentius/chant/rule-description/azure";
import { terraformSourceCheck } from "../../described/source";

export const tf309: PostSynthCheck = {
  id: "TF309",
  description: "Azure SQL database with Transparent Data Encryption off",
  auditOptIn: true,
  ruleSet: "azure",
  check: terraformSourceCheck(sqlDatabaseTde, "TF309"),
};
