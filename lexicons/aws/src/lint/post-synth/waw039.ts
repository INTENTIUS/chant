/**
 * WAW039: RDS Backup Retention Not Set
 *
 * Flags RDS instances and clusters without a positive BackupRetentionPeriod —
 * a retention of 0 (or an unset property on a resource that otherwise pins
 * every other property explicitly) disables automated backups entirely.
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
