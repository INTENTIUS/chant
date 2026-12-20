/**
 * WGC109: ComputeFirewall allowing all sources (0.0.0.0/0)
 *
 * The condition is the rule description `firewallOpenSource`
 * (packages/core/src/rule-description/gcp/firewall-open-source.ts), which also builds the Terraform rule TF405.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { firewallOpenSource } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc109: PostSynthCheck = {
  id: "WGC109",
  description: "ComputeFirewall with sourceRanges containing 0.0.0.0/0",
  check: configConnectorCheck(firewallOpenSource, "WGC109"),
};
