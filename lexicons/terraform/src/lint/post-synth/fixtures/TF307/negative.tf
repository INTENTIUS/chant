# Written for TF307 (chant #5679).
# TF307: silent. The admin user is off, or left at the provider default (false).

resource "azurerm_container_registry" "closed" {
  name                = "ordersclosed"
  location            = "westeurope"
  resource_group_name = "orders"
  sku                 = "Standard"
  admin_enabled = false
}

resource "azurerm_container_registry" "default" {
  name                = "ordersdefault"
  location            = "westeurope"
  resource_group_name = "orders"
  sku                 = "Standard"
}
