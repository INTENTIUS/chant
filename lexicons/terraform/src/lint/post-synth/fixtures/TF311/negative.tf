# Written for TF311 (chant #5679).
# TF311: silent. An empty boot_diagnostics block (managed storage), one with a
# storage account, and a legacy VM with enabled = true.

resource "azurerm_linux_virtual_machine" "web" {
  name                  = "web"
  location              = "westeurope"
  resource_group_name   = "app"
  size                  = "Standard_B2s"
  admin_username        = "ops"
  network_interface_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Network/networkInterfaces/web"]

  boot_diagnostics {}
}

resource "azurerm_windows_virtual_machine" "app" {
  name                  = "app"
  location              = "westeurope"
  resource_group_name   = "app"
  size                  = "Standard_B2s"
  admin_username        = "ops"
  network_interface_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Network/networkInterfaces/app"]

  boot_diagnostics {
    storage_account_uri = "https://diagstore.blob.core.windows.net/"
  }
}

resource "azurerm_virtual_machine" "legacy" {
  name                  = "legacy"
  location              = "westeurope"
  resource_group_name   = "app"
  network_interface_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Network/networkInterfaces/legacy"]
  vm_size               = "Standard_B2s"

  boot_diagnostics {
    enabled     = true
    storage_uri = "https://diagstore.blob.core.windows.net/"
  }
}
