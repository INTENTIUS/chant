/**
 * WAW024: ALB Without Access Logging
 *
 * Flags Application Load Balancers (`Type` unset or `application`) without
 * access logging enabled. Network and Gateway Load Balancers are not judged.
 *
 * The condition is the rule description `albAccessLogs`
 * (packages/core/src/rule-description/aws/alb-access-logs.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { albAccessLogs } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkAlbAccessLogs = cloudFormationCheck(albAccessLogs, "WAW024");

export const waw024: PostSynthCheck = {
  id: "WAW024",
  description: "Application Load Balancer does not have access logging enabled",
  check: checkAlbAccessLogs,
};
