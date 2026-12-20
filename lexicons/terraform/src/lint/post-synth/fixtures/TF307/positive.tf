# Written for TF307 (chant #5679).
# TF307: one warning. azurerm_container_registry.shared enables the admin user. The registry that leaves
# admin_enabled unset takes the provider default (false) and is silent.

resource "azurerm_container_registry" "shared" {
  name                = "ordersshared"
  location            = "westeurope"
  resource_group_name = "orders"
  sku                 = "Standard"
  admin_enabled = true
}

resource "azurerm_container_registry" "default" {
  name                = "ordersdefault"
  location            = "westeurope"
  resource_group_name = "orders"
  sku                 = "Standard"
}
