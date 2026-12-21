/**
 * A managed disk not encrypted with a customer-managed key: AZR029 (ARM). It is
 * a choice, not a defect: Azure encrypts every managed disk at rest with a
 * platform-managed key, so a disk with no `encryption` block, or with
 * `encryption.type: "EncryptionAtRestWithPlatformKey"`, is encrypted. The rule
 * asks for control over the key: `encryption.type` is
 * `EncryptionAtRestWithCustomerKey` or
 * `EncryptionAtRestWithPlatformAndCustomerKeys` (double encryption, any case),
 * and `encryption.diskEncryptionSetId` names the disk encryption set that holds
 * the key. A customer-key type with no set, which Azure rejects, fails. A type
 * or set given as an ARM expression is not judged.
 *
 * It has no Terraform face: the Terraform rules of the azure set read no
 * `azurerm_managed_disk`.
 *
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.compute/disks
 * (`Encryption.type`: `EncryptionAtRestWithCustomerKey`,
 * `EncryptionAtRestWithPlatformAndCustomerKeys` or
 * `EncryptionAtRestWithPlatformKey`; `Encryption.diskEncryptionSetId`:
 * "ResourceId of the disk encryption set to use for enabling encryption at rest.")
 */
import { describeRule } from "../../rule-description";

export const managedDiskEncryption = describeRule({
  key: "azure/managed-disk-encryption",
  cloud: "azure",
  types: { type: "string", diskEncryptionSetId: "string" },
  require: {
    all: [
      {
        any: [
          { attr: "type", op: "equals_ignore_case", value: "EncryptionAtRestWithCustomerKey" },
          { attr: "type", op: "equals_ignore_case", value: "EncryptionAtRestWithPlatformAndCustomerKeys" },
        ],
      },
      { attr: "diskEncryptionSetId", op: "is_not_empty" },
    ],
  },
  faces: {
    arm: {
      id: "AZR029",
      description: "Managed disk not encrypted with a customer-managed key — set encryption.type and diskEncryptionSetId",
      level: "warning",
      resources: [
        {
          type: "Microsoft.Compute/disks",
          attrs: { type: "properties.encryption.type", diskEncryptionSetId: "properties.encryption.diskEncryptionSetId" },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "pass",
      message:
        'Managed disk "{name}" is not encrypted with a customer-managed key — set encryption.type to "EncryptionAtRestWithCustomerKey" and encryption.diskEncryptionSetId to a disk encryption set',
    },
  },
});
