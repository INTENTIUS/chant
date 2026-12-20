/**
 * AZR017: Key Vault purge protection not enabled
 *
 * Warns when a Key Vault does not have purge protection enabled.
 * Purge protection prevents permanent deletion of soft-deleted vaults
 * and vault objects during the retention period. The condition is the rule
 * description `keyVaultPurgeProtection` (packages/core/src/rule-description/
 * azure/key-vault-purge-protection.ts), which also builds the Terraform rule TF300.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { keyVaultPurgeProtection } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr017: PostSynthCheck = {
  id: "AZR017",
  description: "Key Vault purge protection not enabled — enable to prevent permanent deletion during retention period",
  check: armCheck(keyVaultPurgeProtection, "AZR017"),
};
