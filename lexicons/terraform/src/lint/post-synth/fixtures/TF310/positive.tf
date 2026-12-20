# Written for TF310 (chant #5679).
# TF310: one warning. The OS disk is a VHD in a storage account.

resource "azurerm_virtual_machine" "legacy" {
  name                  = "legacy"
  location              = "westeurope"
  resource_group_name   = "app"
  network_interface_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Network/networkInterfaces/legacy"]
  vm_size               = "Standard_B2s"

  storage_os_disk {
    name          = "legacy-os"
    create_option = "FromImage"
    vhd_uri       = "https://legacystore.blob.core.windows.net/vhds/legacy-os.vhd"
  }
}
