/**
 * WGC204: ComputeInstance without shielded VM config
 *
 * The condition is the rule description `shieldedInstanceConfig`
 * (packages/core/src/rule-description/gcp/shielded-instance-config.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { shieldedInstanceConfig } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc204: PostSynthCheck = {
  id: "WGC204",
  description: "ComputeInstance without shielded VM configuration",
  check: configConnectorCheck(shieldedInstanceConfig, "WGC204"),
};
