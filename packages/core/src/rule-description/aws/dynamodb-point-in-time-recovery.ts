/**
 * A DynamoDB table without point-in-time recovery: WAW027 (CloudFormation,
 * info) and TF203 (Terraform, aws set, warning: a Terraform rule is a warning
 * or an error). An unset block reads as `enabled = false`, as the provider
 * documents:
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/dynamodb_table#point_in_time_recovery
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const dynamodbPointInTimeRecovery = describeRule({
  key: "aws/dynamodb-point-in-time-recovery",
  cloud: "aws",
  types: { pitr: "bool" },
  require: { attr: "pitr", op: "equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW027",
      description: "DynamoDB table does not have point-in-time recovery enabled",
      level: "info",
      resources: [{ type: "AWS::DynamoDB::Table", attrs: { pitr: "PointInTimeRecoverySpecification.PointInTimeRecoveryEnabled" } }],
      unknown: "fail",
      message: 'DynamoDB table "{name}" does not have point-in-time recovery enabled — consider enabling for data protection',
    },
    terraform: {
      id: "TF203",
      description: "DynamoDB table has no point-in-time recovery",
      level: "warning",
      resources: [{ type: "aws_dynamodb_table", attrs: { pitr: "point_in_time_recovery.enabled" }, defaults: { pitr: false } }],
      message: "does not enable point-in-time recovery. Add `point_in_time_recovery { enabled = true }` so the table can be restored to any second of the last 35 days.",
      notDetermined: "TF203 does not evaluate expressions, so it cannot tell whether this table has point-in-time recovery.",
      plan: {
        message: "plans no point-in-time recovery. Set `point_in_time_recovery { enabled = true }`.",
        notDetermined: "so TF203 cannot tell whether the table has point-in-time recovery. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "DynamoDB table has no point-in-time recovery",
        remediation: "Add `point_in_time_recovery { enabled = true }` to the table.",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
