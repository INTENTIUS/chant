/**
 * An ECR repository whose tags are mutable: WAW054 (CloudFormation). Its
 * Terraform counterpart is the hand-written TF037, which also accepts
 * `IMMUTABLE_WITH_EXCLUSION`; this description carries the CloudFormation face
 * only.
 */
import { describeRule } from "../../rule-description";

export const ecrTagImmutability = describeRule({
  key: "aws/ecr-tag-immutability",
  cloud: "aws",
  require: { attr: "mutability", op: "equals", value: "IMMUTABLE" },
  faces: {
    cloudformation: {
      id: "WAW054",
      description: "ECR repository does not have immutable image tags",
      level: "error",
      resources: [{ type: "AWS::ECR::Repository", attrs: { mutability: "ImageTagMutability" } }],
      unknown: "pass",
      message: 'ECR repository "{name}" does not have ImageTagMutability: IMMUTABLE — a tag can silently be repointed at different image content',
    },
  },
});
