/**
 * The azure rule set over a plan (#5679): every Terraform rule in the `azure`
 * set as a plan policy, built from its rule description or written by hand
 * (`../hand-written/`).
 *
 * ```ts
 * // policy/azure.ts
 * export * from "@intentius/chant-lexicon-terraform/plan-rules/azure";
 * ```
 */
import {
  aksNetworkPolicy,
  aksRbac,
  containerRegistryAdmin,
  keyVaultPurgeProtection,
  storageAccountPublicBlobAccess,
  webAppHttpsOnly,
  webAppIdentity,
  webAppMinTls,
  policyAssignmentEnforce,
  sqlDatabaseTde,
  vmUnmanagedOsDisk,
  vmBootDiagnosticsTf,
} from "@intentius/chant/rule-description/azure";
import { terraformPlanRule } from "../described/plan";
export { TF312 } from "../hand-written/sql-server-auditing";
export { TF313 } from "../hand-written/nic-nsg";

export const TF300 = terraformPlanRule(keyVaultPurgeProtection, "TF300");
export const TF301 = terraformPlanRule(storageAccountPublicBlobAccess, "TF301");
export const TF302 = terraformPlanRule(webAppIdentity, "TF302");
export const TF303 = terraformPlanRule(webAppHttpsOnly, "TF303");
export const TF304 = terraformPlanRule(webAppMinTls, "TF304");
export const TF305 = terraformPlanRule(aksRbac, "TF305");
export const TF306 = terraformPlanRule(aksNetworkPolicy, "TF306");
export const TF307 = terraformPlanRule(containerRegistryAdmin, "TF307");
export const TF308 = terraformPlanRule(policyAssignmentEnforce, "TF308");
export const TF309 = terraformPlanRule(sqlDatabaseTde, "TF309");
export const TF310 = terraformPlanRule(vmUnmanagedOsDisk, "TF310");
export const TF311 = terraformPlanRule(vmBootDiagnosticsTf, "TF311");
