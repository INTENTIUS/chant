/**
 * WAW019: Security Group Unrestricted Ingress
 *
 * Flags security groups with 0.0.0.0/0 or ::/0 ingress on sensitive ports
 * (SSH 22, RDP 3389, MySQL 3306, PostgreSQL 5432).
 *
 * The condition is the rule description `securityGroupSensitiveIngress`
 * (packages/core/src/rule-description/aws/security-group-ingress.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { securityGroupSensitiveIngress } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkUnrestrictedIngress = cloudFormationCheck(securityGroupSensitiveIngress, "WAW019");

export const waw019: PostSynthCheck = {
  id: "WAW019",
  description: "Security group allows unrestricted ingress on sensitive ports (SSH, RDP, database)",
  check: checkUnrestrictedIngress,
};
