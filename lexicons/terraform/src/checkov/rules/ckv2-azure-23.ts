/**
 * checkov:CKV2_AZURE_23: Ensure Azure spring cloud is configured with Virtual network (Vnet)
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureSpringCloudConfigWithVnet.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_23: CheckovRule = {
  source: {
    id: "CKV2_AZURE_23",
    name: "Ensure Azure spring cloud is configured with Virtual network (Vnet)",
    file: "checkov/terraform/checks/graph_checks/azure/AzureSpringCloudConfigWithVnet.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureSpringCloudConfigWithVnet.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-23",
    cloud: "azure",
    types: { sku_name: "string" },
    require: {
      all: [
        { attr: "sku_name", op: "not_equals_ignore_case", value: "B0" },
        { attr: "network.service_runtime_subnet_id", op: "exists" },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_23",
        description: "Ensure Azure spring cloud is configured with Virtual network (Vnet)",
        level: "warning",
        resources: [
          {
            type: "azurerm_spring_cloud_service",
            attrs: {
              sku_name: "sku_name",
              "network.service_runtime_subnet_id": "network.service_runtime_subnet_id",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_23, \"Ensure Azure spring cloud is configured with Virtual network (Vnet)\".",
        notDetermined: "checkov:CKV2_AZURE_23 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_23, \"Ensure Azure spring cloud is configured with Virtual network (Vnet)\".",
          notDetermined: "so checkov:CKV2_AZURE_23 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Azure spring cloud is configured with Virtual network (Vnet)",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_23. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
