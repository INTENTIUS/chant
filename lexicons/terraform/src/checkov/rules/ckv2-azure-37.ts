/**
 * checkov:CKV2_AZURE_37: Ensure Azure MariaDB server is using latest TLS (1.2)
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/AzureMariaDBserverUsingTLS_1_2.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_37: CheckovRule = {
  source: {
    id: "CKV2_AZURE_37",
    name: "Ensure Azure MariaDB server is using latest TLS (1.2)",
    file: "checkov/terraform/checks/graph_checks/azure/AzureMariaDBserverUsingTLS_1_2.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/AzureMariaDBserverUsingTLS_1_2.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-37",
    cloud: "azure",
    types: { ssl_enforcement_enabled: "bool", ssl_minimal_tls_version_enforced: "string" },
    require: {
      all: [
        { attr: "ssl_enforcement_enabled", op: "exists" },
        { attr: "ssl_enforcement_enabled", op: "equals", value: true },
        {
          any: [
            {
              attr: "ssl_minimal_tls_version_enforced",
              op: "equals_ignore_case",
              value: "TLS1_2",
            },
            { attr: "ssl_minimal_tls_version_enforced", op: "not_exists" },
          ],
        },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_37",
        description: "Ensure Azure MariaDB server is using latest TLS (1.2)",
        level: "warning",
        resources: [
          {
            type: "azurerm_mariadb_server",
            attrs: {
              ssl_enforcement_enabled: "ssl_enforcement_enabled",
              ssl_minimal_tls_version_enforced: "ssl_minimal_tls_version_enforced",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_37, \"Ensure Azure MariaDB server is using latest TLS (1.2)\".",
        notDetermined: "checkov:CKV2_AZURE_37 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_37, \"Ensure Azure MariaDB server is using latest TLS (1.2)\".",
          notDetermined: "so checkov:CKV2_AZURE_37 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Azure MariaDB server is using latest TLS (1.2)",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_37. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
