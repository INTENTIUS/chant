/**
 * A Cloud Storage bucket or Cloud SQL instance without a customer-managed
 * key: TF408 (Terraform, gcp set), a port of WGC101. WGC101 has its own
 * description (`encryption-configuration.ts`): it flags a bucket with no
 * `encryption` block and a SQL instance missing `ipConfiguration` or
 * `backupConfiguration`, and never reads SQL encryption. TF408 states the condition it names: the
 * resource names a Cloud KMS key.
 *
 * Google Cloud encrypts both at rest with Google-managed keys by default, so
 * this is a warning outside the merge-worthy tier: a customer-managed key is
 * a control over the key, not the difference between encrypted and not.
 * `encryption_key_name` is optional and computed, so a plan shows it unknown
 * when the configuration leaves it unset; the plan face reads that as unset.
 *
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
      ports: ["WGC101"],
      catalog: {
        tier: "report-only",
        category: "security",
        title: "Cloud Storage bucket or Cloud SQL instance without a customer-managed key",
        remediation: "Set `encryption { default_kms_key_name = ... }` on the `google_storage_bucket`, or `encryption_key_name` on the `google_sql_database_instance`, to a Cloud KMS key.",
        authority: [GCP_SEC],
        relation: "overlaps",
      },
    },
  },
});
