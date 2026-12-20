/**
 * An SQS queue with neither SQS-managed encryption nor a KMS key: WAW026
 * (CloudFormation). The hand-written TF035 checks a different condition (SQS
 * encrypts new queues by default, so absence is not a finding there), so this
 * description carries the CloudFormation face only.
 */
import { describeRule } from "../../rule-description";

export const sqsQueueEncrypted = describeRule({
  key: "aws/sqs-queue-encrypted",
  cloud: "aws",
  require: { any: [{ attr: "managedSse", op: "equals", value: true }, { attr: "kmsMasterKeyId", op: "exists" }] },
  faces: {
    cloudformation: {
      id: "WAW026",
      description: "SQS queue is not encrypted — enable SqsManagedSseEnabled or set KmsMasterKeyId",
      level: "warning",
      resources: [{ type: "AWS::SQS::Queue", attrs: { managedSse: "SqsManagedSseEnabled", kmsMasterKeyId: "KmsMasterKeyId" } }],
      unknown: "fail",
      message: 'SQS queue "{name}" is not encrypted — enable SqsManagedSseEnabled or set KmsMasterKeyId',
    },
  },
});
