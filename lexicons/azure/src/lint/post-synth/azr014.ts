/**
 * AZR014: Public Blob Access Enabled
 *
 * Warns when a Storage Account has allowBlobPublicAccess set to true
 * or when the property is missing (defaults to true in older API versions).
 * Public blob access can expose data to the internet.
 * The condition is the rule description `storageAccountPublicBlobAccess` (packages/core/src/rule-description/
 * azure/storage-account-public-blob-access.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { storageAccountPublicBlobAccess } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr014: PostSynthCheck = {
  id: "AZR014",
  description: "Public blob access enabled on storage account — disable allowBlobPublicAccess to prevent public data exposure",
  check: armCheck(storageAccountPublicBlobAccess, "AZR014"),
};
