# Written for TF310 (chant #5679).
# TF310: not determined. vhd_uri comes from a variable, which may be null.

variable "vhd_uri" {
  type    = string
  default = null
}

resource "azurerm_virtual_machine" "vm" {
  name                  = "vm"
  location              = "westeurope"
  resource_group_name   = "app"
  network_interface_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Network/networkInterfaces/vm"]
  vm_size               = "Standard_B2s"

  storage_os_disk {
    name          = "vm-os"
    create_option = "FromImage"
    vhd_uri       = var.vhd_uri
  }
}
