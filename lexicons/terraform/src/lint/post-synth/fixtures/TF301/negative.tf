# Written for TF301 (chant #5679).
# TF301: silent. Public access is off, or left at the provider default (false).

resource "azurerm_storage_account" "closed" {
  name                     = "ordersclosed"
  location                 = "westeurope"
  resource_group_name      = "orders"
  account_tier             = "Standard"
  account_replication_type = "LRS"
  allow_nested_items_to_be_public = false
}

resource "azurerm_storage_account" "default" {
  name                     = "ordersdefault"
  location                 = "westeurope"
  resource_group_name      = "orders"
  account_tier             = "Standard"
  account_replication_type = "LRS"
}
