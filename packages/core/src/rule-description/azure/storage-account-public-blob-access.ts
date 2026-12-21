/**
 * A storage account that allows public blob access: AZR014 (ARM) and TF301
 * (Terraform, azure set). Only an explicit `true` fails in both formats: ARM's
 * `allowBlobPublicAccess` is read as `false` when unset, and azurerm's
 * `allow_nested_items_to_be_public` defaults to `false`.
 *
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.storage/storageaccounts
 * ("The default interpretation is false for this property.")
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/storage_account
 */
import { describeRule } from "../../rule-description";
import { AZ_SEC } from "../authorities";

export const storageAccountPublicBlobAccess = describeRule({
  key: "azure/storage-account-public-blob-access",
  cloud: "azure",
  types: { publicBlobAccess: "bool" },
  require: { attr: "publicBlobAccess", op: "not_equals", value: true },
  faces: {
    arm: {
      id: "AZR014",
      description: "Public blob access enabled on storage account — disable allowBlobPublicAccess to prevent public data exposure",
      level: "warning",
      resources: [
        {
          type: "Microsoft.Storage/storageAccounts",
          attrs: { publicBlobAccess: "properties.allowBlobPublicAccess" },
          defaults: { publicBlobAccess: false },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "pass",
      message: 'Storage account "{name}" has allowBlobPublicAccess set to true — disable public blob access',
    },
    terraform: {
      id: "TF301",
      description: "Storage account allows public blob access",
      level: "warning",
      resources: [
        { type: "azurerm_storage_account", attrs: { publicBlobAccess: "allow_nested_items_to_be_public" }, defaults: { publicBlobAccess: false } },
      ],
      message: "sets `allow_nested_items_to_be_public = true`, so containers in the account can be made public. Set it to `false`.",
      notDetermined: "TF301 does not evaluate expressions, so it cannot tell whether the account allows public blob access.",
      plan: {
        message: "plans a storage account with `allow_nested_items_to_be_public = true`, so containers in the account can be made public. Set it to `false`.",
        notDetermined: "so TF301 cannot tell whether the account allows public blob access. Make the value known at plan time.",
      },
      set: "azure",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Storage account allows public blob access",
        remediation: "Set `allow_nested_items_to_be_public = false` on the `azurerm_storage_account` (`false` unless set).",
        authority: [AZ_SEC],
        relation: "equivalent",
      },
    },
  },
});
