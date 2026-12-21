/**
 * WAW032: EFS Transit Encryption Disabled
 *
 * Flags EFS volume configurations on task definitions whose TransitEncryption
 * is not ENABLED; an omitted value is DISABLED. FargateService sets ENABLED.
 *
 * The condition is the rule description `ecsEfsTransitEncryption`
 * (packages/core/src/rule-description/aws/ecs-efs-transit-encryption.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { ecsEfsTransitEncryption } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkEfsTransitEncryption = cloudFormationCheck(ecsEfsTransitEncryption, "WAW032");

export const waw032: PostSynthCheck = {
  id: "WAW032",
  description: "EFS volume on Fargate task has transit encryption disabled",
  check: checkEfsTransitEncryption,
};
