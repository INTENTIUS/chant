import { Composite, mergeDefaults } from "@intentius/chant/composite";
import type { Value } from "@intentius/chant/types";
import { EventRule, EventRule_Target, Permission } from "../generated";
import { LambdaFunction, type LambdaFunctionProps } from "./lambda-function";

export interface ScheduledLambdaProps extends LambdaFunctionProps {
  /** `Value<string>`: a name is routinely built with `Sub`/`Ref` (#1366). */
  ruleName?: Value<string>;
  schedule: string;
  enabled?: boolean;
  defaults?: LambdaFunctionProps["defaults"] & {
    rule?: Partial<ConstructorParameters<typeof EventRule>[0]>;
    permission?: Partial<ConstructorParameters<typeof Permission>[0]>;
  };
}

/** A Lambda function run on a schedule by an EventBridge rule. */
export const LambdaScheduled = Composite((props: ScheduledLambdaProps) => {
  const { defaults } = props;
  const { role, func } = LambdaFunction(props);

  const rule = new EventRule(mergeDefaults({
    Name: props.ruleName,
    ScheduleExpression: props.schedule,
    State: (props.enabled ?? true) ? "ENABLED" : "DISABLED",
    Targets: [
      new EventRule_Target({
        Arn: func.Arn,
        Id: "Target0",
      }),
    ],
  }, defaults?.rule));

  const permission = new Permission(mergeDefaults({
    FunctionName: func.Arn,
    Action: "lambda:InvokeFunction",
    Principal: "events.amazonaws.com",
    SourceArn: rule.Arn,
  }, defaults?.permission));

  return { role, func, rule, permission };
}, "LambdaScheduled");

/** @deprecated Use `LambdaScheduled` instead */
export const ScheduledLambda = LambdaScheduled;
