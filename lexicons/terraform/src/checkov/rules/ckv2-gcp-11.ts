/**
 * checkov:CKV2_GCP_11: Ensure GCP GCR Container Vulnerability Scanning is enabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/gcp/GCRContainerVulnerabilityScanningEnabled.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_GCP_11: CheckovRule = {
  source: {
    id: "CKV2_GCP_11",
    name: "Ensure GCP GCR Container Vulnerability Scanning is enabled",
    file: "checkov/terraform/checks/graph_checks/gcp/GCRContainerVulnerabilityScanningEnabled.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/gcp/GCRContainerVulnerabilityScanningEnabled.yaml",
  },
  description: describeRule({
    key: "gcp/checkov-ckv2-gcp-11",
    cloud: "gcp",
    require: { attr: "services", op: "contains", value: "containerscanning.googleapis.com" },
    faces: {
      terraform: {
        id: "checkov:CKV2_GCP_11",
        description: "Ensure GCP GCR Container Vulnerability Scanning is enabled",
        level: "warning",
        resources: [{ type: "google_project_services", attrs: { services: "services" } }],
        message: "does not meet Checkov CKV2_GCP_11, \"Ensure GCP GCR Container Vulnerability Scanning is enabled\".",
        notDetermined: "checkov:CKV2_GCP_11 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_GCP_11, \"Ensure GCP GCR Container Vulnerability Scanning is enabled\".",
          notDetermined: "so checkov:CKV2_GCP_11 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure GCP GCR Container Vulnerability Scanning is enabled",
          remediation: "Change the resource so it meets Checkov CKV2_GCP_11. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
