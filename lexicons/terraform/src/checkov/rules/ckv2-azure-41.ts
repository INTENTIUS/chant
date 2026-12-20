/**
 * checkov:CKV2_AZURE_41: Ensure storage account is configured with SAS expiration policy
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureStorageAccConfig_SAS_expirePolicy.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_41: CheckovRule = {
  source: {
    id: "CKV2_AZURE_41",
    name: "Ensure storage account is configured with SAS expiration policy",
    file: "checkov/terraform/checks/graph_checks/azure/AzureStorageAccConfig_SAS_expirePolicy.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureStorageAccConfig_SAS_expirePolicy.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-41",
    cloud: "azure",
    types: { shared_access_key_enabled: "bool" },
    require: {
      any: [
        { attr: "shared_access_key_enabled", op: "equals", value: false },
        {
          all: [
            { attr: "shared_access_key_enabled", op: "exists" },
            { attr: "shared_access_key_enabled", op: "equals", value: true },
            { attr: "sas_policy", op: "exists" },
            { attr: "sas_policy.expiration_period", op: "length_greater_than", value: "0" },
          ],
        },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_41",
        description: "Ensure storage account is configured with SAS expiration policy",
        level: "warning",
        resources: [
          {
            type: "azurerm_storage_account",
            attrs: {
              shared_access_key_enabled: "shared_access_key_enabled",
              sas_policy: "sas_policy",
              "sas_policy.expiration_period": "sas_policy.expiration_period",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_41, \"Ensure storage account is configured with SAS expiration policy\".",
        notDetermined: "checkov:CKV2_AZURE_41 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_41, \"Ensure storage account is configured with SAS expiration policy\".",
          notDetermined: "so checkov:CKV2_AZURE_41 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure storage account is configured with SAS expiration policy",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_41. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
