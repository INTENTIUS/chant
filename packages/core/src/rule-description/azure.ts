/**
 * The azure rule descriptions (#5679). `@intentius/chant/rule-description/azure`.
 * Add a moved rule's description here; the terraform lexicon builds its
 * `azure` rule set from them.
 */
import type { RuleDescription } from "../rule-description";
import { aksNetworkPolicy } from "./azure/aks-network-policy";
import { aksRbac } from "./azure/aks-rbac";
import { containerRegistryAdmin } from "./azure/container-registry-admin";
import { keyVaultPurgeProtection } from "./azure/key-vault-purge-protection";
import { keyVaultSoftDelete } from "./azure/key-vault-soft-delete";
import { managedDiskEncryption } from "./azure/managed-disk-encryption";
import { nicNsg } from "./azure/nic-nsg";
import { policyAssignmentEnforced } from "./azure/policy-assignment-enforced";
import { storageAccountEncryption } from "./azure/storage-account-encryption";
import { storageAccountPublicBlobAccess } from "./azure/storage-account-public-blob-access";
import { subscriptionLeaveTenantBlocked } from "./azure/subscription-leave-tenant-blocked";
import { vmBootDiagnostics } from "./azure/vm-boot-diagnostics";
import { vmManagedDisk } from "./azure/vm-managed-disk";
import { webAppHttpsOnly } from "./azure/web-app-https-only";
import { webAppIdentity } from "./azure/web-app-identity";
import { webAppMinTls } from "./azure/web-app-min-tls";
import { policyAssignmentEnforce } from "./azure/policy-assignment-enforce";
import { sqlDatabaseTde } from "./azure/sql-database-tde";
import { vmUnmanagedOsDisk } from "./azure/vm-unmanaged-os-disk";
import { vmBootDiagnosticsTf } from "./azure/vm-boot-diagnostics-tf";
import { sqlServerAuditing } from "./azure/sql-server-auditing";
import { sqlDatabaseTdeResource } from "./azure/sql-database-tde-resource";
import { policyDefinitionAssigned } from "./azure/policy-definition-assigned";

export {
  aksNetworkPolicy,
  aksRbac,
  containerRegistryAdmin,
  keyVaultPurgeProtection,
  keyVaultSoftDelete,
  managedDiskEncryption,
  nicNsg,
  policyAssignmentEnforced,
  storageAccountEncryption,
  storageAccountPublicBlobAccess,
  subscriptionLeaveTenantBlocked,
  vmBootDiagnostics,
  vmManagedDisk,
  webAppHttpsOnly,
  webAppIdentity,
  webAppMinTls,
  policyAssignmentEnforce,
  sqlDatabaseTde,
  vmUnmanagedOsDisk,
  vmBootDiagnosticsTf,
  sqlServerAuditing,
  sqlDatabaseTdeResource,
  policyDefinitionAssigned,
};

export const azureRules: readonly RuleDescription[] = [
  storageAccountPublicBlobAccess,
  storageAccountEncryption,
  keyVaultSoftDelete,
  keyVaultPurgeProtection,
  webAppIdentity,
  webAppHttpsOnly,
  webAppMinTls,
  vmManagedDisk,
  vmBootDiagnostics,
  aksRbac,
  aksNetworkPolicy,
  containerRegistryAdmin,
  nicNsg,
  managedDiskEncryption,
  policyAssignmentEnforced,
  subscriptionLeaveTenantBlocked,
  policyAssignmentEnforce,
  sqlDatabaseTde,
  vmUnmanagedOsDisk,
  vmBootDiagnosticsTf,
  sqlServerAuditing,
  sqlDatabaseTdeResource,
  policyDefinitionAssigned,
];
