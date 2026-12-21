/**
 * A VM whose OS disk is an unmanaged VHD: TF310 (Terraform, azure set), a port
 * of AZR023. Only the legacy `azurerm_virtual_machine` can express it: its
 * `storage_os_disk` is unmanaged when `vhd_uri` is set, and managed
 * otherwise. `azurerm_linux_virtual_machine` and
 * `azurerm_windows_virtual_machine` support only managed disks, so they are
 * not read.
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/virtual_machine#vhd_uri
 */
import { describeRule, type Condition } from "../../rule-description";
import { AZ_SEC } from "../authorities";

/** The OS disk is managed unless a VHD is named (`vhd`). AZR023 (`vmManagedDisk`) reads the same condition from ARM. */
export const MANAGED_OS_DISK: Condition = { not: { attr: "vhd", op: "is_not_empty" } };

export const vmUnmanagedOsDisk = describeRule({
  key: "azure/vm-unmanaged-os-disk",
  cloud: "azure",
  require: MANAGED_OS_DISK,
  faces: {
    terraform: {
      id: "TF310",
      description: "VM OS disk is an unmanaged VHD",
      level: "warning",
      resources: [{ type: "azurerm_virtual_machine", attrs: { vhd: "storage_os_disk.vhd_uri" } }],
      message: "sets `storage_os_disk.vhd_uri`, so the OS disk is an unmanaged VHD in a storage account. Use a managed disk (`managed_disk_type`), or move to `azurerm_linux_virtual_machine` or `azurerm_windows_virtual_machine`.",
      notDetermined: "TF310 does not evaluate expressions, so it cannot tell whether the OS disk is managed.",
      plan: {
        message: "plans `storage_os_disk.vhd_uri`, so the OS disk is an unmanaged VHD in a storage account. Use a managed disk (`managed_disk_type`), or move to `azurerm_linux_virtual_machine` or `azurerm_windows_virtual_machine`.",
        notDetermined: "so TF310 cannot tell whether the OS disk is managed. Make the value known at plan time.",
      },
      set: "azure",
      ports: ["AZR023"],
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "VM OS disk is an unmanaged VHD",
        remediation: "Replace `storage_os_disk.vhd_uri` with `managed_disk_type` on the `azurerm_virtual_machine`.",
        authority: [AZ_SEC],
        relation: "equivalent",
      },
    },
  },
});
