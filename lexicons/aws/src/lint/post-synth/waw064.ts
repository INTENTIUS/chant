/**
 * WAW064: Transit Gateway Route Table Declares A Blackhole Route
 *
 * `AWS::EC2::TransitGatewayRoute` with `Blackhole: true` silently drops any
 * traffic matching its destination CIDR instead of forwarding it —
 * CloudFormation deploys this without complaint, and the packet loss only
 * surfaces downstream as unreachable hosts or a timeout nobody can explain
 * from the template alone. A blackhole route is sometimes deliberate — an
 * explicit deny for a CIDR range, or a placeholder pending real
 * infrastructure — but it is also exactly what a copy-pasted route table or
 * a forgotten cleanup step leaves behind. Warn so it stays a conscious
 * choice rather than a silent accident.
 *
 * The condition is the rule description `tgwBlackholeRoute`
 * (packages/core/src/rule-description/aws/tgw-blackhole-route.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { tgwBlackholeRoute } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkTgwBlackholeRoute = cloudFormationCheck(tgwBlackholeRoute, "WAW064");

export const waw064: PostSynthCheck = {
  id: "WAW064",
  description: "Transit Gateway route table declares a Blackhole route — confirm the traffic drop is intentional, not an accident",
  check: checkTgwBlackholeRoute,
};
