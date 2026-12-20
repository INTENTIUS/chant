# Written for TF310 (chant #5679).
# TF310: silent. The OS disk is managed.

resource "azurerm_virtual_machine" "managed" {
  name                  = "managed"
  location              = "westeurope"
  resource_group_name   = "app"
  network_interface_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Network/networkInterfaces/managed"]
  vm_size               = "Standard_B2s"

  storage_os_disk {
    name              = "managed-os"
    create_option     = "FromImage"
    managed_disk_type = "Premium_LRS"
  }
}
