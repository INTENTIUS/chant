/**
 * checkov:CKV2_AWS_44: Ensure AWS route table with VPC peering does not contain routes overly permissive to all traffic
 *
 * Converted from Checkov 3.4.15 (commit cff67cf32c09a4d481a096b2b8e0d3ac8ef04f50),
 * checkov/terraform/checks/graph_checks/aws/VPCPeeringRouteTableOverlyPermissive.yaml.
 * Copyright 2019 Palo Alto Networks. Licensed under the Apache License,
 * Version 2.0: lexicons/terraform/third-party/checkov/LICENSE.
 *
 * This file was changed: scripts/checkov/convert.ts rewrote the YAML policy
 * as a chant rule description. Do not edit it; re-run the converter.
 */
import { describeRule } from "@intentius/chant/rule-description";
import type { CheckovRule } from "../types";

export const CKV2_AWS_44: CheckovRule = {
  source: {
    id: "CKV2_AWS_44",
    name: "Ensure AWS route table with VPC peering does not contain routes overly permissive to all traffic",
    file: "checkov/terraform/checks/graph_checks/aws/VPCPeeringRouteTableOverlyPermissive.yaml",
    url: "https://github.com/bridgecrewio/checkov/blob/3.4.15/checkov/terraform/checks/graph_checks/aws/VPCPeeringRouteTableOverlyPermissive.yaml",
  },
  description: describeRule({
    key: "aws/checkov-ckv2-aws-44",
    cloud: "aws",
    types: {
      "route.*.vpc_peering_connection_id": "string",
      vpc_peering_connection_id: "string",
    },
    require: {
      any: [
        {
          all: [
            { attr: "@resource_type", op: "within", value: ["aws_route_table"] },
            {
              none: "route.*",
              where: { attr: "route.*.vpc_peering_connection_id", op: "exists" },
            },
          ],
        },
        {
          all: [
            { attr: "@resource_type", op: "within", value: ["aws_route_table"] },
            {
              some: "route.*",
              where: {
                all: [
                  { attr: "route.*.vpc_peering_connection_id", op: "exists" },
                  { attr: "route.*.vpc_peering_connection_id", op: "equals", value: "" },
                ],
              },
            },
          ],
        },
        {
          all: [
            {
              all: [
                { attr: "@resource_type", op: "within", value: ["aws_route_table"] },
                {
                  every: "route.*",
                  where: {
                    any: [
                      { attr: "route.*.cidr_block", op: "not_exists" },
                      { attr: "route.*.cidr_block", op: "not_contains", value: "0.0.0.0/0" },
                    ],
                  },
                },
              ],
            },
            {
              all: [
                { attr: "@resource_type", op: "within", value: ["aws_route_table"] },
                {
                  every: "route.*",
                  where: {
                    any: [
                      { attr: "route.*.ipv6_cidr_block", op: "not_exists" },
                      { attr: "route.*.ipv6_cidr_block", op: "not_contains", value: "::/0" },
                    ],
                  },
                },
              ],
            },
          ],
        },
        {
          all: [
            { attr: "@resource_type", op: "within", value: ["aws_route"] },
            { attr: "vpc_peering_connection_id", op: "not_exists" },
          ],
        },
        {
          all: [
            { attr: "@resource_type", op: "within", value: ["aws_route"] },
            { attr: "vpc_peering_connection_id", op: "equals", value: "" },
          ],
        },
        {
          all: [
            {
              all: [
                { attr: "@resource_type", op: "within", value: ["aws_route"] },
                { attr: "destination_cidr_block", op: "not_contains", value: "0.0.0.0/0" },
              ],
            },
            {
              all: [
                { attr: "@resource_type", op: "within", value: ["aws_route"] },
                { attr: "destination_ipv6_cidr_block", op: "not_contains", value: "::/0" },
              ],
            },
          ],
        },
      ],
    },
    faces: {
      terraform: {
        id: "checkov:CKV2_AWS_44",
        description: "Ensure AWS route table with VPC peering does not contain routes overly permissive to all traffic",
        level: "warning",
        resources: [
          {
            type: "aws_route",
            attrs: {
              "route.*": {
                list: "route",
                attrs: {
                  "route.*.vpc_peering_connection_id": "vpc_peering_connection_id",
                  "route.*.cidr_block": "cidr_block",
                  "route.*.ipv6_cidr_block": "ipv6_cidr_block",
                },
              },
              vpc_peering_connection_id: "vpc_peering_connection_id",
              destination_cidr_block: "destination_cidr_block",
              destination_ipv6_cidr_block: "destination_ipv6_cidr_block",
              "@resource_type": "__chant_resource_type__",
            },
            defaults: { "@resource_type": "aws_route" },
          },
          {
            type: "aws_route_table",
            attrs: {
              "route.*": {
                list: "route",
                attrs: {
                  "route.*.vpc_peering_connection_id": "vpc_peering_connection_id",
                  "route.*.cidr_block": "cidr_block",
                  "route.*.ipv6_cidr_block": "ipv6_cidr_block",
                },
              },
              vpc_peering_connection_id: "vpc_peering_connection_id",
              destination_cidr_block: "destination_cidr_block",
              destination_ipv6_cidr_block: "destination_ipv6_cidr_block",
              "@resource_type": "__chant_resource_type__",
            },
            defaults: { "@resource_type": "aws_route_table" },
          },
        ],
        message: "does not meet Checkov CKV2_AWS_44, \"Ensure AWS route table with VPC peering does not contain routes overly permissive to all traffic\".",
        notDetermined: "checkov:CKV2_AWS_44 does not evaluate expressions, so it cannot tell whether this resource meets the policy.",
        plan: {
          message: "does not meet Checkov CKV2_AWS_44, \"Ensure AWS route table with VPC peering does not contain routes overly permissive to all traffic\".",
          notDetermined: "so checkov:CKV2_AWS_44 cannot tell whether the resource meets the policy. Make the value known at plan time.",
        },
        set: "checkov",
        catalog: {
          tier: "report-only",
          category: "security",
          title: "Ensure AWS route table with VPC peering does not contain routes overly permissive to all traffic",
          remediation: "Change the resource so it meets Checkov CKV2_AWS_44. The condition is in the policy linked under lineage.",
          relation: "overlaps",
        },
      },
    },
  }),
};
