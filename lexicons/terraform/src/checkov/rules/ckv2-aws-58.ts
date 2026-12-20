/**
 * checkov:CKV2_AWS_58: Ensure AWS Neptune cluster deletion protection is enabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/NeptuneDeletionProtectionEnabled.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_58: CheckovRule = {
  source: {
    id: "CKV2_AWS_58",
    name: "Ensure AWS Neptune cluster deletion protection is enabled",
    file: "checkov/terraform/checks/graph_checks/aws/NeptuneDeletionProtectionEnabled.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/NeptuneDeletionProtectionEnabled.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-58",
    cloud: "aws",
    types: { deletion_protection: "bool" },
    require: { attr: "deletion_protection", op: "equals", value: true },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_58",
        description: "Ensure AWS Neptune cluster deletion protection is enabled",
        level: "warning",
        resources: [
          {
            type: "aws_neptune_cluster",
            attrs: { deletion_protection: "deletion_protection" },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_58, \"Ensure AWS Neptune cluster deletion protection is enabled\".",
        notDetermined: "checkov:CKV2_AWS_58 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_58, \"Ensure AWS Neptune cluster deletion protection is enabled\".",
          notDetermined: "so checkov:CKV2_AWS_58 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS Neptune cluster deletion protection is enabled",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_58. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
