/**
 * checkov:CKV2_AWS_74: Ensure AWS Load Balancers use strong ciphers
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/LBWeakCiphers.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_74: CheckovRule = {
  source: {
    id: "CKV2_AWS_74",
    name: "Ensure AWS Load Balancers use strong ciphers",
    file: "checkov/terraform/checks/graph_checks/aws/LBWeakCiphers.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/LBWeakCiphers.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-74",
    cloud: "aws",
    types: { protocol: "string", ssl_policy: "string" },
    require: {
      any: [
        { attr: "protocol", op: "not_within", value: ["HTTPS", "TLS"] },
        {
          all: [
            { attr: "ssl_policy", op: "exists" },
            {
              attr: "ssl_policy",
              op: "not_within",
              value: [
                "ELBSecurityPolicy-2016-08",
                "ELBSecurityPolicy-2015-05",
                "ELBSecurityPolicy-TLS-1-0-2015-04",
                "ELBSecurityPolicy-TLS-1-1-2017-01",
                "ELBSecurityPolicy-2015-03",
                "ELBSecurityPolicy-2015-02",
                "ELBSecurityPolicy-2014-10",
                "ELBSecurityPolicy-Default",
                "ELBSecurityPolicy-2014-01",
              ],
            },
          ],
        },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_74",
        description: "Ensure AWS Load Balancers use strong ciphers",
        level: "warning",
        resources: [
          {
            type: "aws_alb_listener",
            attrs: { protocol: "protocol", ssl_policy: "ssl_policy" },
          },
          {
            type: "aws_lb_listener",
            attrs: { protocol: "protocol", ssl_policy: "ssl_policy" },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_74, \"Ensure AWS Load Balancers use strong ciphers\".",
        notDetermined: "checkov:CKV2_AWS_74 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_74, \"Ensure AWS Load Balancers use strong ciphers\".",
          notDetermined: "so checkov:CKV2_AWS_74 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS Load Balancers use strong ciphers",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_74. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
