/**
 * A VM without boot diagnostics: AZR024 (ARM). It has no Terraform face: in
 * `azurerm_linux_virtual_machine` and `azurerm_windows_virtual_machine` boot
 * diagnostics are on when a `boot_diagnostics` block exists, which is a
 * different condition from the ARM `enabled` flag, and the legacy
 * `azurerm_virtual_machine` is deprecated.
 */
import { describeRule } from "../../rule-description";

export const vmBootDiagnostics = describeRule({
  key: "azure/vm-boot-diagnostics",
  cloud: "azure",
  require: { attr: "bootDiagnostics", op: "equals", value: true },
  faces: {
    arm: {
      id: "AZR024",
      description: "VM missing boot diagnostics — enable for troubleshooting startup failures",
      level: "warning",
      resources: [
        {
          type: "Microsoft.Compute/virtualMachines",
          attrs: { bootDiagnostics: "properties.diagnosticsProfile.bootDiagnostics.enabled" },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "fail",
      message: 'VM "{name}" does not have boot diagnostics enabled — set diagnosticsProfile.bootDiagnostics.enabled to true',
    },
  },
});
