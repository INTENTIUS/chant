/**
 * The azure rule set over a plan (#5679): every Terraform rule in the `azure`
 * set as a plan policy, built from its rule description.
 *
 * ```ts
 * // policy/azure.ts
 * export * from "@intentius/chant-lexicon-terraform/plan-rules/azure";
 * ```
 */
import { keyVaultPurgeProtection } from "@intentius/chant/rule-description/azure";
import { terraformPlanRule } from "../described/plan";

export const TF300 = terraformPlanRule(keyVaultPurgeProtection, "TF300");
