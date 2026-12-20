/**
 * A Cloud SQL instance without automated backups: WGC108 (Config Connector)
 * and TF404 (Terraform, gcp set). Anything but a literal `true` fails; no
 * `backup_configuration` block is no backups.
 *
 * Provider docs: https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/sql_database_instance#backup_configuration
 */
import { describeRule } from "../../rule-description";

export const sqlBackupEnabled = describeRule({
  key: "gcp/sql-backup-enabled",
  cloud: "gcp",
  types: { backup: "bool" },
  require: { attr: "backup", op: "equals", value: true },
  faces: {
    kcc: {
      id: "WGC108",
      description: "SQLInstance without backup configuration enabled",
      level: "warning",
      resources: [{ type: "SQLInstance", attrs: { backup: "settings.backupConfiguration.enabled" } }],
      unknown: "pass",
      message: 'SQLInstance "{name}" does not have backup configuration enabled — data loss risk',
    },
    terraform: {
      id: "TF404",
      description: "Cloud SQL instance without automated backups",
      level: "warning",
      resources: [{ type: "google_sql_database_instance", attrs: { backup: "settings.backup_configuration.enabled" } }],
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
        remediation: "Set `settings.backup_configuration.enabled = true` on the `google_sql_database_instance`.",
        relation: "equivalent",
      },
    },
  },
});
