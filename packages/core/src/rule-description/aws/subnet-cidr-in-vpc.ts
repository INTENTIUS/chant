/**
 * A subnet whose CIDR block is not inside its VPC's: WAW061 (CloudFormation).
 *
 * A subnet with a literal `CidrBlock` whose `VpcId` refers to one resource,
 * an `AWS::EC2::VPC` with a literal `CidrBlock`, fails when both are IPv4
 * blocks and the subnet's is not inside the VPC's. Anything the template does
 * not settle passes: an intrinsic, IPv6, a `VpcId` naming more than one
 * resource or none in the template.
 */
import { describeRule } from "../../rule-description";

export const subnetCidrInVpc = describeRule({
  key: "aws/subnet-cidr-in-vpc",
  cloud: "aws",
  when: { attr: "subnetCidr", op: "is_type", value: "string" },
  require: { none: "vpc", where: { attr: "vpcCidr", op: "cidr_not_contains", to: "subnetCidr" } },
  faces: {
    cloudformation: {
      id: "WAW061",
      description: "Subnet CidrBlock falls outside its VPC's CidrBlock — fails at deploy time",
      level: "error",
      resources: [
        {
          type: "AWS::EC2::Subnet",
          attrs: {
            subnetCidr: "CidrBlock",
            vpcId: "VpcId",
            vpc: { related: ["AWS::EC2::VPC"], by: { refersTo: "vpcId", unique: true }, attrs: { vpcCidr: "CidrBlock" } },
          },
        },
      ],
      unknown: "pass",
      message: (m) => {
        const vpc = m.related!("vpc")[0]!;
        return `Subnet "${m.name}" CidrBlock ${m.value("subnetCidr")} is not contained within VPC "${vpc.name}"'s CidrBlock ${vpc.value("vpcCidr")} — CloudFormation rejects this at deploy time`;
      },
    },
  },
});
