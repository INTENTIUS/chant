/**
 * checkov:CKV2_GCP_3: Ensure that there are only GCP-managed service account keys for each service account
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/gcp/ServiceAccountHasGCPmanagedKey.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_GCP_3: CheckovRule = {
  source: {
    id: "CKV2_GCP_3",
    name: "Ensure that there are only GCP-managed service account keys for each service account",
    file: "checkov/terraform/checks/graph_checks/gcp/ServiceAccountHasGCPmanagedKey.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/gcp/ServiceAccountHasGCPmanagedKey.yaml",
  },
  description: describeRule({
    key: "gcp/checkov-ckv2-gcp-3",
    cloud: "gcp",
    require: { attr: "public_key_data", op: "not_exists" },
    faces: {
      terraform: {
        id: "checkov:CKV2_GCP_3",
        description: "Ensure that there are only GCP-managed service account keys for each service account",
        level: "warning",
        resources: [
          {
            type: "google_service_account_key",
            attrs: { public_key_data: "public_key_data" },
          },
        ],
        message: "does not meet Checkov CKV2_GCP_3, \"Ensure that there are only GCP-managed service account keys for each service account\".",
        notDetermined: "checkov:CKV2_GCP_3 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_GCP_3, \"Ensure that there are only GCP-managed service account keys for each service account\".",
          notDetermined: "so checkov:CKV2_GCP_3 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure that there are only GCP-managed service account keys for each service account",
          remediation: "Change the resource so it meets Checkov CKV2_GCP_3. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
