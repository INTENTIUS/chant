/**
 * An ECR repository whose tags are mutable: WAW054 (CloudFormation).
 *
 * `ImageTagMutability` defaults to `MUTABLE`. `IMMUTABLE` passes, and so does
 * `IMMUTABLE_WITH_EXCLUSION`, whose exclusion filters keep a few named tags
 * mutable, unless a filter is nothing but `*`, which matches every tag. The
 * hand-written TF037 judges the same values in Terraform (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-ecr-repository.html
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-ecr-repository-imagetagmutabilityexclusionfilter.html
 * This description carries the CloudFormation face only.
 */
import { describeRule } from "../../rule-description";

export const ecrTagImmutability = describeRule({
  key: "aws/ecr-tag-immutability",
  cloud: "aws",
  require: {
    any: [
      { attr: "mutability", op: "equals", value: "IMMUTABLE" },
      {
        all: [
          { attr: "mutability", op: "equals", value: "IMMUTABLE_WITH_EXCLUSION" },
          { none: "exclusions", where: { attr: "filter", op: "regex_match", value: "^\\*+$" } },
        ],
      },
    ],
  },
  faces: {
    cloudformation: {
      id: "WAW054",
      description: "ECR repository does not have immutable image tags",
      level: "error",
      resources: [
        {
          type: "AWS::ECR::Repository",
          attrs: {
            mutability: "ImageTagMutability",
            exclusions: { list: "ImageTagMutabilityExclusionFilters", attrs: { filter: "ImageTagMutabilityExclusionFilterValue" } },
          },
        },
      ],
      unknown: "pass",
      message: (m) =>
        m.value("mutability") === "IMMUTABLE_WITH_EXCLUSION"
          ? `ECR repository "${m.name}" is IMMUTABLE_WITH_EXCLUSION with an exclusion filter that matches every tag — a tag can silently be repointed at different image content`
          : `ECR repository "${m.name}" does not have ImageTagMutability: IMMUTABLE or IMMUTABLE_WITH_EXCLUSION — a tag can silently be repointed at different image content`,
    },
  },
});
