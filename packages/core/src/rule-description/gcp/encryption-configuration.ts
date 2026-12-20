/**
 * A Cloud Storage bucket with no encryption block, or a Cloud SQL instance
 * missing its IP or backup configuration: WGC101 (Config Connector).
 *
 * WGC101 asks for configuration blocks rather than for a key: a bucket's
 * `encryption`, and a SQL instance's `settings.ipConfiguration` and
 * `settings.backupConfiguration` (it never reads SQL encryption, #5682). The
 * description states that as two blocks that must both be set; a bucket has
 * one, so both of its attributes read `encryption`.
 *
 * TF408, the Terraform port, states the condition WGC101 names (a
 * customer-managed key) and is its own description,
 * `customer-managed-encryption.ts`.
 */
import { describeRule } from "../../rule-description";

export const encryptionConfiguration = describeRule({
  key: "gcp/encryption-configuration",
  cloud: "gcp",
  require: { all: [{ attr: "first", op: "truthy" }, { attr: "second", op: "truthy" }] },
  faces: {
    kcc: {
      id: "WGC101",
      description: "StorageBucket or SQLInstance without encryption configuration",
      level: "warning",
      resources: [
        { type: "StorageBucket", attrs: { first: "encryption", second: "encryption" } },
        { type: "SQLInstance", attrs: { first: "settings.ipConfiguration", second: "settings.backupConfiguration" } },
      ],
      unknown: "pass",
      message: (m) =>
        m.type === "StorageBucket"
          ? `StorageBucket "${m.name}" has no encryption configuration — consider adding spec.encryption.kmsKeyRef`
          : `SQLInstance "${m.name}" may be missing encryption or backup configuration`,
    },
  },
});
