/**
 * checkov:CKV2_AWS_65: Ensure access control lists for S3 buckets are disabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/AWSdisableS3ACL.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_65: CheckovRule = {
  source: {
    id: "CKV2_AWS_65",
    name: "Ensure access control lists for S3 buckets are disabled",
    file: "checkov/terraform/checks/graph_checks/aws/AWSdisableS3ACL.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/AWSdisableS3ACL.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-65",
    cloud: "aws",
    types: { "rule.object_ownership": "string" },
    require: { attr: "rule.object_ownership", op: "equals", value: "BucketOwnerEnforced" },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_65",
        description: "Ensure access control lists for S3 buckets are disabled",
        level: "warning",
        resources: [
          {
            type: "aws_s3_bucket_ownership_controls",
            attrs: { "rule.object_ownership": "rule.object_ownership" },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_65, \"Ensure access control lists for S3 buckets are disabled\".",
        notDetermined: "checkov:CKV2_AWS_65 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_65, \"Ensure access control lists for S3 buckets are disabled\".",
          notDetermined: "so checkov:CKV2_AWS_65 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure access control lists for S3 buckets are disabled",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_65. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
