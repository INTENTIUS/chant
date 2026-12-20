/**
 * An ECS container with no `LogConfiguration`: WAW048 (CloudFormation). Each
 * container that is an object is judged; only the key's presence counts. A
 * container that is itself an intrinsic has no such key.
 */
import { describeRule } from "../../rule-description";

export const ecsLogConfiguration = describeRule({
  key: "aws/ecs-log-configuration",
  cloud: "aws",
  each: "containers",
  require: { attr: "logConfiguration", op: "exists" },
  faces: {
    cloudformation: {
      id: "WAW048",
      description: "ECS container does not have a LogConfiguration — enable logging for audit trails",
      level: "warning",
      resources: [
        {
          type: "AWS::ECS::TaskDefinition",
          attrs: {
            containers: { list: "ContainerDefinitions", attrs: { logConfiguration: "LogConfiguration", name: "Name" }, objects: true, expressionContainersAsAbsent: true },
          },
        },
      ],
      unknown: "pass",
      message: (m) => {
        const container = m.value("name");
        return `TaskDefinition "${m.name}" container "${typeof container === "string" ? container : "<unnamed>"}" has no LogConfiguration — container output is discarded`;
      },
    },
  },
});
