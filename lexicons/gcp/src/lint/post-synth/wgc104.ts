/**
 * WGC104: Missing uniform bucket-level access
 *
 * The condition is the rule description `uniformBucketLevelAccess`
 * (packages/core/src/rule-description/gcp/uniform-bucket-level-access.ts), which also builds the Terraform rule TF402.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { uniformBucketLevelAccess } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc104: PostSynthCheck = {
  id: "WGC104",
  description: "StorageBucket without uniformBucketLevelAccess enabled",
  check: configConnectorCheck(uniformBucketLevelAccess, "WGC104"),
};
