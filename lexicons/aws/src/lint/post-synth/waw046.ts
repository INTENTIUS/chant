/**
 * WAW046: ECS Secret-Looking Value In Plaintext Environment
 *
 * Flags ECS TaskDefinition container `Environment` entries whose name looks
 * like a credential (password/secret/token/key/credential) — those values are
 * visible in the task definition and console. They should be passed via
 * `Secrets` (Secrets Manager / SSM Parameter Store) instead.
 *
 * The condition is the rule description `ecsPlaintextSecret`
 * (packages/core/src/rule-description/aws/ecs-plaintext-secret.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { ecsPlaintextSecret } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkEcsPlaintextSecrets = cloudFormationCheck(ecsPlaintextSecret, "WAW046");

export const waw046: PostSynthCheck = {
  id: "WAW046",
  description: "ECS container passes a secret-looking value via plaintext Environment instead of Secrets",
  check: checkEcsPlaintextSecrets,
};
