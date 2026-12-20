/**
 * checkov:CKV2_AWS_43: Ensure S3 Bucket does not allow access to all Authenticated users
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/S3NotAllowAccessToAllAuthenticatedUsers.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_43: CheckovRule = {
  source: {
    id: "CKV2_AWS_43",
    name: "Ensure S3 Bucket does not allow access to all Authenticated users",
    file: "checkov/terraform/checks/graph_checks/aws/S3NotAllowAccessToAllAuthenticatedUsers.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/S3NotAllowAccessToAllAuthenticatedUsers.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-43",
    cloud: "aws",
    types: { "access_control_policy.grant.*.grantee.uri": "string" },
    require: {
      any: [
        {
          some: "access_control_policy.grant.*",
          where: {
            all: [
              { attr: "access_control_policy.grant.*.grantee.uri", op: "exists" },
              {
                attr: "access_control_policy.grant.*.grantee.uri",
                op: "not_equals",
                value: "http://acs.amazonaws.com/groups/global/AuthenticatedUsers",
              },
            ],
          },
        },
        {
          none: "access_control_policy.grant.*",
          where: { attr: "access_control_policy.grant.*.grantee.uri", op: "exists" },
        },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_43",
        description: "Ensure S3 Bucket does not allow access to all Authenticated users",
        level: "warning",
        resources: [
          {
            type: "aws_s3_bucket_acl",
            attrs: {
              "access_control_policy.grant.*": {
                list: "access_control_policy.grant",
                attrs: { "access_control_policy.grant.*.grantee.uri": "grantee.uri" },
              },
            },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_43, \"Ensure S3 Bucket does not allow access to all Authenticated users\".",
        notDetermined: "checkov:CKV2_AWS_43 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_43, \"Ensure S3 Bucket does not allow access to all Authenticated users\".",
          notDetermined: "so checkov:CKV2_AWS_43 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure S3 Bucket does not allow access to all Authenticated users",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_43. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
