/**
 * WAW042: S3 Bucket Missing TLS-Only Policy
 *
 * Flags S3 buckets no BucketPolicy denies plaintext requests for (a Deny
 * statement keyed on `aws:SecureTransport` being false). Encryption at rest
 * is WAW006; the public-access block is WAW018; this covers encryption in
 * transit. The condition is the rule description `s3BucketTlsPolicy`
 * (packages/core/src/rule-description/aws/s3-bucket-tls-policy.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { s3BucketTlsPolicy } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkS3TlsOnlyPolicy = cloudFormationCheck(s3BucketTlsPolicy, "WAW042");

export const waw042: PostSynthCheck = {
  id: "WAW042",
  description: "S3 bucket missing a TLS-only bucket policy — deny requests over plaintext",
  check: checkS3TlsOnlyPolicy,
};
