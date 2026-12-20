# Written for TF311 (chant #5679).
# TF311: two warnings. The Linux VM has no boot_diagnostics block; the legacy VM
# has one with enabled = false.

resource "azurerm_linux_virtual_machine" "web" {
  name                  = "web"
  location              = "westeurope"
  resource_group_name   = "app"
  size                  = "Standard_B2s"
  admin_username        = "ops"
  network_interface_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Network/networkInterfaces/web"]
}

resource "azurerm_virtual_machine" "legacy" {
  name                  = "legacy"
  location              = "westeurope"
  resource_group_name   = "app"
  network_interface_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Network/networkInterfaces/legacy"]
  vm_size               = "Standard_B2s"

  boot_diagnostics {
    enabled     = false
    storage_uri = "https://diagstore.blob.core.windows.net/"
  }
}
