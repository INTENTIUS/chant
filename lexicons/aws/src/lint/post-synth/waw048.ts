/**
 * WAW048: ECS Missing Log Configuration
 *
 * Flags ECS TaskDefinition containers with no LogConfiguration — container
 * stdout/stderr is discarded, leaving no audit trail. Mirrors WAW024 (ALB
 * access logging): advisory, not a hard block.
 *
 * The condition is the rule description `ecsLogConfiguration`
 * (packages/core/src/rule-description/aws/ecs-log-configuration.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { ecsLogConfiguration } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkEcsLogConfiguration = cloudFormationCheck(ecsLogConfiguration, "WAW048");

export const waw048: PostSynthCheck = {
  id: "WAW048",
  description: "ECS container does not have a LogConfiguration — enable logging for audit trails",
  check: checkEcsLogConfiguration,
};
