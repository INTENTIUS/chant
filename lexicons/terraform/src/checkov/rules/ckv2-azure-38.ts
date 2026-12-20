/**
 * checkov:CKV2_AZURE_38: Ensure soft-delete is enabled on Azure storage account
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureStorageAccountEnableSoftDelete.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_38: CheckovRule = {
  source: {
    id: "CKV2_AZURE_38",
    name: "Ensure soft-delete is enabled on Azure storage account",
    file: "checkov/terraform/checks/graph_checks/azure/AzureStorageAccountEnableSoftDelete.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureStorageAccountEnableSoftDelete.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-38",
    cloud: "azure",
    types: { account_kind: "string" },
    require: {
      all: [
        {
          any: [
            {
              attr: "blob_properties.delete_retention_policy.days",
              op: "greater_than",
              value: 0,
            },
            { attr: "blob_properties.delete_retention_policy", op: "exists" },
          ],
        },
        {
          any: [
            { attr: "account_kind", op: "not_exists" },
            { attr: "account_kind", op: "not_equals_ignore_case", value: "FileStorage" },
          ],
        },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_38",
        description: "Ensure soft-delete is enabled on Azure storage account",
        level: "warning",
        resources: [
          {
            type: "azurerm_storage_account",
            attrs: {
              "blob_properties.delete_retention_policy.days": "blob_properties.delete_retention_policy.days",
              "blob_properties.delete_retention_policy": "blob_properties.delete_retention_policy",
              account_kind: "account_kind",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_38, \"Ensure soft-delete is enabled on Azure storage account\".",
        notDetermined: "checkov:CKV2_AZURE_38 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_38, \"Ensure soft-delete is enabled on Azure storage account\".",
          notDetermined: "so checkov:CKV2_AZURE_38 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure soft-delete is enabled on Azure storage account",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_38. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
