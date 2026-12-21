/**
 * WAW018: S3 Public Access Not Blocked
 *
 * Flags S3 buckets missing PublicAccessBlockConfiguration, or with any of its
 * four flags false or left out (an omitted flag is false).
 *
 * The condition is the rule description `s3PublicAccessBlock`
 * (packages/core/src/rule-description/aws/s3-public-access-block.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { s3PublicAccessBlock } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkS3PublicAccess = cloudFormationCheck(s3PublicAccessBlock, "WAW018");

export const waw018: PostSynthCheck = {
  id: "WAW018",
  description: "S3 bucket missing public access block — all public access should be blocked",
  check: checkS3PublicAccess,
};
