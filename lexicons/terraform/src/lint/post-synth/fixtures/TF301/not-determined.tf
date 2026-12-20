# Written for TF301 (chant #5679).
# TF301: not determined. allow_nested_items_to_be_public comes from a variable.

variable "public_blobs" {
  type = bool
}

resource "azurerm_storage_account" "account" {
  name                     = "ordersaccount"
  location                 = "westeurope"
  resource_group_name      = "orders"
  account_tier             = "Standard"
  account_replication_type = "LRS"
  allow_nested_items_to_be_public = var.public_blobs
}
