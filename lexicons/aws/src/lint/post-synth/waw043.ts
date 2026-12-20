/**
 * WAW043: KMS Key Rotation Disabled
 *
 * Flags customer-managed KMS keys without EnableKeyRotation: true. Skips
 * asymmetric/HMAC keys (a non-default KeySpec) — AWS does not support
 * automatic rotation for those. The condition is the rule description
 * `kmsKeyRotation` (packages/core/src/rule-description/aws/kms-key-rotation.ts),
 * which also builds the Terraform rule TF201.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { kmsKeyRotation } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkKmsKeyRotation = cloudFormationCheck(kmsKeyRotation, "WAW043");

export const waw043: PostSynthCheck = {
  id: "WAW043",
  description: "KMS customer-managed key does not have automatic key rotation enabled",
  check: checkKmsKeyRotation,
};
