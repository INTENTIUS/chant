/**
 * An RDS instance or cluster without deletion protection: WAW040
 * (CloudFormation). Anything but a literal `true` fails, an unset value
 * included; an intrinsic is not judged. A warning, and an error on the
 * full/production tier (#894).
 */
import { describeRule } from "../../rule-description";

export const rdsDeletionProtection = describeRule({
  key: "aws/rds-deletion-protection",
  cloud: "aws",
  require: { attr: "deletionProtection", op: "equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW040",
      description: "RDS instance or cluster does not have DeletionProtection enabled (full tier)",
      level: "warning",
      fullTierLevel: "error",
      resources: ["AWS::RDS::DBInstance", "AWS::RDS::DBCluster"].map((type) => ({
        type,
        attrs: { deletionProtection: "DeletionProtection" },
        expressionContainersAsAbsent: true,
      })),
      unknown: "pass",
      message: 'RDS resource "{name}" ({type}) does not have DeletionProtection: true — enable it on the full/production tier',
    },
  },
});
