/**
 * checkov:CKV2_GCP_19: Ensure GCP Kubernetes engine clusters have 'alpha cluster' feature disabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/gcp/GCPdisableAlphaClusterFeatureInKubernetesEngineClusters.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_GCP_19: CheckovRule = {
  source: {
    id: "CKV2_GCP_19",
    name: "Ensure GCP Kubernetes engine clusters have 'alpha cluster' feature disabled",
    file: "checkov/terraform/checks/graph_checks/gcp/GCPdisableAlphaClusterFeatureInKubernetesEngineClusters.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/gcp/GCPdisableAlphaClusterFeatureInKubernetesEngineClusters.yaml",
  },
  description: describeRule({
    key: "gcp/checkov-ckv2-gcp-19",
    cloud: "gcp",
    types: { enable_kubernetes_alpha: "bool" },
    require: { attr: "enable_kubernetes_alpha", op: "not_equals", value: true },
    faces: {
      terraform: {
        id: "checkov:CKV2_GCP_19",
        description: "Ensure GCP Kubernetes engine clusters have 'alpha cluster' feature disabled",
        level: "warning",
        resources: [
          {
            type: "google_container_cluster",
            attrs: { enable_kubernetes_alpha: "enable_kubernetes_alpha" },
          },
        ],
        message: "does not meet Checkov CKV2_GCP_19, \"Ensure GCP Kubernetes engine clusters have 'alpha cluster' feature disabled\".",
        notDetermined: "checkov:CKV2_GCP_19 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_GCP_19, \"Ensure GCP Kubernetes engine clusters have 'alpha cluster' feature disabled\".",
          notDetermined: "so checkov:CKV2_GCP_19 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure GCP Kubernetes engine clusters have 'alpha cluster' feature disabled",
          remediation: "Change the resource so it meets Checkov CKV2_GCP_19. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
