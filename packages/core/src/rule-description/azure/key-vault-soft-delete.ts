/**
 * A Key Vault without soft delete: AZR016 (ARM). Unset, `enableSoftDelete` is
 * `true` on a new vault, so only an explicit `false` (or an expression) fails.
 * It has no Terraform face: azurerm removed `soft_delete_enabled` and soft
 * delete is always on, so the condition cannot be false there.
 *
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.keyvault/vaults
 * ("If it's not set to any value(true or false) when creating new key vault,
 * it will be set to true by default.")
 */
import { describeRule } from "../../rule-description";

export const keyVaultSoftDelete = describeRule({
  key: "azure/key-vault-soft-delete",
  cloud: "azure",
  require: { attr: "softDelete", op: "equals", value: true },
  faces: {
    arm: {
      id: "AZR016",
      description: "Key Vault soft-delete not enabled — enable to protect against accidental deletion",
      level: "warning",
      resources: [{ type: "Microsoft.KeyVault/vaults", attrs: { softDelete: "properties.enableSoftDelete" }, defaults: { softDelete: true }, expressionContainersAsAbsent: true }],
      unknown: "fail",
      message: 'Key Vault "{name}" does not have soft-delete enabled — set enableSoftDelete to true, or remove it (the default is true)',
    },
  },
});
