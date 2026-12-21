/**
 * WAW066: Private Subnet Route Table Has No Working Default Route
 *
 * The condition is the rule description `subnetDefaultRoute`
 * (packages/core/src/rule-description/aws/subnet-default-route.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { subnetDefaultRoute } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkPrivateSubnetDefaultRoute = cloudFormationCheck(subnetDefaultRoute, "WAW066");

export const waw066: PostSynthCheck = {
  id: "WAW066",
  description: "Private subnet's route table has no default route, or its default route targets a gateway that does not exist in the template",
  check: checkPrivateSubnetDefaultRoute,
};
