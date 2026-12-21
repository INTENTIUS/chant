/**
 * WAW022: Lambda Not in VPC
 *
 * Flags Lambda functions whose VpcConfig names no subnets (absent, `{}`, or
 * an empty `SubnetIds`).
 *
 * The condition is the rule description `lambdaVpcConfig`
 * (packages/core/src/rule-description/aws/lambda-vpc-config.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { lambdaVpcConfig } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkLambdaVpc = cloudFormationCheck(lambdaVpcConfig, "WAW022");

export const waw022: PostSynthCheck = {
  id: "WAW022",
  description: "Lambda function is not configured with a VPC — consider adding VpcConfig for network isolation",
  check: checkLambdaVpc,
};
