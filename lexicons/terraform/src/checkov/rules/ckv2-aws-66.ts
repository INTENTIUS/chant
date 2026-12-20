/**
 * checkov:CKV2_AWS_66: Ensure MWAA environment is not publicly accessible
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/AWS_private_MWAA_environment.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_66: CheckovRule = {
  source: {
    id: "CKV2_AWS_66",
    name: "Ensure MWAA environment is not publicly accessible",
    file: "checkov/terraform/checks/graph_checks/aws/AWS_private_MWAA_environment.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/AWS_private_MWAA_environment.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-66",
    cloud: "aws",
    types: { webserver_access_mode: "string" },
    require: {
      any: [
        { attr: "webserver_access_mode", op: "not_exists" },
        { attr: "webserver_access_mode", op: "equals", value: "PRIVATE_ONLY" },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_66",
        description: "Ensure MWAA environment is not publicly accessible",
        level: "warning",
        resources: [
          {
            type: "aws_mwaa_environment",
            attrs: { webserver_access_mode: "webserver_access_mode" },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_66, \"Ensure MWAA environment is not publicly accessible\".",
        notDetermined: "checkov:CKV2_AWS_66 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_66, \"Ensure MWAA environment is not publicly accessible\".",
          notDetermined: "so checkov:CKV2_AWS_66 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure MWAA environment is not publicly accessible",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_66. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
