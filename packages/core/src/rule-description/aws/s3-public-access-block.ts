/**
 * An S3 bucket whose public access is not blocked: WAW018 (CloudFormation).
 *
 * A bucket with no `PublicAccessBlockConfiguration`, or a falsy one, is one
 * finding. Otherwise each of the four flags that is not `true`, omitted
 * included, is a finding naming the flag, in the order below. An omitted flag is off: S3
 * writes the whole configuration at once (PutPublicAccessBlock), and a flag
 * the request leaves out reads back `false`, as TF210 has it for Terraform
 * (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-s3-bucket-publicaccessblockconfiguration.html
 * https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutPublicAccessBlock.html
 * The flags are the description's parts.
 */
import { describeRule, type RuleDescription } from "../../rule-description";

const ID = "WAW018";
const DESCRIPTION = "S3 bucket missing public access block — all public access should be blocked";
const FLAGS = ["BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets"] as const;

const flagOff = (flag: (typeof FLAGS)[number]): RuleDescription => ({
  key: `aws/s3-public-access-block/${flag}`,
  cloud: "aws",
  // Judged only where the block is set: a missing block is the description's own finding.
  when: { attr: "block", op: "truthy" },
  // CloudFormation takes a Boolean as `true` or as the string "true".
  require: { attr: "flag", op: "within", value: [true, "true"] },
  faces: {
    cloudformation: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [
        {
          type: "AWS::S3::Bucket",
          attrs: { block: "PublicAccessBlockConfiguration", flag: `PublicAccessBlockConfiguration.${flag}` },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "pass",
      message: (m) =>
        m.present?.("flag")
          ? `S3 bucket "${m.name}" has ${flag} set to ${String(m.value("flag"))} — all public access should be blocked`
          : `S3 bucket "${m.name}" leaves ${flag} out of PublicAccessBlockConfiguration, so it is false — all public access should be blocked`,
    },
  },
});

export const s3PublicAccessBlock = describeRule({
  key: "aws/s3-public-access-block",
  cloud: "aws",
  require: { attr: "block", op: "truthy" },
  faces: {
    cloudformation: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [{ type: "AWS::S3::Bucket", attrs: { block: "PublicAccessBlockConfiguration" }, expressionContainersAsAbsent: true }],
      unknown: "pass",
      message: 'S3 bucket "{name}" is missing PublicAccessBlockConfiguration — all public access should be blocked',
    },
  },
  parts: FLAGS.map(flagOff),
});
