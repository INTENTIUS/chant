/**
 * checkov:CKV2_AWS_73: Ensure AWS SQS uses CMK not AWS default keys for encryption
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/SQSEncryptionCMK.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_73: CheckovRule = {
  source: {
    id: "CKV2_AWS_73",
    name: "Ensure AWS SQS uses CMK not AWS default keys for encryption",
    file: "checkov/terraform/checks/graph_checks/aws/SQSEncryptionCMK.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/SQSEncryptionCMK.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-73",
    cloud: "aws",
    types: { kms_master_key_id: "string" },
    require: {
      any: [
        { attr: "kms_master_key_id", op: "not_exists" },
        { attr: "kms_master_key_id", op: "not_equals", value: "alias/aws/sqs" },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_73",
        description: "Ensure AWS SQS uses CMK not AWS default keys for encryption",
        level: "warning",
        resources: [{ type: "aws_sqs_queue", attrs: { kms_master_key_id: "kms_master_key_id" } }],
        message: "does not meet Checkov CKV2_AWS_73, \"Ensure AWS SQS uses CMK not AWS default keys for encryption\".",
        notDetermined: "checkov:CKV2_AWS_73 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_73, \"Ensure AWS SQS uses CMK not AWS default keys for encryption\".",
          notDetermined: "so checkov:CKV2_AWS_73 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS SQS uses CMK not AWS default keys for encryption",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_73. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
