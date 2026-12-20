/**
 * WGC107: StorageBucket missing versioning
 *
 * The condition is the rule description `bucketVersioning`
 * (packages/core/src/rule-description/gcp/bucket-versioning.ts), which also builds the Terraform rule TF403.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { bucketVersioning } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc107: PostSynthCheck = {
  id: "WGC107",
  description: "StorageBucket without versioning enabled",
  check: configConnectorCheck(bucketVersioning, "WGC107"),
};
