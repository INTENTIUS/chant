/**
 * An EFS volume of an ECS task definition with transit encryption turned
 * off: WAW032 (CloudFormation). Only a literal `DISABLED` fails. The message
 * names the volume as the hand-written check did, `[object Object]` for an
 * intrinsic name included (#5680).
 */
import { describeRule } from "../../rule-description";

export const ecsEfsTransitEncryption = describeRule({
  key: "aws/ecs-efs-transit-encryption",
  cloud: "aws",
  each: "volumes",
  require: { attr: "transitEncryption", op: "not_equals", value: "DISABLED" },
  faces: {
    cloudformation: {
      id: "WAW032",
      description: "EFS volume on Fargate task has transit encryption disabled",
      level: "warning",
      resources: [
        {
          type: "AWS::ECS::TaskDefinition",
          attrs: { volumes: { list: "Volumes", attrs: { transitEncryption: "EFSVolumeConfiguration.TransitEncryption", name: "Name" } } },
        },
      ],
      unknown: "pass",
      message: (m) => {
        // A value prints as itself (null as "unnamed"); an intrinsic, set but not a value, prints as an object does.
        const value = m.value("name");
        const name = value !== undefined ? (value ?? "unnamed") : m.present?.("name") ? String({}) : "unnamed";
        return `EFS volume "${name}" in task "${m.name}" has transit encryption disabled — set TransitEncryption: ENABLED to protect data in transit`;
      },
    },
  },
});
