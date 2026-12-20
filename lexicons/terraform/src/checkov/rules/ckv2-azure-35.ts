/**
 * checkov:CKV2_AZURE_35: Ensure Azure recovery services vault is configured with managed identity
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureRecoveryServicesvaultConfigManagedIdentity.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_35: CheckovRule = {
  source: {
    id: "CKV2_AZURE_35",
    name: "Ensure Azure recovery services vault is configured with managed identity",
    file: "checkov/terraform/checks/graph_checks/azure/AzureRecoveryServicesvaultConfigManagedIdentity.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureRecoveryServicesvaultConfigManagedIdentity.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-35",
    cloud: "azure",
    require: {
      all: [
        { attr: "identity.type", op: "exists" },
        { attr: "identity.type", op: "number_of_words_not_equals", value: "0" },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_35",
        description: "Ensure Azure recovery services vault is configured with managed identity",
        level: "warning",
        resources: [
          {
            type: "azurerm_recovery_services_vault",
            attrs: { "identity.type": "identity.type" },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_35, \"Ensure Azure recovery services vault is configured with managed identity\".",
        notDetermined: "checkov:CKV2_AZURE_35 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_35, \"Ensure Azure recovery services vault is configured with managed identity\".",
          notDetermined: "so checkov:CKV2_AZURE_35 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Azure recovery services vault is configured with managed identity",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_35. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
