/**
 * A log group with no retention: WAW055 (CloudFormation). Terraform's
 * `retention_in_days = 0` also means "never expire", a condition this
 * CloudFormation condition (unset only) does not state, so this description
 * carries the CloudFormation face only.
 */
import { describeRule } from "../../rule-description";

export const logGroupRetention = describeRule({
  key: "aws/log-group-retention",
  cloud: "aws",
  require: { attr: "retention", op: "exists" },
  faces: {
    cloudformation: {
      id: "WAW055",
      description: "CloudWatch Logs log group has no retention period set",
      level: "warning",
      resources: [{ type: "AWS::Logs::LogGroup", attrs: { retention: "RetentionInDays" } }],
      unknown: "pass",
      message: 'Log group "{name}" has no RetentionInDays set — logs are kept forever by default; set an explicit retention period',
    },
  },
});
