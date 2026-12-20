/**
 * WAW040: RDS Deletion Protection Disabled (full tier)
 *
 * Flags RDS instances and clusters without DeletionProtection: true. Tier-aware
 * (#894): a relaxed "light" stack (local/Floci, or no --env/ownership.env set)
 * only warns, since local/dev databases are routinely torn down on purpose; the
 * strict "full"/production tier (ctx.env === "prod"/"production"/"full", see
 * isFullTierEnv) fails the build.
 *
 * The condition is the rule description `rdsDeletionProtection`
 * (packages/core/src/rule-description/aws/rds-deletion-protection.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { rdsDeletionProtection } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkRdsDeletionProtection = cloudFormationCheck(rdsDeletionProtection, "WAW040");

export const waw040: PostSynthCheck = {
  id: "WAW040",
  description: "RDS instance or cluster does not have DeletionProtection enabled (full tier)",
  check: checkRdsDeletionProtection,
};
