/**
 * An RDS instance or cluster with automated backups off: WAW039
 * (CloudFormation) and TF204 (Terraform, aws set).
 *
 * CloudFormation fires on an unset or zero `BackupRetentionPeriod` on both
 * types. Terraform's face covers `aws_rds_cluster` only: its default is 1 day,
 * so only an explicit `0` fails. An `aws_db_instance` defaults to 0 whether it
 * is a standalone instance, a read replica or an Aurora member (which takes
 * its retention from the cluster), so the attribute alone cannot tell a
 * missing backup from a replica.
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/rds_cluster#backup_retention_period
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const rdsBackupRetention = describeRule({
  key: "aws/rds-backup-retention",
  cloud: "aws",
  types: { retention: "number" },
  require: { all: [{ attr: "retention", op: "exists" }, { attr: "retention", op: "not_equals", value: 0 }] },
  faces: {
    cloudformation: {
      id: "WAW039",
      description: "RDS instance or cluster has automated backups disabled — set a positive BackupRetentionPeriod",
      level: "error",
      resources: [
        { type: "AWS::RDS::DBInstance", attrs: { retention: "BackupRetentionPeriod" } },
        { type: "AWS::RDS::DBCluster", attrs: { retention: "BackupRetentionPeriod" } },
      ],
      unknown: "pass",
      message: 'RDS resource "{name}" ({type}) does not have a positive BackupRetentionPeriod — automated backups are disabled',
    },
    terraform: {
      id: "TF204",
      description: "RDS cluster has automated backups turned off",
      level: "error",
      resources: [{ type: "aws_rds_cluster", attrs: { retention: "backup_retention_period" }, defaults: { retention: 1 } }],
      message: "sets `backup_retention_period = 0`, which turns automated backups off. Set a retention of 1 to 35 days, or remove the line (the default is 1).",
      notDetermined: "TF204 does not evaluate expressions, so it cannot tell whether this cluster keeps backups.",
      plan: {
        message: "plans `backup_retention_period = 0`, which turns automated backups off. Set a retention of 1 to 35 days.",
        notDetermined: "so TF204 cannot tell whether the cluster keeps backups. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "merge-worthy",
        category: "best-practice",
        title: "RDS cluster has automated backups turned off",
        remediation: "Set `backup_retention_period` to 1 to 35 (the default is 1).",
        authority: [AWS_SEC],
        relation: "overlaps",
      },
    },
  },
});
