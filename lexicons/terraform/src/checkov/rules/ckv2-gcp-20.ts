/**
 * checkov:CKV2_GCP_20: Ensure MySQL DB instance has point-in-time recovery backup configured
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/gcp/GCPMySQLdbInstancePoint_In_TimeRecoveryBackupIsEnabled.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_GCP_20: CheckovRule = {
  source: {
    id: "CKV2_GCP_20",
    name: "Ensure MySQL DB instance has point-in-time recovery backup configured",
    file: "checkov/terraform/checks/graph_checks/gcp/GCPMySQLdbInstancePoint_In_TimeRecoveryBackupIsEnabled.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/gcp/GCPMySQLdbInstancePoint_In_TimeRecoveryBackupIsEnabled.yaml",
  },
  description: describeRule({
    key: "gcp/checkov-ckv2-gcp-20",
    cloud: "gcp",
    types: { "settings.backup_configuration.binary_log_enabled": "bool" },
    require: {
      any: [
        { attr: "master_instance_name", op: "exists" },
        { attr: "database_version", op: "not_contains", value: "MYSQL" },
        {
          attr: "settings.backup_configuration.binary_log_enabled",
          op: "equals",
          value: true,
        },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_GCP_20",
        description: "Ensure MySQL DB instance has point-in-time recovery backup configured",
        level: "warning",
        resources: [
          {
            type: "google_sql_database_instance",
            attrs: {
              master_instance_name: "master_instance_name",
              database_version: "database_version",
              "settings.backup_configuration.binary_log_enabled": "settings.backup_configuration.binary_log_enabled",
            },
          },
        ],
        message: "does not meet Checkov CKV2_GCP_20, \"Ensure MySQL DB instance has point-in-time recovery backup configured\".",
        notDetermined: "checkov:CKV2_GCP_20 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_GCP_20, \"Ensure MySQL DB instance has point-in-time recovery backup configured\".",
          notDetermined: "so checkov:CKV2_GCP_20 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "best-practice",
          title: "Ensure MySQL DB instance has point-in-time recovery backup configured",
          remediation: "Change the resource so it meets Checkov CKV2_GCP_20. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
