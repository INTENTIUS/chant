/**
 * WGC110: KMS CryptoKey missing rotation period
 *
 * The condition is the rule description `kmsCryptoKeyRotation`
 * (packages/core/src/rule-description/gcp/kms-crypto-key-rotation.ts), which
 * also builds the Terraform rule TF400.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { kmsCryptoKeyRotation } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc110: PostSynthCheck = {
  id: "WGC110",
  description: "KMS CryptoKey without rotation period configured",
  check: configConnectorCheck(kmsCryptoKeyRotation, "WGC110"),
};
