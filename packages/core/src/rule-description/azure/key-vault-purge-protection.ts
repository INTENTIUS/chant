/**
 * A Key Vault without purge protection: AZR017 (ARM) and TF300 (Terraform,
 * azure set). Anything but a literal `true` fails: in ARM an expression fails
 * too, as the hand-written rule did; in azurerm `purge_protection_enabled`
 * defaults to `false`, so absence fails.
 */
import { describeRule } from "../../rule-description";

export const keyVaultPurgeProtection = describeRule({
  key: "azure/key-vault-purge-protection",
  cloud: "azure",
  types: { purgeProtection: "bool" },
  require: { attr: "purgeProtection", op: "equals", value: true },
  faces: {
    arm: {
      id: "AZR017",
      description: "Key Vault purge protection not enabled — enable to prevent permanent deletion during retention period",
      level: "warning",
      resources: [{ type: "Microsoft.KeyVault/vaults", attrs: { purgeProtection: "properties.enablePurgeProtection" } }],
      unknown: "fail",
      message: 'Key Vault "{name}" does not have purge protection enabled — set enablePurgeProtection to true',
    },
    terraform: {
      id: "TF300",
      description: "Key Vault purge protection not enabled",
      level: "warning",
      resources: [{ type: "azurerm_key_vault", attrs: { purgeProtection: "purge_protection_enabled" }, defaults: { purgeProtection: false } }],
      message:
        "does not set `purge_protection_enabled = true`, so a deleted vault and its keys can be purged before the retention period ends. " +
        "Set it to `true`.",
      notDetermined: "TF300 does not evaluate expressions, so it cannot tell whether purge protection is on.",
      plan: {
        message: "plans a vault without purge protection, so a deleted vault and its keys can be purged before the retention period ends. Set `purge_protection_enabled = true`.",
        notDetermined: "so TF300 cannot tell whether purge protection is on. Make the value known at plan time.",
      },
      set: "azure",
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "Key Vault purge protection not enabled",
        remediation: "Set `purge_protection_enabled = true` on the `azurerm_key_vault`. The provider default is `false`.",
        relation: "equivalent",
      },
    },
  },
});
