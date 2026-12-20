/**
 * A storage account that allows public blob access: AZR014 (ARM) and TF301
 * (Terraform, azure set). The ARM rule fails on an explicit `true` and on
 * absence (older API versions default to public); azurerm's
 * `allow_nested_items_to_be_public` defaults to `false`, so the Terraform
 * face fails only on an explicit `true`. Attribute and default:
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/storage_account
 */
import { describeRule } from "../../rule-description";
import { AZ_SEC } from "../authorities";

export const storageAccountPublicBlobAccess = describeRule({
  key: "azure/storage-account-public-blob-access",
  cloud: "azure",
  types: { publicBlobAccess: "bool" },
  require: { not: { any: [{ attr: "publicBlobAccess", op: "equals", value: true }, { attr: "publicBlobAccess", op: "not_exists" }] } },
  faces: {
    arm: {
      id: "AZR014",
      description: "Public blob access enabled on storage account — disable allowBlobPublicAccess to prevent public data exposure",
      level: "warning",
      resources: [
        { type: "Microsoft.Storage/storageAccounts", attrs: { publicBlobAccess: "properties.allowBlobPublicAccess" }, expressionContainersAsAbsent: true },
      ],
      unknown: "pass",
      message: (m) =>
        m.value("publicBlobAccess") === true
          ? `Storage account "${m.name}" has allowBlobPublicAccess set to true — disable public blob access`
          : `Storage account "${m.name}" does not set allowBlobPublicAccess — explicitly set to false to prevent public access`,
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
        remediation: "Set `allow_nested_items_to_be_public = false` on the `azurerm_storage_account`. The provider default is `false`.",
        authority: [AZ_SEC],
        relation: "equivalent",
      },
    },
  },
});
