/**
 * A Cloud Storage bucket without uniform bucket-level access: WGC104 (Config
 * Connector) and TF402 (Terraform, gcp set). Anything but a literal `true`
 * fails; an unset attribute is `false` in the provider (documented default).
 *
 * Provider docs: https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/storage_bucket
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const uniformBucketLevelAccess = describeRule({
  key: "gcp/uniform-bucket-level-access",
  cloud: "gcp",
  types: { uniform: "bool" },
  require: { attr: "uniform", op: "equals", value: true },
  faces: {
    kcc: {
      id: "WGC104",
      description: "StorageBucket without uniformBucketLevelAccess enabled",
      level: "warning",
      resources: [{ type: "StorageBucket", attrs: { uniform: "uniformBucketLevelAccess" } }],
      unknown: "pass",
      message: 'StorageBucket "{name}" does not have uniformBucketLevelAccess enabled — recommended for consistent access control',
    },
    terraform: {
      id: "TF402",
      description: "Cloud Storage bucket without uniform bucket-level access",
      level: "warning",
      resources: [{ type: "google_storage_bucket", attrs: { uniform: "uniform_bucket_level_access" } }],
      message: "does not set `uniform_bucket_level_access = true`, so object ACLs can grant access outside IAM. Set it to `true`.",
      notDetermined: "TF402 does not evaluate expressions, so it cannot tell whether the bucket uses uniform bucket-level access.",
      plan: {
        message: "plans a bucket without `uniform_bucket_level_access = true`, so object ACLs can grant access outside IAM. Set it to `true`.",
        notDetermined: "so TF402 cannot tell whether the bucket uses uniform bucket-level access. Make the value known at plan time.",
      },
      set: "gcp",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Cloud Storage bucket without uniform bucket-level access",
        remediation: "Set `uniform_bucket_level_access = true` on the `google_storage_bucket`.",
        authority: [GCP_SEC],
        relation: "equivalent",
      },
    },
  },
});
