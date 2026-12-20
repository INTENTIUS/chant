/**
 * An ECS container that runs privileged: WAW047 (CloudFormation). Terraform
 * holds the containers in a JSON string (`container_definitions`), which a
 * description does not read, so this description carries the CloudFormation
 * face only.
 */
import { describeRule } from "../../rule-description";

export const ecsContainerPrivileged = describeRule({
  key: "aws/ecs-container-privileged",
  cloud: "aws",
  each: "containers",
  require: { attr: "privileged", op: "not_equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW047",
      description: "ECS container runs privileged — drop elevated host access",
      level: "error",
      resources: [
        {
          type: "AWS::ECS::TaskDefinition",
          attrs: { containers: { list: "ContainerDefinitions", attrs: { privileged: "Privileged", name: "Name" } } },
        },
      ],
      unknown: "pass",
      message: (m) =>
        `TaskDefinition "${m.name}" container "${typeof m.value("name") === "string" ? m.value("name") : "<unnamed>"}" runs with Privileged: true — drop elevated host access`,
    },
  },
});
