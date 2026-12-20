/**
 * The gcp rule set over a plan (#5679): every Terraform rule in the `gcp` set
 * as a plan policy, built from its rule description or written by hand
 * (`../hand-written/`).
 *
 * ```ts
 * // policy/gcp.ts
 * export * from "@intentius/chant-lexicon-terraform/plan-rules/gcp";
 * ```
 */
import { kmsCryptoKeyRotation, sqlAuthorizedNetworkOpen, uniformBucketLevelAccess, bucketVersioning, sqlBackupEnabled, firewallOpenSource, gkeWorkloadIdentity, customerManagedEncryption, nodePoolBroadScope, orgPolicyEnforced, orgPolicyHasRules, auditConfigExemptions } from "@intentius/chant/rule-description/gcp";
import { terraformPlanRule } from "../described/plan";
export { TF407 } from "../hand-written/public-iam";

export const TF400 = terraformPlanRule(kmsCryptoKeyRotation, "TF400");
export const TF401 = terraformPlanRule(sqlAuthorizedNetworkOpen, "TF401");
export const TF402 = terraformPlanRule(uniformBucketLevelAccess, "TF402");
export const TF403 = terraformPlanRule(bucketVersioning, "TF403");
export const TF404 = terraformPlanRule(sqlBackupEnabled, "TF404");
export const TF405 = terraformPlanRule(firewallOpenSource, "TF405");
export const TF406 = terraformPlanRule(gkeWorkloadIdentity, "TF406");
export const TF408 = terraformPlanRule(customerManagedEncryption, "TF408");
export const TF409 = terraformPlanRule(nodePoolBroadScope, "TF409");
export const TF410 = terraformPlanRule(orgPolicyEnforced, "TF410");
export const TF411 = terraformPlanRule(orgPolicyHasRules, "TF411");
export const TF412 = terraformPlanRule(auditConfigExemptions, "TF412");
