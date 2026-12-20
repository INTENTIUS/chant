/**
 * WGC203: GKE node pool with cloud-platform OAuth scope
 *
 * The condition is the rule description `nodePoolCloudPlatformScope`
 * (packages/core/src/rule-description/gcp/node-pool-cloud-platform-scope.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { nodePoolCloudPlatformScope } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc203: PostSynthCheck = {
  id: "WGC203",
  description: "ContainerNodePool using overly broad cloud-platform OAuth scope",
  check: configConnectorCheck(nodePoolCloudPlatformScope, "WGC203"),
};
