/**
 * checkov:CKV2_AWS_42: Ensure AWS CloudFront distribution uses custom SSL certificate
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/CloudFrontHasCustomSSLCertificate.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_42: CheckovRule = {
  source: {
    id: "CKV2_AWS_42",
    name: "Ensure AWS CloudFront distribution uses custom SSL certificate",
    file: "checkov/terraform/checks/graph_checks/aws/CloudFrontHasCustomSSLCertificate.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/CloudFrontHasCustomSSLCertificate.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-42",
    cloud: "aws",
    require: {
      any: [
        { attr: "viewer_certificate.iam_certificate_id", op: "exists" },
        { attr: "viewer_certificate.acm_certificate_arn", op: "exists" },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_42",
        description: "Ensure AWS CloudFront distribution uses custom SSL certificate",
        level: "warning",
        resources: [
          {
            type: "aws_cloudfront_distribution",
            attrs: {
              "viewer_certificate.iam_certificate_id": "viewer_certificate.iam_certificate_id",
              "viewer_certificate.acm_certificate_arn": "viewer_certificate.acm_certificate_arn",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_42, \"Ensure AWS CloudFront distribution uses custom SSL certificate\".",
        notDetermined: "checkov:CKV2_AWS_42 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_42, \"Ensure AWS CloudFront distribution uses custom SSL certificate\".",
          notDetermined: "so checkov:CKV2_AWS_42 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS CloudFront distribution uses custom SSL certificate",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_42. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
