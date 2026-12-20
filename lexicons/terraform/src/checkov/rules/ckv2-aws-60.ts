/**
 * checkov:CKV2_AWS_60: Ensure RDS instance with copy tags to snapshots is enabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/RDSEnableCopyTagsToSnapshot.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_60: CheckovRule = {
  source: {
    id: "CKV2_AWS_60",
    name: "Ensure RDS instance with copy tags to snapshots is enabled",
    file: "checkov/terraform/checks/graph_checks/aws/RDSEnableCopyTagsToSnapshot.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/RDSEnableCopyTagsToSnapshot.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-60",
    cloud: "aws",
    types: { copy_tags_to_snapshot: "bool", engine: "string" },
    require: {
      all: [
        { attr: "copy_tags_to_snapshot", op: "equals", value: true },
        { attr: "copy_tags_to_snapshot", op: "exists" },
        { attr: "engine", op: "not_within", value: ["neptune", "aurora", "docdb"] },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_60",
        description: "Ensure RDS instance with copy tags to snapshots is enabled",
        level: "warning",
        resources: [
          {
            type: "aws_db_instance",
            attrs: { copy_tags_to_snapshot: "copy_tags_to_snapshot", engine: "engine" },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_60, \"Ensure RDS instance with copy tags to snapshots is enabled\".",
        notDetermined: "checkov:CKV2_AWS_60 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_60, \"Ensure RDS instance with copy tags to snapshots is enabled\".",
          notDetermined: "so checkov:CKV2_AWS_60 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure RDS instance with copy tags to snapshots is enabled",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_60. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
