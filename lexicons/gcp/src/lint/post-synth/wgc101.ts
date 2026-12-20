/**
 * WGC101: Missing encryption on StorageBucket or SQLInstance
 *
 * The condition is the rule description `encryptionConfiguration`
 * (packages/core/src/rule-description/gcp/encryption-configuration.ts). It
 * reads each document as written, as this rule always has: a document that
 * does not parse stops the check.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { encryptionConfiguration } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc101: PostSynthCheck = {
  id: "WGC101",
  description: "StorageBucket or SQLInstance without encryption configuration",
  check: configConnectorCheck(encryptionConfiguration, "WGC101", { documents: "as-written" }),
};
