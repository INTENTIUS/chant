import { Composite, mergeDefaults } from "@intentius/chant/composite";
import type { Value } from "@intentius/chant/types";
import { Permission } from "../generated";
import { LambdaFunction, type LambdaFunctionProps, type LambdaFunctionResult } from "./lambda-function";

export interface LambdaApiProps extends LambdaFunctionProps {
  /** `Value<string>`: an ARN is routinely built with `Sub` from pseudo-parameters (#1366). */
  sourceArn?: Value<string>;
  defaults?: LambdaFunctionProps["defaults"] & {
    permission?: Partial<ConstructorParameters<typeof Permission>[0]>;
  };
}

export type LambdaApiResult = LambdaFunctionResult & {
  permission: InstanceType<typeof Permission>;
};

/** A Lambda function with an execution role and the permission that lets API Gateway invoke it. */
export const LambdaApi = Composite<LambdaApiProps, LambdaApiResult>((props) => {
  const { defaults } = props;
  const { role, func } = LambdaFunction(props);

  const permission = new Permission(mergeDefaults({
    FunctionName: func.Arn,
    Action: "lambda:InvokeFunction",
    Principal: "apigateway.amazonaws.com",
    SourceArn: props.sourceArn,
  }, defaults?.permission));

  return { role, func, permission };
}, "LambdaApi");
