/**
 * A VM whose OS disk is an unmanaged VHD: AZR023 (ARM). The condition is
 * TF310's (`vmUnmanagedOsDisk`): the OS disk is unmanaged when it names a VHD
 * (`osDisk.vhd.uri`). An OS disk with no `managedDisk` block and no `vhd` is
 * created as a managed disk, so it passes. The two descriptions share the
 * condition (`MANAGED_OS_DISK`) and keep their own keys.
 *
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.compute/virtualmachines
 * (`OSDisk.vhd`: "The virtual hard disk."; `OSDisk.managedDisk`: "The managed disk parameters.")
 */
import { describeRule } from "../../rule-description";
import { MANAGED_OS_DISK } from "./vm-unmanaged-os-disk";

export const vmManagedDisk = describeRule({
  key: "azure/vm-managed-disk",
  cloud: "azure",
  require: MANAGED_OS_DISK,
  faces: {
    arm: {
      id: "AZR023",
      description: "VM OS disk is an unmanaged VHD — use a managed disk for better reliability and management",
      level: "warning",
      resources: [{ type: "Microsoft.Compute/virtualMachines", attrs: { vhd: "properties.storageProfile.osDisk.vhd.uri" }, expressionContainersAsAbsent: true }],
      unknown: "pass",
      message: 'VM "{name}" OS disk is an unmanaged VHD — remove storageProfile.osDisk.vhd so the OS disk is a managed disk',
    },
  },
});
