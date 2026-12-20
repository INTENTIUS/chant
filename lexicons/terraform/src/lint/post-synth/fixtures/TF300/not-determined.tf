# Written for TF300 (chant #5679).
# TF300: not determined. purge_protection_enabled comes from a variable.

variable "purge_protection" {
  type = bool
}

resource "azurerm_key_vault" "vault" {
  name                     = "orders-kv"
  location                 = "westeurope"
  resource_group_name      = "orders"
  tenant_id                = "00000000-0000-0000-0000-000000000000"
  sku_name                 = "standard"
  purge_protection_enabled = var.purge_protection
}
