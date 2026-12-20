/**
 * checkov:CKV2_AZURE_9: Ensure Virtual Machines are utilizing Managed Disks
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/azure/VirtualMachinesUtilizingManagedDisks.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AZURE_9: CheckovRule = {
  source: {
    id: "CKV2_AZURE_9",
    name: "Ensure Virtual Machines are utilizing Managed Disks",
    file: "checkov/terraform/checks/graph_checks/azure/VirtualMachinesUtilizingManagedDisks.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/azure/VirtualMachinesUtilizingManagedDisks.yaml",
  },
  description: describeRule({
    key: "azure/checkov-ckv2-azure-9",
    cloud: "azure",
    require: {
      all: [
        { attr: "storage_os_disk.managed_disk_type", op: "exists" },
        { attr: "storage_os_disk.vhd_uri", op: "not_exists" },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AZURE_9",
        description: "Ensure Virtual Machines are utilizing Managed Disks",
        level: "warning",
        resources: [
          {
            type: "azurerm_virtual_machine",
            attrs: {
              "storage_os_disk.managed_disk_type": "storage_os_disk.managed_disk_type",
              "storage_os_disk.vhd_uri": "storage_os_disk.vhd_uri",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AZURE_9, \"Ensure Virtual Machines are utilizing Managed Disks\".",
        notDetermined: "checkov:CKV2_AZURE_9 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AZURE_9, \"Ensure Virtual Machines are utilizing Managed Disks\".",
          notDetermined: "so checkov:CKV2_AZURE_9 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Virtual Machines are utilizing Managed Disks",
          remediation: "Change the resource so it meets Checkov CKV2_AZURE_9. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
