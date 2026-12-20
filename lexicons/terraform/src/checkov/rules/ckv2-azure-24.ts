/**
 * checkov:CKV2_AZURE_24: Ensure Azure automation account does NOT have overly permissive network access
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureAutomationAccNotOverlyPermissiveNetAccess.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_24: CheckovRule = {
  source: {
    id: "CKV2_AZURE_24",
    name: "Ensure Azure automation account does NOT have overly permissive network access",
    file: "checkov/terraform/checks/graph_checks/azure/AzureAutomationAccNotOverlyPermissiveNetAccess.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureAutomationAccNotOverlyPermissiveNetAccess.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-24",
    cloud: "azure",
    types: { public_network_access_enabled: "bool" },
    require: { attr: "public_network_access_enabled", op: "equals", value: false },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_24",
        description: "Ensure Azure automation account does NOT have overly permissive network access",
        level: "warning",
        resources: [
          {
            type: "azurerm_automation_account",
            attrs: { public_network_access_enabled: "public_network_access_enabled" },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_24, \"Ensure Azure automation account does NOT have overly permissive network access\".",
        notDetermined: "checkov:CKV2_AZURE_24 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_24, \"Ensure Azure automation account does NOT have overly permissive network access\".",
          notDetermined: "so checkov:CKV2_AZURE_24 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Azure automation account does NOT have overly permissive network access",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_24. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
