/**
 * A storage account with no encryption services: AZR015 (ARM). It has no
 * Terraform face: azurerm always encrypts storage and has no blob or file
 * encryption toggle, so the condition cannot be false there.
 *
 * The three messages name the first thing missing: the encryption block, its
 * services, or the blob or file service.
 */
import { describeRule } from "../../rule-description";

export const storageAccountEncryption = describeRule({
  key: "azure/storage-account-encryption",
  cloud: "azure",
  require: {
    all: [
      { attr: "encryption", op: "truthy" },
      { attr: "services", op: "truthy" },
      { attr: "blob", op: "truthy" },
      { attr: "file", op: "truthy" },
    ],
  },
  faces: {
    arm: {
      id: "AZR015",
      description: "Missing encryption on storage account — enable encryption services to protect data at rest",
      level: "warning",
      resources: [
        {
          type: "Microsoft.Storage/storageAccounts",
          attrs: {
            encryption: "properties.encryption",
            services: "properties.encryption.services",
            blob: "properties.encryption.services.blob",
            file: "properties.encryption.services.file",
          },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "pass",
      message: (m) => {
        // Truthy as JavaScript reads it: an expression is set, so truthy.
        const set = (a: string) => m.present!(a) && (m.value(a) === undefined || Boolean(m.value(a)));
        if (!set("encryption")) {
          return `Storage account "${m.name}" has no encryption configuration — enable encryption services for blob, file, table, and queue`;
        }
        if (!set("services")) {
          return `Storage account "${m.name}" has encryption configured but no encryption services specified — enable blob, file, table, and queue encryption`;
        }
        const missing = ["blob", "file"].filter((s) => !set(s));
        return `Storage account "${m.name}" is missing encryption for: ${missing.join(", ")}`;
      },
    },
  },
});
