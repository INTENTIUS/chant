/**
 * A Transit Gateway route that drops traffic: WAW064 (CloudFormation) and
 * TF209 (Terraform, aws set). Only a literal `true` fails; unset is `false` in
 * both formats:
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ec2_transit_gateway_route#blackhole
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const tgwBlackholeRoute = describeRule({
  key: "aws/tgw-blackhole-route",
  cloud: "aws",
  types: { blackhole: "bool" },
  require: { attr: "blackhole", op: "not_equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW064",
      description: "Transit Gateway route table declares a Blackhole route — confirm the traffic drop is intentional, not an accident",
      level: "warning",
      resources: [{ type: "AWS::EC2::TransitGatewayRoute", attrs: { blackhole: "Blackhole", cidr: "DestinationCidrBlock" } }],
      unknown: "pass",
      message: (m) =>
        `TransitGatewayRoute "${m.name}" declares Blackhole: true for destination ${typeof m.value("cidr") === "string" ? m.value("cidr") : "(unknown destination)"} — traffic matching this route is silently dropped; confirm this is intentional`,
    },
    terraform: {
      id: "TF209",
      description: "Transit Gateway route drops traffic",
      level: "warning",
      resources: [{ type: "aws_ec2_transit_gateway_route", attrs: { blackhole: "blackhole", cidr: "destination_cidr_block" }, defaults: { blackhole: false } }],
      message: "sets `blackhole = true`, so traffic matching this route is silently dropped. Confirm that is intended.",
      notDetermined: "TF209 does not evaluate expressions, so it cannot tell whether this route drops traffic.",
      plan: {
        message: "plans `blackhole = true`, so traffic matching this route is silently dropped. Confirm that is intended.",
        notDetermined: "so TF209 cannot tell whether the route drops traffic. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "Transit Gateway route drops traffic",
        remediation: "Remove `blackhole = true` unless dropping the traffic is intended.",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
