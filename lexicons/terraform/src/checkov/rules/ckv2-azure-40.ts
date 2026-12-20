/**
 * checkov:CKV2_AZURE_40: Ensure storage account is not configured with Shared Key authorization
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureStorageAccConfigSharedKeyAuth.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_40: CheckovRule = {
  source: {
    id: "CKV2_AZURE_40",
    name: "Ensure storage account is not configured with Shared Key authorization",
    file: "checkov/terraform/checks/graph_checks/azure/AzureStorageAccConfigSharedKeyAuth.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureStorageAccConfigSharedKeyAuth.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-40",
    cloud: "azure",
    types: { shared_access_key_enabled: "bool" },
    require: {
      all: [
        { attr: "shared_access_key_enabled", op: "exists" },
        { attr: "shared_access_key_enabled", op: "equals", value: false },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_40",
        description: "Ensure storage account is not configured with Shared Key authorization",
        level: "warning",
        resources: [
          {
            type: "azurerm_storage_account",
            attrs: { shared_access_key_enabled: "shared_access_key_enabled" },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_40, \"Ensure storage account is not configured with Shared Key authorization\".",
        notDetermined: "checkov:CKV2_AZURE_40 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_40, \"Ensure storage account is not configured with Shared Key authorization\".",
          notDetermined: "so checkov:CKV2_AZURE_40 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure storage account is not configured with Shared Key authorization",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_40. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
