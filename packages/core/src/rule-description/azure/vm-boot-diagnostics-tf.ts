/**
 * A VM without boot diagnostics: TF311 (Terraform, azure set), a port of
 * AZR024. In `azurerm_linux_virtual_machine` and
 * `azurerm_windows_virtual_machine` boot diagnostics are on when a
 * `boot_diagnostics` block exists (an empty one uses a managed storage
 * account), so the condition is "block present". The legacy
 * `azurerm_virtual_machine` also needs the block's `enabled = true`; the
 * modern resources have no `enabled`, so that path reads absent there and
 * takes the default `true`.
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/linux_virtual_machine#boot_diagnostics
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/virtual_machine#boot_diagnostics
 */
import { describeRule } from "../../rule-description";
import { AZ_SEC } from "../authorities";

const MODERN = ["azurerm_linux_virtual_machine", "azurerm_windows_virtual_machine"];

export const vmBootDiagnosticsTf = describeRule({
  key: "azure/vm-boot-diagnostics-tf",
  cloud: "azure",
  types: { enabled: "bool" },
  require: { all: [{ attr: "block", op: "is_not_empty" }, { not: { attr: "enabled", op: "is_false" } }] },
  faces: {
    terraform: {
      id: "TF311",
      description: "VM without boot diagnostics",
      level: "warning",
      resources: [
        ...MODERN.map((type) => ({ type, attrs: { block: "boot_diagnostics", enabled: "boot_diagnostics.enabled" }, defaults: { enabled: true } })),
        { type: "azurerm_virtual_machine", attrs: { block: "boot_diagnostics", enabled: "boot_diagnostics.enabled" } },
      ],
      message: "has no `boot_diagnostics` block (or sets `enabled = false` in it), so a VM that fails to start leaves no console output or screenshot. Add `boot_diagnostics {}`.",
      notDetermined: "TF311 does not evaluate expressions, so it cannot tell whether boot diagnostics are on.",
      plan: {
        message: "plans no `boot_diagnostics` block (or `enabled = false` in it), so a VM that fails to start leaves no console output or screenshot. Add `boot_diagnostics {}`.",
        notDetermined: "so TF311 cannot tell whether boot diagnostics are on. Make the value known at plan time.",
      },
      set: "azure",
      ports: ["AZR024"],
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "VM without boot diagnostics",
        remediation: "Add a `boot_diagnostics` block to the VM (with `enabled = true` on the legacy `azurerm_virtual_machine`).",
        authority: [AZ_SEC],
        relation: "equivalent",
      },
    },
  },
});
