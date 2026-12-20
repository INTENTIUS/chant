/**
 * checkov:CKV2_AWS_59: Ensure ElasticSearch/OpenSearch has dedicated master node enabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/ElasticSearchDedicatedMasterEnabled.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_59: CheckovRule = {
  source: {
    id: "CKV2_AWS_59",
    name: "Ensure ElasticSearch/OpenSearch has dedicated master node enabled",
    file: "checkov/terraform/checks/graph_checks/aws/ElasticSearchDedicatedMasterEnabled.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/ElasticSearchDedicatedMasterEnabled.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-59",
    cloud: "aws",
    types: { "cluster_config.dedicated_master_enabled": "bool" },
    require: { attr: "cluster_config.dedicated_master_enabled", op: "equals", value: true },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_59",
        description: "Ensure ElasticSearch/OpenSearch has dedicated master node enabled",
        level: "warning",
        resources: [
          {
            type: "aws_elasticsearch_domain",
            attrs: {
              "cluster_config.dedicated_master_enabled": "cluster_config.dedicated_master_enabled",
            },
          },
          {
            type: "aws_opensearch_domain",
            attrs: {
              "cluster_config.dedicated_master_enabled": "cluster_config.dedicated_master_enabled",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_59, \"Ensure ElasticSearch/OpenSearch has dedicated master node enabled\".",
        notDetermined: "checkov:CKV2_AWS_59 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_59, \"Ensure ElasticSearch/OpenSearch has dedicated master node enabled\".",
          notDetermined: "so checkov:CKV2_AWS_59 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure ElasticSearch/OpenSearch has dedicated master node enabled",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_59. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
