/**
 * checkov:CKV2_AZURE_25: Ensure Azure SQL database Transparent Data Encryption (TDE) is enabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureSqlDbEnableTransparentDataEncryption.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_25: CheckovRule = {
  source: {
    id: "CKV2_AZURE_25",
    name: "Ensure Azure SQL database Transparent Data Encryption (TDE) is enabled",
    file: "checkov/terraform/checks/graph_checks/azure/AzureSqlDbEnableTransparentDataEncryption.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureSqlDbEnableTransparentDataEncryption.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-25",
    cloud: "azure",
    types: { transparent_data_encryption_enabled: "bool" },
    require: { attr: "transparent_data_encryption_enabled", op: "not_equals", value: false },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_25",
        description: "Ensure Azure SQL database Transparent Data Encryption (TDE) is enabled",
        level: "warning",
        resources: [
          {
            type: "azurerm_mssql_database",
            attrs: { transparent_data_encryption_enabled: "transparent_data_encryption_enabled" },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_25, \"Ensure Azure SQL database Transparent Data Encryption (TDE) is enabled\".",
        notDetermined: "checkov:CKV2_AZURE_25 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_25, \"Ensure Azure SQL database Transparent Data Encryption (TDE) is enabled\".",
          notDetermined: "so checkov:CKV2_AZURE_25 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Azure SQL database Transparent Data Encryption (TDE) is enabled",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_25. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
