/**
 * AZR015: Missing Encryption on Storage Account
 *
 * Warns when a Storage Account does not have encryption configured.
 * Storage accounts should have encryption services enabled for blob,
 * file, table, and queue to protect data at rest.
 * The condition is the rule description `storageAccountEncryption` (packages/core/src/rule-description/
 * azure/storage-account-encryption.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { storageAccountEncryption } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr015: PostSynthCheck = {
  id: "AZR015",
  description: "Missing encryption on storage account — enable encryption services to protect data at rest",
  check: armCheck(storageAccountEncryption, "AZR015"),
};
