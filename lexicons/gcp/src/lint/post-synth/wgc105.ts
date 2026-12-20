/**
 * WGC105: Public Cloud SQL — authorizedNetworks with 0.0.0.0/0
 *
 * One finding per authorized network that is exactly 0.0.0.0/0. The
 * condition is the rule description `sqlAuthorizedNetworkOpen`
 * (packages/core/src/rule-description/gcp/sql-authorized-network-open.ts),
 * which also builds the Terraform rule TF401.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { sqlAuthorizedNetworkOpen } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc105: PostSynthCheck = {
  id: "WGC105",
  description: "Cloud SQL instance with public 0.0.0.0/0 in authorizedNetworks",
  check: configConnectorCheck(sqlAuthorizedNetworkOpen, "WGC105"),
};
