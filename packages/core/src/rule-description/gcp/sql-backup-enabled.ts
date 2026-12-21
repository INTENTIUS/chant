/**
 * A Cloud SQL instance without automated backups: WGC108 (Config Connector)
 * and TF404 (Terraform, gcp set). Anything but a literal `true` fails; no
 * `backup_configuration` block is no backups.
 *
 * Both faces skip read replicas, which take no backups of their own: Terraform
 * `master_instance_name` set, Config Connector `spec.masterInstanceRef` set
 * (the reference to the primary). The gate is the description's `when`, shared
 * by both. `master_instance_name` is optional and computed, so a plan shows it unknown
 * when the configuration leaves it unset; the plan face reads that as unset.
 *
 * Config Connector docs:
 * https://cloud.google.com/config-connector/docs/reference/resource-docs/sql/sqlinstance
 * (`masterInstanceRef`, `settings.backupConfiguration.enabled`).
 *
 * Provider docs: https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/sql_database_instance#backup_configuration
 * and #master_instance_name; computed in the provider schema:
 * https://github.com/hashicorp/terraform-provider-google/blob/main/google/services/sql/resource_sql_database_instance.go
 */
import { describeRule } from "../../rule-description";

export const sqlBackupEnabled = describeRule({
  key: "gcp/sql-backup-enabled",
  cloud: "gcp",
  types: { backup: "bool" },
  when: { not: { attr: "replicaOf", op: "is_not_empty" } },
  require: { attr: "backup", op: "equals", value: true },
  faces: {
    kcc: {
      id: "WGC108",
      description: "SQLInstance without backup configuration enabled",
      level: "warning",
      resources: [{ type: "SQLInstance", attrs: { backup: "settings.backupConfiguration.enabled", replicaOf: "masterInstanceRef" } }],
      unknown: "pass",
      message: 'SQLInstance "{name}" does not have backup configuration enabled — data loss risk',
    },
    terraform: {
      id: "TF404",
      description: "Cloud SQL instance without automated backups",
      level: "warning",
      resources: [
        {
          type: "google_sql_database_instance",
          attrs: { backup: "settings.backup_configuration.enabled", replicaOf: "master_instance_name" },
          computed: ["replicaOf"],
        },
      ],
      message: "does not set `settings.backup_configuration.enabled = true`, so the instance has no automated backups. Enable them.",
      notDetermined: "TF404 does not evaluate expressions, so it cannot tell whether the instance takes automated backups.",
      plan: {
        message: "plans an instance without `settings.backup_configuration.enabled = true`, so it has no automated backups. Enable them.",
        notDetermined: "so TF404 cannot tell whether the instance takes automated backups. Make the value known at plan time.",
      },
      set: "gcp",
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "Cloud SQL instance without automated backups",
        remediation: "Set `settings.backup_configuration.enabled = true` on the `google_sql_database_instance`. Read replicas (`master_instance_name` set) are not judged.",
        relation: "equivalent",
      },
    },
  },
});
