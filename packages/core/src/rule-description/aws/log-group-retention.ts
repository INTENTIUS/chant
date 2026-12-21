/**
 * A log group with no retention: WAW055 (CloudFormation). "To set a log group
 * so that its log events do not expire, do not specify this property."
 * `RetentionInDays` takes no `0` in CloudFormation, so unset is the one way to
 * keep events forever. A `DELIVERY` log group is not judged: its retention is
 * fixed at two days and cannot be changed, as TF221 has it for Terraform
 * (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-logs-loggroup.html
 * https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/CloudWatch_Logs_Log_Classes.html
 * Terraform's `retention_in_days = 0` also means "never expire", so TF221 is
 * its own description in the terraform lexicon.
 */
import { describeRule } from "../../rule-description";

export const logGroupRetention = describeRule({
  key: "aws/log-group-retention",
  cloud: "aws",
  when: { attr: "class", op: "not_equals", value: "DELIVERY" },
  require: { attr: "retention", op: "exists" },
  faces: {
    cloudformation: {
      id: "WAW055",
      description: "CloudWatch Logs log group has no retention period set",
      level: "warning",
      resources: [{ type: "AWS::Logs::LogGroup", attrs: { retention: "RetentionInDays", class: "LogGroupClass" } }],
      unknown: "pass",
      message: 'Log group "{name}" has no RetentionInDays set — logs are kept forever by default; set an explicit retention period',
    },
  },
});
