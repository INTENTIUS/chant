/**
 * WGC102: Public IAM in serialized output
 *
 * The condition is the rule description `publicIamMemberText`
 * (packages/core/src/rule-description/gcp/public-iam-member-text.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { publicIamMemberText } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc102: PostSynthCheck = {
  id: "WGC102",
  description: "allUsers/allAuthenticatedUsers detected in serialized Config Connector YAML",
  check: configConnectorCheck(publicIamMemberText, "WGC102"),
};
