/**
 * checkov:CKV2_AWS_55: Ensure AWS EMR cluster is configured with security configuration
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/EMRClusterHasSecurityConfiguration.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_55: CheckovRule = {
  source: {
    id: "CKV2_AWS_55",
    name: "Ensure AWS EMR cluster is configured with security configuration",
    file: "checkov/terraform/checks/graph_checks/aws/EMRClusterHasSecurityConfiguration.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/EMRClusterHasSecurityConfiguration.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-55",
    cloud: "aws",
    require: { attr: "security_configuration", op: "exists" },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_55",
        description: "Ensure AWS EMR cluster is configured with security configuration",
        level: "warning",
        resources: [
          {
            type: "aws_emr_cluster",
            attrs: { security_configuration: "security_configuration" },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_55, \"Ensure AWS EMR cluster is configured with security configuration\".",
        notDetermined: "checkov:CKV2_AWS_55 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_55, \"Ensure AWS EMR cluster is configured with security configuration\".",
          notDetermined: "so checkov:CKV2_AWS_55 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS EMR cluster is configured with security configuration",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_55. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
