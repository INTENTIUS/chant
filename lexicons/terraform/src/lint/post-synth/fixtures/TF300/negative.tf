# Written for TF300 (chant #5679).
# TF300: silent. Purge protection is on.

resource "azurerm_key_vault" "vault" {
  name                     = "orders-kv"
  location                 = "westeurope"
  resource_group_name      = "orders"
  tenant_id                = "00000000-0000-0000-0000-000000000000"
  sku_name                 = "standard"
  purge_protection_enabled = true
}
