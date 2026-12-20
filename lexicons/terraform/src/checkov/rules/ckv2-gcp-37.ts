/**
 * checkov:CKV2_GCP_37: Ensure GCP compute regional forwarding rule does not use HTTP proxies with EXTERNAL load balancing scheme
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/gcp/GCPComputeRegionalForwardingRuleCheck.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_GCP_37: CheckovRule = {
  source: {
    id: "CKV2_GCP_37",
    name: "Ensure GCP compute regional forwarding rule does not use HTTP proxies with EXTERNAL load balancing scheme",
    file: "checkov/terraform/checks/graph_checks/gcp/GCPComputeRegionalForwardingRuleCheck.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/gcp/GCPComputeRegionalForwardingRuleCheck.yaml",
  },
  description: describeRule({
    key: "gcp/checkov-ckv2-gcp-37",
    cloud: "gcp",
    types: { load_balancing_scheme: "string" },
    require: {
      any: [
        {
          all: [
            {
              attr: "target",
              op: "not_contains",
              value: "google_compute_region_target_http_proxy",
            },
            { attr: "target", op: "not_contains", value: "targetHttpProxies" },
          ],
        },
        {
          all: [
            {
              attr: "load_balancing_scheme",
              op: "not_equals_ignore_case",
              value: "EXTERNAL",
            },
            { attr: "load_balancing_scheme", op: "exists" },
          ],
        },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_GCP_37",
        description: "Ensure GCP compute regional forwarding rule does not use HTTP proxies with EXTERNAL load balancing scheme",
        level: "warning",
        resources: [
          {
            type: "google_compute_forwarding_rule",
            attrs: { target: "target", load_balancing_scheme: "load_balancing_scheme" },
          },
        ],
        message: "does not meet Checkov CKV2_GCP_37, \"Ensure GCP compute regional forwarding rule does not use HTTP proxies with EXTERNAL load balancing scheme\".",
        notDetermined: "checkov:CKV2_GCP_37 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_GCP_37, \"Ensure GCP compute regional forwarding rule does not use HTTP proxies with EXTERNAL load balancing scheme\".",
          notDetermined: "so checkov:CKV2_GCP_37 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure GCP compute regional forwarding rule does not use HTTP proxies with EXTERNAL load balancing scheme",
          remediation: "Change the resource so it meets Checkov CKV2_GCP_37. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
