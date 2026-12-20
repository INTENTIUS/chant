/**
 * WAW061: Subnet CIDR Not Contained In VPC CIDR
 *
 * A subnet's CidrBlock must fall entirely inside its VPC's CidrBlock.
 * CloudFormation accepts the template and only fails the `AWS::EC2::Subnet`
 * resource at deploy time, after the rest of the stack may have started
 * rolling out. Stays quiet whenever the template can't prove it: intrinsic
 * CIDR blocks, IPv6, a VpcId that isn't a reference to one declared
 * AWS::EC2::VPC. The condition is the rule description `subnetCidrInVpc`
 * (packages/core/src/rule-description/aws/subnet-cidr-in-vpc.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { subnetCidrInVpc } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkSubnetCidrContainment = cloudFormationCheck(subnetCidrInVpc, "WAW061");

export const waw061: PostSynthCheck = {
  id: "WAW061",
  description: "Subnet CidrBlock falls outside its VPC's CidrBlock — fails at deploy time",
  check: checkSubnetCidrContainment,
};
