/**
 * checkov:CKV2_AWS_54: Ensure AWS CloudFront distribution is using secure SSL protocols for HTTPS communication
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/CloudFrontUsesSecureProtocolsForHTTPS.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_54: CheckovRule = {
  source: {
    id: "CKV2_AWS_54",
    name: "Ensure AWS CloudFront distribution is using secure SSL protocols for HTTPS communication",
    file: "checkov/terraform/checks/graph_checks/aws/CloudFrontUsesSecureProtocolsForHTTPS.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/CloudFrontUsesSecureProtocolsForHTTPS.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-54",
    cloud: "aws",
    require: {
      every: "origin.*",
      where: {
        any: [
          { attr: "origin.*.custom_origin_config.origin_ssl_protocols", op: "not_exists" },
          {
            attr: "origin.*.custom_origin_config.origin_ssl_protocols",
            op: "not_contains",
            value: "SSLv3",
          },
        ],
      },
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_54",
        description: "Ensure AWS CloudFront distribution is using secure SSL protocols for HTTPS communication",
        level: "warning",
        resources: [
          {
            type: "aws_cloudfront_distribution",
            attrs: {
              "origin.*": {
                list: "origin",
                attrs: {
                  "origin.*.custom_origin_config.origin_ssl_protocols": "custom_origin_config.origin_ssl_protocols",
                },
              },
            },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_54, \"Ensure AWS CloudFront distribution is using secure SSL protocols for HTTPS communication\".",
        notDetermined: "checkov:CKV2_AWS_54 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_54, \"Ensure AWS CloudFront distribution is using secure SSL protocols for HTTPS communication\".",
          notDetermined: "so checkov:CKV2_AWS_54 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS CloudFront distribution is using secure SSL protocols for HTTPS communication",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_54. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
