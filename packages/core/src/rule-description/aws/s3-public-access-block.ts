/**
 * An S3 bucket whose public access is not blocked: WAW018 (CloudFormation).
 *
 * A bucket with no `PublicAccessBlockConfiguration`, or a falsy one, is one
 * finding. Otherwise each of the four flags set to a literal `false` is a
 * finding naming the flag, in the order below; an omitted flag passes
 * (#5680). The flags are the description's parts.
 */
import { describeRule, type RuleDescription } from "../../rule-description";

const ID = "WAW018";
const DESCRIPTION = "S3 bucket missing public access block — all public access should be blocked";
const FLAGS = ["BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets"] as const;

const flagOff = (flag: (typeof FLAGS)[number]): RuleDescription => ({
  key: `aws/s3-public-access-block/${flag}`,
  cloud: "aws",
  require: { attr: "flag", op: "not_equals", value: false },
  faces: {
    cloudformation: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [{ type: "AWS::S3::Bucket", attrs: { flag: `PublicAccessBlockConfiguration.${flag}` }, expressionContainersAsAbsent: true }],
      unknown: "pass",
      message: `S3 bucket "{name}" has ${flag} set to false — all public access should be blocked`,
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
