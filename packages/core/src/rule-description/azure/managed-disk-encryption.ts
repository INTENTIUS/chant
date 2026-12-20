/**
 * A managed disk with no `encryption` block: AZR029 (ARM). It has no
 * Terraform face: Azure encrypts every managed disk with a platform key, and
 * `azurerm_managed_disk` has no attribute that states the ARM `encryption`
 * object, so the condition cannot be false there.
 */
import { describeRule } from "../../rule-description";

export const managedDiskEncryption = describeRule({
  key: "azure/managed-disk-encryption",
  cloud: "azure",
  require: { attr: "encryption", op: "truthy" },
  faces: {
    arm: {
      id: "AZR029",
      description: "Managed disk missing encryption — enable encryption to protect data at rest",
      level: "warning",
      resources: [{ type: "Microsoft.Compute/disks", attrs: { encryption: "properties.encryption" }, expressionContainersAsAbsent: true }],
      unknown: "pass",
      message:
        'Managed disk "{name}" does not have encryption configured — set encryption.type to "EncryptionAtRestWithPlatformKey" or use customer-managed keys',
    },
  },
});
