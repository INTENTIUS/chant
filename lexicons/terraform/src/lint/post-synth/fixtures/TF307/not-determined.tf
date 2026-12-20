# Written for TF307 (chant #5679).
# TF307: not determined. admin_enabled comes from a variable.

variable "admin" {
  type = bool
}

resource "azurerm_container_registry" "registry" {
  name                = "ordersregistry"
  location            = "westeurope"
  resource_group_name = "orders"
  sku                 = "Standard"
  admin_enabled = var.admin
}
