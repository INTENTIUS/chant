/**
 * WAW049: Security Group Broad Ingress (any port, except ALB:80/443)
 *
 * Generalizes WAW019 beyond the four named sensitive ports (SSH/RDP/MySQL/
 * Postgres): flags 0.0.0.0/0 or ::/0 ingress on *any* port, with a carve-out
 * for the conventional public ALB listener ports (exactly 80 or 443).
 *
 * Port 80 is exempt on every tier (#917): a public ALB's HTTP listener must be
 * reachable from the internet so it can redirect to HTTPS (WAW044 enforces the
 * redirect; this rule only judges the security group's shape).
 *
 * The condition is the rule description `securityGroupBroadIngress`
 * (packages/core/src/rule-description/aws/security-group-ingress.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { securityGroupBroadIngress } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkBroadIngress = cloudFormationCheck(securityGroupBroadIngress, "WAW049");

export const waw049: PostSynthCheck = {
  id: "WAW049",
  description: "Security group allows unrestricted ingress on a port other than ALB:80/443",
  check: checkBroadIngress,
};
