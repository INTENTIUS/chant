/**
 * WAW068: VPN Gateway Has A Single VPN Connection
 *
 * The condition is the rule description `vpnGatewayRedundancy`
 * (packages/core/src/rule-description/aws/vpn-gateway-redundancy.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { vpnGatewayRedundancy } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkVpnGatewayRedundancy = cloudFormationCheck(vpnGatewayRedundancy, "WAW068");

export const waw068: PostSynthCheck = {
  id: "WAW068",
  description: "VPN Gateway or Transit Gateway has only one attached VPN Connection — no redundant path for hybrid connectivity",
  check: checkVpnGatewayRedundancy,
};
