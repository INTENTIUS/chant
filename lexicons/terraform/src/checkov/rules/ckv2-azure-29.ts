/**
 * checkov:CKV2_AZURE_29: Ensure AKS cluster has Azure CNI networking enabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureAKSclusterAzureCNIEnabled.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_29: CheckovRule = {
  source: {
    id: "CKV2_AZURE_29",
    name: "Ensure AKS cluster has Azure CNI networking enabled",
    file: "checkov/terraform/checks/graph_checks/azure/AzureAKSclusterAzureCNIEnabled.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureAKSclusterAzureCNIEnabled.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-29",
    cloud: "azure",
    types: { "network_profile.network_plugin": "string" },
    require: {
      attr: "network_profile.network_plugin",
      op: "within",
      value: ["azure", "Azure"],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_29",
        description: "Ensure AKS cluster has Azure CNI networking enabled",
        level: "warning",
        resources: [
          {
            type: "azurerm_kubernetes_cluster",
            attrs: { "network_profile.network_plugin": "network_profile.network_plugin" },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_29, \"Ensure AKS cluster has Azure CNI networking enabled\".",
        notDetermined: "checkov:CKV2_AZURE_29 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_29, \"Ensure AKS cluster has Azure CNI networking enabled\".",
          notDetermined: "so checkov:CKV2_AZURE_29 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AKS cluster has Azure CNI networking enabled",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_29. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
