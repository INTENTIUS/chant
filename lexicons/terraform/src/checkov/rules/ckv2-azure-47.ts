/**
 * checkov:CKV2_AZURE_47: Ensure storage account is configured without blob anonymous access
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureStorageAccConfigWithoutBlobAnonymousAccess.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_47: CheckovRule = {
  source: {
    id: "CKV2_AZURE_47",
    name: "Ensure storage account is configured without blob anonymous access",
    file: "checkov/terraform/checks/graph_checks/azure/AzureStorageAccConfigWithoutBlobAnonymousAccess.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureStorageAccConfigWithoutBlobAnonymousAccess.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-47",
    cloud: "azure",
    types: { allow_nested_items_to_be_public: "bool" },
    require: {
      all: [
        { attr: "allow_nested_items_to_be_public", op: "exists" },
        { attr: "allow_nested_items_to_be_public", op: "equals", value: false },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_47",
        description: "Ensure storage account is configured without blob anonymous access",
        level: "warning",
        resources: [
          {
            type: "azurerm_storage_account",
            attrs: { allow_nested_items_to_be_public: "allow_nested_items_to_be_public" },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_47, \"Ensure storage account is configured without blob anonymous access\".",
        notDetermined: "checkov:CKV2_AZURE_47 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_47, \"Ensure storage account is configured without blob anonymous access\".",
          notDetermined: "so checkov:CKV2_AZURE_47 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure storage account is configured without blob anonymous access",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_47. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
