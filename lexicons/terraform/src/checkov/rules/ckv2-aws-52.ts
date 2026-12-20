/**
 * checkov:CKV2_AWS_52: Ensure AWS ElasticSearch/OpenSearch Fine-grained access control is enabled
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/OpenSearchDomainHasFineGrainedControl.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_52: CheckovRule = {
  source: {
    id: "CKV2_AWS_52",
    name: "Ensure AWS ElasticSearch/OpenSearch Fine-grained access control is enabled",
    file: "checkov/terraform/checks/graph_checks/aws/OpenSearchDomainHasFineGrainedControl.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/OpenSearchDomainHasFineGrainedControl.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-52",
    cloud: "aws",
    types: {
      "advanced_security_options.internal_user_database_enabled": "bool",
      "advanced_security_options.enabled": "bool",
    },
    require: {
      any: [
        {
          attr: "advanced_security_options.internal_user_database_enabled",
          op: "equals",
          value: true,
        },
        { attr: "advanced_security_options.enabled", op: "equals", value: true },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_52",
        description: "Ensure AWS ElasticSearch/OpenSearch Fine-grained access control is enabled",
        level: "warning",
        resources: [
          {
            type: "aws_elasticsearch_domain",
            attrs: {
              "advanced_security_options.internal_user_database_enabled": "advanced_security_options.internal_user_database_enabled",
              "advanced_security_options.enabled": "advanced_security_options.enabled",
            },
          },
          {
            type: "aws_opensearch_domain",
            attrs: {
              "advanced_security_options.internal_user_database_enabled": "advanced_security_options.internal_user_database_enabled",
              "advanced_security_options.enabled": "advanced_security_options.enabled",
            },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_52, \"Ensure AWS ElasticSearch/OpenSearch Fine-grained access control is enabled\".",
        notDetermined: "checkov:CKV2_AWS_52 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_52, \"Ensure AWS ElasticSearch/OpenSearch Fine-grained access control is enabled\".",
          notDetermined: "so checkov:CKV2_AWS_52 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS ElasticSearch/OpenSearch Fine-grained access control is enabled",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_52. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
