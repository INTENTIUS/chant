/**
 * checkov:CKV2_AWS_50: Ensure AWS ElastiCache Redis cluster with Multi-AZ Automatic Failover feature set to enabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/ElastiCacheRedisConfiguredAutomaticFailOver.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_50: CheckovRule = {
  source: {
    id: "CKV2_AWS_50",
    name: "Ensure AWS ElastiCache Redis cluster with Multi-AZ Automatic Failover feature set to enabled",
    file: "checkov/terraform/checks/graph_checks/aws/ElastiCacheRedisConfiguredAutomaticFailOver.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/ElastiCacheRedisConfiguredAutomaticFailOver.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-50",
    cloud: "aws",
    types: { automatic_failover_enabled: "bool" },
    require: { attr: "automatic_failover_enabled", op: "equals", value: true },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_50",
        description: "Ensure AWS ElastiCache Redis cluster with Multi-AZ Automatic Failover feature set to enabled",
        level: "warning",
        resources: [
          {
            type: "aws_elasticache_replication_group",
            attrs: { automatic_failover_enabled: "automatic_failover_enabled" },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_50, \"Ensure AWS ElastiCache Redis cluster with Multi-AZ Automatic Failover feature set to enabled\".",
        notDetermined: "checkov:CKV2_AWS_50 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_50, \"Ensure AWS ElastiCache Redis cluster with Multi-AZ Automatic Failover feature set to enabled\".",
          notDetermined: "so checkov:CKV2_AWS_50 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "best-practice",
          title: "Ensure AWS ElastiCache Redis cluster with Multi-AZ Automatic Failover feature set to enabled",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_50. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
