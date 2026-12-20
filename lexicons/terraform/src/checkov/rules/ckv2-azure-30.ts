/**
 * checkov:CKV2_AZURE_30: Ensure Azure Container Registry (ACR) has HTTPS enabled for webhook
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureACR_HTTPSwebhook.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_30: CheckovRule = {
  source: {
    id: "CKV2_AZURE_30",
    name: "Ensure Azure Container Registry (ACR) has HTTPS enabled for webhook",
    file: "checkov/terraform/checks/graph_checks/azure/AzureACR_HTTPSwebhook.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureACR_HTTPSwebhook.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-30",
    cloud: "azure",
    types: { service_uri: "string" },
    require: { attr: "service_uri", op: "starting_with", value: "https://" },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_30",
        description: "Ensure Azure Container Registry (ACR) has HTTPS enabled for webhook",
        level: "warning",
        resources: [
          {
            type: "azurerm_container_registry_webhook",
            attrs: { service_uri: "service_uri" },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_30, \"Ensure Azure Container Registry (ACR) has HTTPS enabled for webhook\".",
        notDetermined: "checkov:CKV2_AZURE_30 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_30, \"Ensure Azure Container Registry (ACR) has HTTPS enabled for webhook\".",
          notDetermined: "so checkov:CKV2_AZURE_30 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Azure Container Registry (ACR) has HTTPS enabled for webhook",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_30. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
