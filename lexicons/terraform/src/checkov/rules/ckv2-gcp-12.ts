/**
 * checkov:CKV2_GCP_12: Ensure GCP compute firewall ingress does not allow unrestricted access to all ports
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/gcp/GCPComputeFirewallOverlyPermissiveToAllTraffic.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_GCP_12: CheckovRule = {
  source: {
    id: "CKV2_GCP_12",
    name: "Ensure GCP compute firewall ingress does not allow unrestricted access to all ports",
    file: "checkov/terraform/checks/graph_checks/gcp/GCPComputeFirewallOverlyPermissiveToAllTraffic.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/gcp/GCPComputeFirewallOverlyPermissiveToAllTraffic.yaml",
  },
  description: describeRule({
    key: "gcp/checkov-ckv2-gcp-12",
    cloud: "gcp",
    types: {
      disabled: "bool",
      direction: "string",
      "allow.protocol": "string",
      "deny.protocol": "string",
    },
    require: {
      any: [
        { attr: "disabled", op: "equals", value: true },
        { attr: "direction", op: "equals", value: "EGRESS" },
        { attr: "allow.protocol", op: "not_equals", value: "all" },
        { attr: "deny.protocol", op: "equals", value: "all" },
        {
          attr: "source_ranges",
          op: "not_intersects",
          value: ["::/0", "::0", "0.0.0.0", "0.0.0.0/0"],
        },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_GCP_12",
        description: "Ensure GCP compute firewall ingress does not allow unrestricted access to all ports",
        level: "warning",
        resources: [
          {
            type: "google_compute_firewall",
            attrs: {
              disabled: "disabled",
              direction: "direction",
              "allow.protocol": "allow.protocol",
              "deny.protocol": "deny.protocol",
              source_ranges: "source_ranges",
            },
          },
        ],
        message: "does not meet Checkov CKV2_GCP_12, \"Ensure GCP compute firewall ingress does not allow unrestricted access to all ports\".",
        notDetermined: "checkov:CKV2_GCP_12 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_GCP_12, \"Ensure GCP compute firewall ingress does not allow unrestricted access to all ports\".",
          notDetermined: "so checkov:CKV2_GCP_12 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure GCP compute firewall ingress does not allow unrestricted access to all ports",
          remediation: "Change the resource so it meets Checkov CKV2_GCP_12. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
