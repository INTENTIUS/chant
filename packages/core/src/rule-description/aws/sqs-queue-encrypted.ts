/**
 * An SQS queue that turns server-side encryption off: WAW026
 * (CloudFormation). "When `SqsManagedSseEnabled` is not defined, `SSE-SQS`
 * encryption is enabled by default", so only `SqsManagedSseEnabled: false`
 * with no `KmsMasterKeyId` stores messages unencrypted (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-sqs-queue.html
 * The hand-written TF035 judges the same condition in Terraform; this
 * description carries the CloudFormation face only.
 */
import { describeRule } from "../../rule-description";

export const sqsQueueEncrypted = describeRule({
  key: "aws/sqs-queue-encrypted",
  cloud: "aws",
  // CloudFormation takes a Boolean as `false` or as the string "false".
  require: { any: [{ attr: "managedSse", op: "not_within", value: [false, "false"] }, { attr: "kmsMasterKeyId", op: "is_not_empty" }] },
  faces: {
    cloudformation: {
      id: "WAW026",
      description: "SQS queue turns server-side encryption off — remove SqsManagedSseEnabled: false or set KmsMasterKeyId",
      level: "warning",
      resources: [{ type: "AWS::SQS::Queue", attrs: { managedSse: "SqsManagedSseEnabled", kmsMasterKeyId: "KmsMasterKeyId" } }],
      unknown: "pass",
      message: 'SQS queue "{name}" sets SqsManagedSseEnabled: false and no KmsMasterKeyId, so its messages are stored unencrypted — remove the setting (SSE-SQS is the default), set it to true, or set KmsMasterKeyId',
    },
  },
});
