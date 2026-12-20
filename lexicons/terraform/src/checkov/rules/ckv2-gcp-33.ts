/**
 * checkov:CKV2_GCP_33: Ensure Vertex AI endpoint is private
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/gcp/GCPVertexAIPrivateEndpoint.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_GCP_33: CheckovRule = {
  source: {
    id: "CKV2_GCP_33",
    name: "Ensure Vertex AI endpoint is private",
    file: "checkov/terraform/checks/graph_checks/gcp/GCPVertexAIPrivateEndpoint.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/gcp/GCPVertexAIPrivateEndpoint.yaml",
  },
  description: describeRule({
    key: "gcp/checkov-ckv2-gcp-33",
    cloud: "gcp",
    require: { attr: "network", op: "exists" },
    faces: {
      terraform: {
        id: "checkov:CKV2_GCP_33",
        description: "Ensure Vertex AI endpoint is private",
        level: "warning",
        resources: [{ type: "google_vertex_ai_endpoint", attrs: { network: "network" } }],
        message: "does not meet Checkov CKV2_GCP_33, \"Ensure Vertex AI endpoint is private\".",
        notDetermined: "checkov:CKV2_GCP_33 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_GCP_33, \"Ensure Vertex AI endpoint is private\".",
          notDetermined: "so checkov:CKV2_GCP_33 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure Vertex AI endpoint is private",
          remediation: "Change the resource so it meets Checkov CKV2_GCP_33. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
