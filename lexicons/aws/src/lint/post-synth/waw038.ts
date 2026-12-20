/**
 * WAW038: RDS Publicly Accessible
 *
 * Flags RDS instances with PubliclyAccessible: true — the instance gets a
 * public IP/DNS name reachable from the internet instead of staying inside
 * the VPC. (DBCluster has no PubliclyAccessible property; that's set on the
 * member DBInstance.) The condition is the rule description
 * `rdsPubliclyAccessible` (packages/core/src/rule-description/aws/
 * rds-publicly-accessible.ts), which also builds the Terraform rule TF200.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { rdsPubliclyAccessible } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkRdsPubliclyAccessible = cloudFormationCheck(rdsPubliclyAccessible, "WAW038");

export const waw038: PostSynthCheck = {
  id: "WAW038",
  description: "RDS instance is publicly accessible — keep databases inside the VPC",
  check: checkRdsPubliclyAccessible,
};
