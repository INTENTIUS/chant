/**
 * A VM whose OS disk is not a managed disk: AZR023 (ARM). It has no Terraform
 * face: `azurerm_linux_virtual_machine` and `azurerm_windows_virtual_machine`
 * support only managed disks, and the legacy `azurerm_virtual_machine` states
 * the condition over three attributes, not one.
 */
import { describeRule } from "../../rule-description";

export const vmManagedDisk = describeRule({
  key: "azure/vm-managed-disk",
  cloud: "azure",
  require: { attr: "managedDisk", op: "truthy" },
  faces: {
    arm: {
      id: "AZR023",
      description: "VM missing managed disk — use managed disks for better reliability and management",
      level: "warning",
      resources: [
        { type: "Microsoft.Compute/virtualMachines", attrs: { managedDisk: "properties.storageProfile.osDisk.managedDisk" }, expressionContainersAsAbsent: true },
      ],
      unknown: "pass",
      message: 'VM "{name}" OS disk does not use managed disks — add managedDisk configuration to storageProfile.osDisk',
    },
  },
});
