/**
 * checkov:CKV2_AWS_48: Ensure AWS Config must record all possible resources
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/ConfigRecorderRecordsAllGlobalResources.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_48: CheckovRule = {
  source: {
    id: "CKV2_AWS_48",
    name: "Ensure AWS Config must record all possible resources",
    file: "checkov/terraform/checks/graph_checks/aws/ConfigRecorderRecordsAllGlobalResources.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/ConfigRecorderRecordsAllGlobalResources.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-48",
    cloud: "aws",
    types: { "recording_group.include_global_resource_types": "bool" },
    require: {
      attr: "recording_group.include_global_resource_types",
      op: "equals",
      value: true,
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_48",
        description: "Ensure AWS Config must record all possible resources",
        level: "warning",
        resources: [
          {
            type: "aws_config_configuration_recorder",
            attrs: {
              "recording_group.include_global_resource_types": "recording_group.include_global_resource_types",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_48, \"Ensure AWS Config must record all possible resources\".",
        notDetermined: "checkov:CKV2_AWS_48 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_48, \"Ensure AWS Config must record all possible resources\".",
          notDetermined: "so checkov:CKV2_AWS_48 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "best-practice",
          title: "Ensure AWS Config must record all possible resources",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_48. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
