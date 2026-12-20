/**
 * checkov:CKV2_GCP_30: Ensure logging is enabled for Dialogflow CX agents
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/gcp/GCPDialogFlowCxAgentLoggingEnabled.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_GCP_30: CheckovRule = {
  source: {
    id: "CKV2_GCP_30",
    name: "Ensure logging is enabled for Dialogflow CX agents",
    file: "checkov/terraform/checks/graph_checks/gcp/GCPDialogFlowCxAgentLoggingEnabled.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/gcp/GCPDialogFlowCxAgentLoggingEnabled.yaml",
  },
  description: describeRule({
    key: "gcp/checkov-ckv2-gcp-30",
    cloud: "gcp",
    types: { enable_stackdriver_logging: "bool" },
    require: { attr: "enable_stackdriver_logging", op: "equals", value: true },
    faces: {
      terraform: {
        id: "checkov:CKV2_GCP_30",
        description: "Ensure logging is enabled for Dialogflow CX agents",
        level: "warning",
        resources: [
          {
            type: "google_dialogflow_cx_agent",
            attrs: { enable_stackdriver_logging: "enable_stackdriver_logging" },
          },
        ],
        message: "does not meet Checkov CKV2_GCP_30, \"Ensure logging is enabled for Dialogflow CX agents\".",
        notDetermined: "checkov:CKV2_GCP_30 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_GCP_30, \"Ensure logging is enabled for Dialogflow CX agents\".",
          notDetermined: "so checkov:CKV2_GCP_30 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "best-practice",
          title: "Ensure logging is enabled for Dialogflow CX agents",
          remediation: "Change the resource so it meets Checkov CKV2_GCP_30. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
