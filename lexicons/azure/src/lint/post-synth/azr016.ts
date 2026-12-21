/**
 * AZR016: Key Vault soft-delete not enabled
 *
 * Warns when a Key Vault sets enableSoftDelete to false (unset, it is true on
 * a new vault). Soft delete is required to protect against accidental deletion
 * of keys, secrets, and certificates.
 * The condition is the rule description `keyVaultSoftDelete` (packages/core/src/rule-description/
 * azure/key-vault-soft-delete.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { keyVaultSoftDelete } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr016: PostSynthCheck = {
  id: "AZR016",
  description: "Key Vault soft-delete not enabled — enable to protect against accidental deletion",
  check: armCheck(keyVaultSoftDelete, "AZR016"),
};
