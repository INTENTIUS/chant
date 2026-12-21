/**
 * AZR029: Managed disk not encrypted with a customer-managed key
 *
 * Reports a managed disk whose encryption.type does not name a customer-managed
 * key, or that names no disk encryption set. Report-only: platform-key
 * encryption is valid.
 * The condition is the rule description `managedDiskEncryption` (packages/core/src/rule-description/
 * azure/managed-disk-encryption.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { managedDiskEncryption } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr029: PostSynthCheck = {
  id: "AZR029",
  description: "Managed disk not encrypted with a customer-managed key — set encryption.type and diskEncryptionSetId",
  check: armCheck(managedDiskEncryption, "AZR029"),
};
