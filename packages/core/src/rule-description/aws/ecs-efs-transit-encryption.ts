/**
 * An EFS volume of an ECS task definition without transit encryption: WAW032
 * (CloudFormation). "If this parameter is omitted, the default value of
 * `DISABLED` is used", so a volume with an `EFSVolumeConfiguration` passes
 * only with `TransitEncryption: ENABLED`, as TF215 judges it in Terraform
 * (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-ecs-taskdefinition-efsvolumeconfiguration.html
 * The message names a volume by its name, or by its place in `Volumes` when
 * the name is not a literal string.
 */
import { describeRule, type MessageArgs } from "../../rule-description";

const volumeName = (m: MessageArgs): string => {
  const name = m.value("name");
  return typeof name === "string" ? `"${name}"` : `${m.index}`;
};

export const ecsEfsTransitEncryption = describeRule({
  key: "aws/ecs-efs-transit-encryption",
  cloud: "aws",
  each: "volumes",
  when: { attr: "efs", op: "is_not_empty" },
  require: { attr: "transitEncryption", op: "equals", value: "ENABLED" },
  faces: {
    cloudformation: {
      id: "WAW032",
      description: "EFS volume on Fargate task has transit encryption disabled",
      level: "warning",
      resources: [
        {
          type: "AWS::ECS::TaskDefinition",
          attrs: {
            volumes: {
              list: "Volumes",
              attrs: { efs: "EFSVolumeConfiguration", transitEncryption: "EFSVolumeConfiguration.TransitEncryption", name: "Name" },
            },
          },
        },
      ],
      unknown: "pass",
      message: (m) =>
        `EFS volume ${volumeName(m)} in task "${m.name}" has transit encryption disabled${m.present?.("transitEncryption") ? "" : " (an omitted TransitEncryption is DISABLED)"} — set TransitEncryption: ENABLED to protect data in transit`,
    },
  },
});
