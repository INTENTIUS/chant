/**
 * A Cloud Storage bucket or Cloud SQL instance without a customer-managed
 * key: WGC101 (Config Connector) and TF408 (Terraform, gcp set), one condition:
 * the resource names a Cloud KMS key. On Config Connector that is a
 * `StorageBucket`'s `spec.encryption.kmsKeyRef` and a `SQLInstance`'s
 * `spec.encryptionKMSCryptoKeyRef`. WGC101 used to ask a SQL instance for
 * `settings.ipConfiguration` and `settings.backupConfiguration` and never read
 * its encryption (#5682).
 *
 * Google Cloud encrypts both at rest with Google-managed keys by default, so
 * this is a warning outside the merge-worthy tier: a customer-managed key is
 * a control over the key, not the difference between encrypted and not.
 * `encryption_key_name` is optional and computed, so a plan shows it unknown
 * when the configuration leaves it unset; the plan face reads that as unset.
 *
 * https://cloud.google.com/config-connector/docs/reference/resource-docs/storage/storagebucket
 * https://cloud.google.com/config-connector/docs/reference/resource-docs/sql/sqlinstance
 * https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/storage_bucket#default_kms_key_name
 * https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/sql_database_instance#encryption_key_name
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const customerManagedEncryption = describeRule({
  key: "gcp/customer-managed-encryption",
  cloud: "gcp",
  types: { kmsKey: "string" },
  require: { attr: "kmsKey", op: "is_not_empty" },
  faces: {
    kcc: {
      id: "WGC101",
      description: "StorageBucket or SQLInstance without encryption configuration",
      level: "warning",
      resources: [
        { type: "StorageBucket", attrs: { kmsKey: "encryption.kmsKeyRef" } },
        { type: "SQLInstance", attrs: { kmsKey: "encryptionKMSCryptoKeyRef" } },
      ],
      unknown: "pass",
      message: (m) =>
        m.type === "StorageBucket"
          ? `StorageBucket "${m.name}" has no encryption configuration — consider adding spec.encryption.kmsKeyRef`
          : `SQLInstance "${m.name}" names no customer-managed key — consider adding spec.encryptionKMSCryptoKeyRef`,
    },
    terraform: {
      id: "TF408",
      description: "Cloud Storage bucket or Cloud SQL instance without a customer-managed key",
      level: "warning",
      resources: [
        { type: "google_storage_bucket", attrs: { kmsKey: "encryption.default_kms_key_name" } },
        { type: "google_sql_database_instance", attrs: { kmsKey: "encryption_key_name" }, computed: ["kmsKey"] },
      ],
      message: "names no Cloud KMS key (`encryption.default_kms_key_name` on a bucket, `encryption_key_name` on a SQL instance), so its data is encrypted with a Google-managed key. Set a customer-managed key where you need control over it.",
      notDetermined: "TF408 does not evaluate expressions, so it cannot tell whether a customer-managed key is set.",
      plan: {
        message: "plans no Cloud KMS key (`encryption.default_kms_key_name` on a bucket, `encryption_key_name` on a SQL instance), so its data is encrypted with a Google-managed key. Set a customer-managed key where you need control over it.",
        notDetermined: "so TF408 cannot tell whether a customer-managed key is set. Make the value known at plan time.",
      },
      set: "gcp",
      catalog: {
        tier: "report-only",
        category: "security",
        title: "Cloud Storage bucket or Cloud SQL instance without a customer-managed key",
        remediation: "Set `encryption { default_kms_key_name = ... }` on the `google_storage_bucket`, or `encryption_key_name` on the `google_sql_database_instance`, to a Cloud KMS key.",
        authority: [GCP_SEC],
        relation: "equivalent",
      },
    },
  },
});
