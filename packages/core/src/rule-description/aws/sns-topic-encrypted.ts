/**
 * An SNS topic with no KMS key: WAW025 (CloudFormation). Its Terraform
 * counterpart is the hand-written TF034, which also reads an empty string and
 * variables; this description carries the CloudFormation face only.
 */
import { describeRule } from "../../rule-description";

export const snsTopicEncrypted = describeRule({
  key: "aws/sns-topic-encrypted",
  cloud: "aws",
  require: { attr: "kmsMasterKeyId", op: "exists" },
  faces: {
    cloudformation: {
      id: "WAW025",
      description: "SNS topic is not encrypted — add KmsMasterKeyId for encryption at rest",
      level: "warning",
      resources: [{ type: "AWS::SNS::Topic", attrs: { kmsMasterKeyId: "KmsMasterKeyId" } }],
      unknown: "pass",
      message: 'SNS topic "{name}" is not encrypted — add KmsMasterKeyId for encryption at rest',
    },
  },
});
