# Written for TF313 (chant #5679).
# TF313: not determined. The NIC's subnet comes from a variable, so a group may
# be associated with it in another root.

variable "subnet_id" {
  type = string
}

resource "azurerm_network_interface" "nic" {
  name                = "nic"
  location            = "westeurope"
  resource_group_name = "app"

  ip_configuration {
    name                          = "internal"
    subnet_id                     = var.subnet_id
    private_ip_address_allocation = "Dynamic"
  }
}
