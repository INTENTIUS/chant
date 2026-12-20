/**
 * checkov:CKV2_GCP_10: Ensure GCP Cloud Function HTTP trigger is secured
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/gcp/CloudFunctionSecureHTTPTrigger.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_GCP_10: CheckovRule = {
  source: {
    id: "CKV2_GCP_10",
    name: "Ensure GCP Cloud Function HTTP trigger is secured",
    file: "checkov/terraform/checks/graph_checks/gcp/CloudFunctionSecureHTTPTrigger.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/gcp/CloudFunctionSecureHTTPTrigger.yaml",
  },
  description: describeRule({
    key: "gcp/checkov-ckv2-gcp-10",
    cloud: "gcp",
    types: { trigger_http: "bool", https_trigger_security_level: "string" },
    require: {
      any: [
        { attr: "trigger_http", op: "not_equals", value: true },
        { attr: "https_trigger_security_level", op: "equals", value: "SECURE_ALWAYS" },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_GCP_10",
        description: "Ensure GCP Cloud Function HTTP trigger is secured",
        level: "warning",
        resources: [
          {
            type: "google_cloudfunctions_function",
            attrs: {
              trigger_http: "trigger_http",
              https_trigger_security_level: "https_trigger_security_level",
            },
          },
        ],
        message: "does not meet Checkov CKV2_GCP_10, \"Ensure GCP Cloud Function HTTP trigger is secured\".",
        notDetermined: "checkov:CKV2_GCP_10 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_GCP_10, \"Ensure GCP Cloud Function HTTP trigger is secured\".",
          notDetermined: "so checkov:CKV2_GCP_10 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure GCP Cloud Function HTTP trigger is secured",
          remediation: "Change the resource so it meets Checkov CKV2_GCP_10. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
