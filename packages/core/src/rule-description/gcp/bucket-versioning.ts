/**
 * A Cloud Storage bucket without object versioning: WGC107 (Config Connector,
 * `info`) and TF403 (Terraform, gcp set, `warning`: a Terraform face is error
 * or warning). Anything but a literal `true` fails; no `versioning` block is
 * no versioning.
 *
 * Provider docs: https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/storage_bucket#versioning
 */
import { describeRule } from "../../rule-description";

export const bucketVersioning = describeRule({
  key: "gcp/bucket-versioning",
  cloud: "gcp",
  types: { versioning: "bool" },
  require: { attr: "versioning", op: "equals", value: true },
  faces: {
    kcc: {
      id: "WGC107",
      description: "StorageBucket without versioning enabled",
      level: "info",
      resources: [{ type: "StorageBucket", attrs: { versioning: "versioning.enabled" } }],
      unknown: "pass",
      message: 'StorageBucket "{name}" does not have versioning enabled — consider enabling for data protection',
    },
    terraform: {
      id: "TF403",
      description: "Cloud Storage bucket without object versioning",
      level: "warning",
      resources: [{ type: "google_storage_bucket", attrs: { versioning: "versioning.enabled" } }],
      message: "has no `versioning { enabled = true }`, so an overwritten or deleted object cannot be recovered. Enable versioning.",
      notDetermined: "TF403 does not evaluate expressions, so it cannot tell whether the bucket keeps object versions.",
      plan: {
        message: "plans a bucket without `versioning { enabled = true }`, so an overwritten or deleted object cannot be recovered. Enable versioning.",
        notDetermined: "so TF403 cannot tell whether the bucket keeps object versions. Make the value known at plan time.",
      },
      set: "gcp",
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "Cloud Storage bucket without object versioning",
        remediation: "Add `versioning { enabled = true }` to the `google_storage_bucket`.",
        relation: "equivalent",
      },
    },
  },
});
