/**
 * A Key Vault without soft delete: AZR016 (ARM). It has no Terraform face:
 * azurerm removed `soft_delete_enabled` and soft delete is always on, so the
 * condition cannot be false there.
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
      resources: [{ type: "Microsoft.KeyVault/vaults", attrs: { softDelete: "properties.enableSoftDelete" }, expressionContainersAsAbsent: true }],
      unknown: "fail",
      message: 'Key Vault "{name}" does not have soft-delete enabled — set enableSoftDelete to true',
    },
  },
});
