/**
 * WAW039: RDS Backup Retention Not Set
 *
 * Flags RDS instances and clusters with BackupRetentionPeriod: 0, which
 * disables automated backups. An unset value is 1 day. Read replicas and
 * Aurora cluster members are not judged.
 *
 * The condition is the rule description `rdsBackupRetention`
 * (packages/core/src/rule-description/aws/rds-backup-retention.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { rdsBackupRetention } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkRdsBackupRetention = cloudFormationCheck(rdsBackupRetention, "WAW039");

export const waw039: PostSynthCheck = {
  id: "WAW039",
  description: "RDS instance or cluster has automated backups disabled — set a positive BackupRetentionPeriod",
  check: checkRdsBackupRetention,
};
