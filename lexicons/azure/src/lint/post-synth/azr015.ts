/**
 * AZR015: Storage account turns off encryption for a service
 *
 * Warns when a Storage Account sets encryption.services.blob.enabled or
 * encryption.services.file.enabled to false. Azure Storage encrypts every
 * account and the encryption cannot be disabled, so an account with no
 * encryption block passes.
 * The condition is the rule description `storageAccountEncryption` (packages/core/src/rule-description/
 * azure/storage-account-encryption.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { storageAccountEncryption } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr015: PostSynthCheck = {
  id: "AZR015",
  description: "Storage account turns off encryption for a service — remove enabled: false; Azure Storage encrypts all data at rest",
  check: armCheck(storageAccountEncryption, "AZR015"),
};
