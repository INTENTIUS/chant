# Written for TF301 (chant #5679).
# TF301: one warning. azurerm_storage_account.public allows public blobs. The account that leaves the
# attribute unset takes the provider default (false) and is silent.

resource "azurerm_storage_account" "public" {
  name                     = "orderspublic"
  location                 = "westeurope"
  resource_group_name      = "orders"
  account_tier             = "Standard"
  account_replication_type = "LRS"
  allow_nested_items_to_be_public = true
}

resource "azurerm_storage_account" "default" {
  name                     = "ordersdefault"
  location                 = "westeurope"
  resource_group_name      = "orders"
  account_tier             = "Standard"
  account_replication_type = "LRS"
}
