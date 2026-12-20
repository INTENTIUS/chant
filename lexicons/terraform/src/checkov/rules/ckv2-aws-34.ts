/**
 * checkov:CKV2_AWS_34: AWS SSM Parameter should be Encrypted
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/AWSSSMParameterShouldBeEncrypted.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_34: CheckovRule = {
  source: {
    id: "CKV2_AWS_34",
    name: "AWS SSM Parameter should be Encrypted",
    file: "checkov/terraform/checks/graph_checks/aws/AWSSSMParameterShouldBeEncrypted.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/AWSSSMParameterShouldBeEncrypted.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-34",
    cloud: "aws",
    types: { type: "string" },
    require: { attr: "type", op: "equals", value: "SecureString" },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_34",
        description: "AWS SSM Parameter should be Encrypted",
        level: "warning",
        resources: [{ type: "aws_ssm_parameter", attrs: { type: "type" } }],
        message: "does not meet Checkov CKV2_AWS_34, \"AWS SSM Parameter should be Encrypted\".",
        notDetermined: "checkov:CKV2_AWS_34 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_34, \"AWS SSM Parameter should be Encrypted\".",
          notDetermined: "so checkov:CKV2_AWS_34 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "AWS SSM Parameter should be Encrypted",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_34. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
