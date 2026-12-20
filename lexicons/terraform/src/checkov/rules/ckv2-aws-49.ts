/**
 * checkov:CKV2_AWS_49: Ensure AWS Database Migration Service endpoints have SSL configured
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/DMSEndpointHaveSSLConfigured.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_49: CheckovRule = {
  source: {
    id: "CKV2_AWS_49",
    name: "Ensure AWS Database Migration Service endpoints have SSL configured",
    file: "checkov/terraform/checks/graph_checks/aws/DMSEndpointHaveSSLConfigured.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/DMSEndpointHaveSSLConfigured.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-49",
    cloud: "aws",
    types: { endpoint_type: "string", ssl_mode: "string" },
    require: {
      any: [
        {
          all: [
            { attr: "endpoint_type", op: "equals", value: "source" },
            {
              any: [
                { attr: "engine_name", op: "subset", value: ["s3", "azuredb"] },
                { attr: "ssl_mode", op: "not_equals", value: "none" },
              ],
            },
          ],
        },
        {
          all: [
            { attr: "endpoint_type", op: "equals", value: "target" },
            {
              any: [
                {
                  attr: "engine_name",
                  op: "subset",
                  value: ["dynamodb", "kinesis", "neptune", "redshift", "s3", "elasticsearch", "kafka"],
                },
                { attr: "ssl_mode", op: "not_equals", value: "none" },
              ],
            },
          ],
        },
        { attr: "endpoint_type", op: "not_within", value: ["source", "target"] },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_49",
        description: "Ensure AWS Database Migration Service endpoints have SSL configured",
        level: "warning",
        resources: [
          {
            type: "aws_dms_endpoint",
            attrs: {
              endpoint_type: "endpoint_type",
              engine_name: "engine_name",
              ssl_mode: "ssl_mode",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_49, \"Ensure AWS Database Migration Service endpoints have SSL configured\".",
        notDetermined: "checkov:CKV2_AWS_49 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_49, \"Ensure AWS Database Migration Service endpoints have SSL configured\".",
          notDetermined: "so checkov:CKV2_AWS_49 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS Database Migration Service endpoints have SSL configured",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_49. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
