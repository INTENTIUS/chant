/**
 * An S3 public access block that leaves a setting off: WAW018
 * (CloudFormation) and TF210 (Terraform, aws set).
 *
 * Each of the four settings must be `true`, and one left out is `false`. S3
 * writes the whole configuration at once (PutPublicAccessBlock), so a setting
 * the request leaves out reads back `false`, and the AWS provider defaults
 * each to `false` on `aws_s3_bucket_public_access_block` and
 * `aws_s3_account_public_access_block`. A bucket with no block at all is not
 * judged: S3 turns Block Public Access on for every new bucket (#5692):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-s3-bucket-publicaccessblockconfiguration.html
 * https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutPublicAccessBlock.html
 * https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html
 * https://aws.amazon.com/about-aws/whats-new/2022/12/amazon-s3-automatically-enable-block-public-access-disable-access-control-lists-buckets-april-2023/
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_public_access_block
 */
import { describeRule, type MessageArgs } from "../../rule-description";
import { AWS_SEC } from "../authorities";

/** The four settings: the logical name, CloudFormation's, then Terraform's. */
const FLAGS = [
  ["blockPublicAcls", "BlockPublicAcls", "block_public_acls"],
  ["blockPublicPolicy", "BlockPublicPolicy", "block_public_policy"],
  ["ignorePublicAcls", "IgnorePublicAcls", "ignore_public_acls"],
  ["restrictPublicBuckets", "RestrictPublicBuckets", "restrict_public_buckets"],
] as const;

/** A setting that is on. CloudFormation takes a Boolean as `true` or as the string "true". */
const on = (attr: string) => ({ attr, op: "within" as const, value: [true, "true"] });

/** CloudFormation: each setting that is not on, as written; an expression is not named. */
const cfnOff = (m: MessageArgs): string =>
  FLAGS.flatMap(([logical, cfn]) => {
    const v = m.value(logical);
    if (v === true || v === "true") return [];
    if (!m.present?.(logical)) return [`${cfn} is left out, so false`];
    return v === undefined ? [] : [`${cfn} is ${String(v)}`];
  }).join(", ");

const tfOff = (m: MessageArgs): string =>
  FLAGS.filter(([logical]) => m.value(logical) === false)
    .map(([, , tf]) => `\`${tf}\``)
    .join(", ");

export const s3PublicAccessBlock = describeRule({
  key: "aws/s3-public-access-block",
  cloud: "aws",
  types: Object.fromEntries(FLAGS.map(([logical]) => [logical, "bool" as const])),
  require: { all: FLAGS.map(([logical]) => on(logical)) },
  faces: {
    cloudformation: {
      id: "WAW018",
      description: "S3 bucket public access block leaves a setting off — all public access should be blocked",
      level: "error",
      resources: [
        {
          type: "AWS::S3::Bucket",
          attrs: { block: "PublicAccessBlockConfiguration", ...Object.fromEntries(FLAGS.map(([logical, cfn]) => [logical, `PublicAccessBlockConfiguration.${cfn}`])) },
          // A bucket with no block is not judged: S3 blocks public access on a new bucket.
          when: { attr: "block", op: "truthy" },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "pass",
      message: (m) => `S3 bucket "${m.name}" has a PublicAccessBlockConfiguration where ${cfnOff(m)} — all public access should be blocked`,
    },
    terraform: {
      id: "TF210",
      description: "S3 public access block leaves a setting off",
      level: "error",
      resources: ["aws_s3_bucket_public_access_block", "aws_s3_account_public_access_block"].map((type) => ({
        type,
        attrs: Object.fromEntries(FLAGS.map(([logical, , tf]) => [logical, tf])),
        defaults: Object.fromEntries(FLAGS.map(([logical]) => [logical, false])),
      })),
      message: (m) => `leaves ${tfOff(m)} off, so a public ACL or bucket policy can expose objects. Set all four settings to \`true\` (an omitted setting is \`false\`).`,
      notDetermined: "TF210 does not evaluate expressions, so it cannot tell whether every public access setting is on.",
      plan: {
        message: (m) => `plans ${tfOff(m)} off, so a public ACL or bucket policy can expose objects. Set all four settings to \`true\`.`,
        notDetermined: "so TF210 cannot tell whether every public access setting is on. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "S3 public access block leaves a setting off",
        remediation: "Set `block_public_acls`, `block_public_policy`, `ignore_public_acls` and `restrict_public_buckets` to `true`; an omitted setting is `false`.",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
