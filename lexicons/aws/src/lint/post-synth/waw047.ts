/**
 * WAW047: ECS Privileged Container
 *
 * Flags ECS TaskDefinition containers running with Privileged: true — the
 * container gets elevated access to the host, equivalent to root on the EC2
 * instance (and rejected outright on Fargate).
 *
 * The condition is the rule description `ecsContainerPrivileged`
 * (packages/core/src/rule-description/aws/ecs-container-privileged.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { ecsContainerPrivileged } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkEcsPrivilegedContainer = cloudFormationCheck(ecsContainerPrivileged, "WAW047");

export const waw047: PostSynthCheck = {
  id: "WAW047",
  description: "ECS container runs privileged — drop elevated host access",
  check: checkEcsPrivilegedContainer,
};
