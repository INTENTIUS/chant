/**
 * A Lambda function with no VPC configuration: WAW022 (CloudFormation) and
 * TF202 (Terraform, aws set).
 *
 * Both faces read the subnets: a function is attached to a VPC only when its
 * configuration names subnets, and empty lists detach it, so `VpcConfig: {}`
 * or `SubnetIds: []` leaves it outside (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-lambda-function-vpcconfig.html
 * https://docs.aws.amazon.com/lambda/latest/dg/configuration-vpc.html
 * The Terraform face reads `vpc_config.subnet_ids`, which the provider
 * requires inside the block:
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function#vpc_config
 * A plan holds an absent block as an empty list, so the block itself would
 * read as present.
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const lambdaVpcConfig = describeRule({
  key: "aws/lambda-vpc-config",
  cloud: "aws",
  require: { attr: "subnets", op: "is_not_empty" },
  faces: {
    cloudformation: {
      id: "WAW022",
      description: "Lambda function is not configured with a VPC — consider adding VpcConfig for network isolation",
      level: "warning",
      resources: [{ type: "AWS::Lambda::Function", attrs: { subnets: "VpcConfig.SubnetIds" } }],
      unknown: "pass",
      message: 'Lambda function "{name}" is not configured with a VPC (no VpcConfig.SubnetIds) — consider adding VpcConfig for network isolation',
    },
    terraform: {
      id: "TF202",
      description: "Lambda function is not attached to a VPC",
      level: "warning",
      resources: [{ type: "aws_lambda_function", attrs: { subnets: "vpc_config.subnet_ids" } }],
      message: "has no `vpc_config` block, so the function runs outside your VPC. Add one with `subnet_ids` and `security_group_ids` to give it network isolation.",
      notDetermined: "TF202 does not evaluate expressions, so it cannot tell whether this function is attached to a VPC.",
      plan: {
        message: "plans no `vpc_config`, so the function runs outside your VPC. Add one with `subnet_ids` and `security_group_ids`.",
        notDetermined: "so TF202 cannot tell whether the function is attached to a VPC. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "Lambda function is not attached to a VPC",
        remediation: "Add a `vpc_config` block with `subnet_ids` and `security_group_ids`, if the function needs network isolation or private resources.",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
