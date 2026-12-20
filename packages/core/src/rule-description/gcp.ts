/**
 * The gcp rule descriptions (#5679). `@intentius/chant/rule-description/gcp`.
 * Add a moved rule's description here; the terraform lexicon builds its
 * `gcp` rule set from them.
 */
import type { RuleDescription } from "../rule-description";
import { uniformBucketLevelAccess } from "./gcp/uniform-bucket-level-access";
import { bucketVersioning } from "./gcp/bucket-versioning";
import { sqlBackupEnabled } from "./gcp/sql-backup-enabled";
import { firewallOpenSource } from "./gcp/firewall-open-source";
import { gkeWorkloadIdentity } from "./gcp/gke-workload-identity";
import { shieldedInstanceConfig } from "./gcp/shielded-instance-config";
import { kmsCryptoKeyRotation } from "./gcp/kms-crypto-key-rotation";
import { sqlAuthorizedNetworkOpen } from "./gcp/sql-authorized-network-open";
import { customerManagedEncryption } from "./gcp/customer-managed-encryption";
import { nodePoolBroadScope } from "./gcp/node-pool-broad-scope";
import { orgPolicyEnforced } from "./gcp/org-policy-enforced";
import { orgPolicyHasRules } from "./gcp/org-policy-has-rules";
import { auditConfigExemptions } from "./gcp/audit-config-exemptions";
import { encryptionConfiguration } from "./gcp/encryption-configuration";
import { nodePoolCloudPlatformScope } from "./gcp/node-pool-cloud-platform-scope";
import { orgPolicyDefinesRules } from "./gcp/org-policy-defines-rules";
import { orgPolicyNotEnforced } from "./gcp/org-policy-not-enforced";
import { auditConfigCaptures } from "./gcp/audit-config-captures";
import { publicIamMemberText } from "./gcp/public-iam-member-text";
import { auditConfigPresent } from "./gcp/audit-config-present";
import { serviceUsagePresent } from "./gcp/service-usage-present";
import { servicePerimeterPresent } from "./gcp/service-perimeter-present";

export {
  kmsCryptoKeyRotation,
  sqlAuthorizedNetworkOpen,
  uniformBucketLevelAccess,
  bucketVersioning,
  sqlBackupEnabled,
  firewallOpenSource,
  gkeWorkloadIdentity,
  shieldedInstanceConfig,
  customerManagedEncryption,
  nodePoolBroadScope,
  orgPolicyEnforced,
  orgPolicyHasRules,
  auditConfigExemptions,
  encryptionConfiguration,
  nodePoolCloudPlatformScope,
  orgPolicyDefinesRules,
  orgPolicyNotEnforced,
  auditConfigCaptures,
  publicIamMemberText,
  auditConfigPresent,
  serviceUsagePresent,
  servicePerimeterPresent,
};

export const gcpRules: readonly RuleDescription[] = [
  sqlAuthorizedNetworkOpen,
  kmsCryptoKeyRotation,
  uniformBucketLevelAccess,
  bucketVersioning,
  sqlBackupEnabled,
  firewallOpenSource,
  gkeWorkloadIdentity,
  shieldedInstanceConfig,
  customerManagedEncryption,
  nodePoolBroadScope,
  orgPolicyEnforced,
  orgPolicyHasRules,
  auditConfigExemptions,
  encryptionConfiguration,
  nodePoolCloudPlatformScope,
  orgPolicyDefinesRules,
  orgPolicyNotEnforced,
  auditConfigCaptures,
  publicIamMemberText,
  auditConfigPresent,
  serviceUsagePresent,
  servicePerimeterPresent,
];
