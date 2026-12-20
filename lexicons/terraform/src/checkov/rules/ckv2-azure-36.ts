/**
 * checkov:CKV2_AZURE_36: Ensure Azure automation account is configured with managed identity
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureAutomationAccConfigManagedIdentity.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_36: CheckovRule = {
  source: {
    id: "CKV2_AZURE_36",
    name: "Ensure Azure automation account is configured with managed identity",
    file: "checkov/terraform/checks/graph_checks/azure/AzureAutomationAccConfigManagedIdentity.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureAutomationAccConfigManagedIdentity.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-36",
    cloud: "azure",
    require: {
      all: [
        { attr: "identity.type", op: "exists" },
        { attr: "identity.type", op: "number_of_words_not_equals", value: "0" },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_36",
        description: "Ensure Azure automation account is configured with managed identity",
        level: "warning",
        resources: [
          {
            type: "azurerm_automation_account",
            attrs: { "identity.type": "identity.type" },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_36, \"Ensure Azure automation account is configured with managed identity\".",
        notDetermined: "checkov:CKV2_AZURE_36 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_36, \"Ensure Azure automation account is configured with managed identity\".",
          notDetermined: "so checkov:CKV2_AZURE_36 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Azure automation account is configured with managed identity",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_36. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
