/**
 * An RDS instance or cluster with automated backups off: WAW039
 * (CloudFormation) and TF204 (Terraform, aws set).
 *
 * Both faces fail only an explicit `0`: an unset `BackupRetentionPeriod` is 1
 * day on `AWS::RDS::DBInstance` and `AWS::RDS::DBCluster` alike, and on
 * `aws_rds_cluster`. A DB instance that is a read replica
 * (`SourceDBInstanceIdentifier`, `SourceDBClusterIdentifier`) or an Aurora
 * member (`DBClusterIdentifier`) is not judged: replicas take no backups and a
 * member's retention is the cluster's (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-rds-dbinstance.html
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-rds-dbcluster.html
 * Terraform's face covers `aws_rds_cluster` only; TF225, in the terraform
 * lexicon, judges `aws_db_instance` with its own replica gate.
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/rds_cluster#backup_retention_period
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const rdsBackupRetention = describeRule({
  key: "aws/rds-backup-retention",
  cloud: "aws",
  types: { retention: "number" },
  require: { attr: "retention", op: "not_within", value: [0, "0"] },
  faces: {
    cloudformation: {
      id: "WAW039",
      description: "RDS instance or cluster has automated backups disabled — set a positive BackupRetentionPeriod",
      level: "error",
      resources: [
        {
          type: "AWS::RDS::DBInstance",
          attrs: { retention: "BackupRetentionPeriod", replicaOf: "SourceDBInstanceIdentifier", replicaOfCluster: "SourceDBClusterIdentifier", cluster: "DBClusterIdentifier" },
          defaults: { retention: 1 },
          when: { all: ["replicaOf", "replicaOfCluster", "cluster"].map((attr) => ({ attr, op: "not_exists" as const })) },
        },
        { type: "AWS::RDS::DBCluster", attrs: { retention: "BackupRetentionPeriod" }, defaults: { retention: 1 } },
      ],
      unknown: "pass",
      message: 'RDS resource "{name}" ({type}) sets BackupRetentionPeriod to 0 — automated backups are disabled',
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
