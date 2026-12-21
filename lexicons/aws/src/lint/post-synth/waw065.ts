/**
 * WAW065: Transit Gateway Route Table Wiring Is Incomplete
 *
 * The condition is the rule description `tgwRouteTableWiring`
 * (packages/core/src/rule-description/aws/tgw-route-table-wiring.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { tgwRouteTableWiring } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkTgwRouteTableWiring = cloudFormationCheck(tgwRouteTableWiring, "WAW065");

export const waw065: PostSynthCheck = {
  id: "WAW065",
  description: "Transit Gateway route table has associations but no propagations, or an attachment wired into no route table",
  check: checkTgwRouteTableWiring,
};
