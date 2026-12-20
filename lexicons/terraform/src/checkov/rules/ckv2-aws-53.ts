/**
 * checkov:CKV2_AWS_53: Ensure AWS API gateway request is validated
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/APIGatewayRequestParameterValidationEnabled.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_53: CheckovRule = {
  source: {
    id: "CKV2_AWS_53",
    name: "Ensure AWS API gateway request is validated",
    file: "checkov/terraform/checks/graph_checks/aws/APIGatewayRequestParameterValidationEnabled.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/APIGatewayRequestParameterValidationEnabled.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-53",
    cloud: "aws",
    require: { attr: "request_validator_id", op: "exists" },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_53",
        description: "Ensure AWS API gateway request is validated",
        level: "warning",
        resources: [
          {
            type: "aws_api_gateway_method",
            attrs: { request_validator_id: "request_validator_id" },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_53, \"Ensure AWS API gateway request is validated\".",
        notDetermined: "checkov:CKV2_AWS_53 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_53, \"Ensure AWS API gateway request is validated\".",
          notDetermined: "so checkov:CKV2_AWS_53 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS API gateway request is validated",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_53. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
