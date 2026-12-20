/**
 * The gcp rule set over a plan (#5679): every Terraform rule in the `gcp` set
 * as a plan policy, built from its rule description.
 *
 * ```ts
 * // policy/gcp.ts
 * export * from "@intentius/chant-lexicon-terraform/plan-rules/gcp";
 * ```
 */
import { kmsCryptoKeyRotation, sqlAuthorizedNetworkOpen } from "@intentius/chant/rule-description/gcp";
import { terraformPlanRule } from "../described/plan";

export const TF400 = terraformPlanRule(kmsCryptoKeyRotation, "TF400");
export const TF401 = terraformPlanRule(sqlAuthorizedNetworkOpen, "TF401");
