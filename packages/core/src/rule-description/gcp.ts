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

export { kmsCryptoKeyRotation, sqlAuthorizedNetworkOpen, uniformBucketLevelAccess, bucketVersioning, sqlBackupEnabled, firewallOpenSource, gkeWorkloadIdentity, shieldedInstanceConfig };

export const gcpRules: readonly RuleDescription[] = [sqlAuthorizedNetworkOpen, kmsCryptoKeyRotation, uniformBucketLevelAccess, bucketVersioning, sqlBackupEnabled, firewallOpenSource, gkeWorkloadIdentity, shieldedInstanceConfig];
