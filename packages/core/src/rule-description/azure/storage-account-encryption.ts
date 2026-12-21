/**
 * A storage account whose template turns off encryption for the blob or file
 * service: AZR015 (ARM). Azure Storage encrypts every account and the
 * encryption cannot be disabled, so an account with no `encryption` block is
 * encrypted and passes. `services.blob.enabled: false` or
 * `services.file.enabled: false` asks for something Azure does not do, and
 * fails. It has no Terraform face: azurerm has no blob or file encryption
 * toggle, so the condition cannot be false there.
 *
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.storage/storageaccounts
 * (`EncryptionService.enabled`: "Encryption at rest is enabled by default
 * today and cannot be disabled.")
 * https://learn.microsoft.com/en-us/azure/storage/common/storage-service-encryption
 */
import { describeRule } from "../../rule-description";

const SERVICES = ["blob", "file"] as const;

export const storageAccountEncryption = describeRule({
  key: "azure/storage-account-encryption",
  cloud: "azure",
  require: { all: SERVICES.map((s) => ({ not: { attr: s, op: "is_false" as const } })) },
  faces: {
    arm: {
      id: "AZR015",
      description: "Storage account turns off encryption for a service — remove enabled: false; Azure Storage encrypts all data at rest",
      level: "warning",
      resources: [
        {
          type: "Microsoft.Storage/storageAccounts",
          attrs: { blob: "properties.encryption.services.blob.enabled", file: "properties.encryption.services.file.enabled" },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "pass",
      message: (m) => {
        const off = SERVICES.filter((s) => m.value(s) === false);
        return `Storage account "${m.name}" sets encryption enabled to false for: ${off.join(", ")} — remove it; Azure Storage encryption cannot be disabled`;
      },
    },
  },
});
