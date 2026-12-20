/**
 * checkov:CKV2_AZURE_34: Ensure Azure SQL server firewall is not overly permissive
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureSQLserverNotOverlyPermissive.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_34: CheckovRule = {
  source: {
    id: "CKV2_AZURE_34",
    name: "Ensure Azure SQL server firewall is not overly permissive",
    file: "checkov/terraform/checks/graph_checks/azure/AzureSQLserverNotOverlyPermissive.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureSQLserverNotOverlyPermissive.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-34",
    cloud: "azure",
    types: { start_ip_address: "string", end_ip_address: "string" },
    require: {
      any: [
        { attr: "start_ip_address", op: "not_equals", value: "0.0.0.0" },
        { attr: "end_ip_address", op: "not_equals", value: "0.0.0.0" },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_34",
        description: "Ensure Azure SQL server firewall is not overly permissive",
        level: "warning",
        resources: [
          {
            type: "azurerm_mssql_firewall_rule",
            attrs: { start_ip_address: "start_ip_address", end_ip_address: "end_ip_address" },
          },
          {
            type: "azurerm_sql_firewall_rule",
            attrs: { start_ip_address: "start_ip_address", end_ip_address: "end_ip_address" },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_34, \"Ensure Azure SQL server firewall is not overly permissive\".",
        notDetermined: "checkov:CKV2_AZURE_34 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_34, \"Ensure Azure SQL server firewall is not overly permissive\".",
          notDetermined: "so checkov:CKV2_AZURE_34 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Azure SQL server firewall is not overly permissive",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_34. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
