/**
 * WAW018: S3 bucket public access block leaves a setting off
 *
 * Flags an S3 bucket whose PublicAccessBlockConfiguration has any of its four
 * flags false or left out (an omitted flag is false). A bucket with no block
 * is not flagged: S3 blocks public access on every new bucket.
 *
 * The condition is the rule description `s3PublicAccessBlock`
 * (packages/core/src/rule-description/aws/s3-public-access-block.ts), which
 * also builds the Terraform rule TF210.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { s3PublicAccessBlock } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkS3PublicAccess = cloudFormationCheck(s3PublicAccessBlock, "WAW018");

export const waw018: PostSynthCheck = {
  id: "WAW018",
  description: "S3 bucket public access block leaves a setting off — all public access should be blocked",
  check: checkS3PublicAccess,
};
