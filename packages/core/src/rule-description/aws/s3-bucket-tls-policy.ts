/**
 * An S3 bucket no bucket policy denies insecure transport for: WAW042
 * (CloudFormation).
 *
 * A bucket passes when some `AWS::S3::BucketPolicy` names it, by a reference
 * in `Bucket` or by a `Bucket` written the same as the bucket's `BucketName`,
 * and a statement of its `PolicyDocument.Statement` list denies with
 * `aws:SecureTransport` false under `Bool` or `NumericLessThan`. The policy is
 * read as written: an intrinsic there is not the `Deny` or `false` the rule
 * asks for.
 */
import { describeRule, type Condition } from "../../rule-description";

const insecure = (attr: string): Condition => ({ attr, op: "within", value: ["false", false] });

export const s3BucketTlsPolicy = describeRule({
  key: "aws/s3-bucket-tls-policy",
  cloud: "aws",
  require: {
    some: "policies",
    where: {
      some: "statements",
      where: { all: [{ attr: "effect", op: "equals", value: "Deny" }, { any: [insecure("bool"), insecure("numericLessThan")] }] },
    },
  },
  faces: {
    cloudformation: {
      id: "WAW042",
      description: "S3 bucket missing a TLS-only bucket policy — deny requests over plaintext",
      level: "error",
      resources: [
        {
          type: "AWS::S3::Bucket",
          attrs: {
            bucketName: "BucketName",
            policies: {
              related: ["AWS::S3::BucketPolicy"],
              by: [{ refersFrom: "bucket" }, { sameValue: ["bucketName", "bucket"] }],
              literal: true,
              attrs: {
                bucket: "Bucket",
                statements: {
                  list: "PolicyDocument.Statement",
                  objects: true,
                  attrs: { effect: "Effect", bool: "Condition.Bool.aws:SecureTransport", numericLessThan: "Condition.NumericLessThan.aws:SecureTransport" },
                },
              },
            },
          },
        },
      ],
      unknown: "pass",
      message: 'S3 bucket "{name}" has no bucket policy denying non-TLS requests — add a Deny statement on aws:SecureTransport = false',
    },
  },
});
