/**
 * WAW032: EFS Transit Encryption Disabled
 *
 * Flags EFS volume configurations on Fargate task definitions where transit
 * encryption has been explicitly disabled. FargateService defaults to ENABLED;
 * this rule catches intentional opt-outs.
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
