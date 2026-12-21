/**
 * WGC101: StorageBucket or SQLInstance without a customer-managed key
 *
 * The condition is the rule description `customerManagedEncryption`
 * (packages/core/src/rule-description/gcp/customer-managed-encryption.ts), which also builds
 * the Terraform rule TF408. It reads each document as written, as this rule always has: a document that
 * does not parse stops the check.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { customerManagedEncryption } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc101: PostSynthCheck = {
  id: "WGC101",
  description: "StorageBucket or SQLInstance without encryption configuration",
  check: configConnectorCheck(customerManagedEncryption, "WGC101", { documents: "as-written" }),
};
