# Written for TF311 (chant #5679).
# TF311: not determined. The boot_diagnostics block comes from a dynamic block.

variable "diagnostics" {
  type = list(string)
}

resource "azurerm_linux_virtual_machine" "vm" {
  name                  = "vm"
  location              = "westeurope"
  resource_group_name   = "app"
  size                  = "Standard_B2s"
  admin_username        = "ops"
  network_interface_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Network/networkInterfaces/vm"]

  dynamic "boot_diagnostics" {
    for_each = var.diagnostics
    content {
      storage_account_uri = boot_diagnostics.value
    }
  }
}
