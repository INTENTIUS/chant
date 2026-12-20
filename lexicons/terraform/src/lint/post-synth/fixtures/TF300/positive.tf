# Written for TF300 (chant #5679).
# TF300: one warning. azurerm_key_vault.vault leaves purge protection at its
# default (false).

resource "azurerm_key_vault" "vault" {
  name                = "orders-kv"
  location            = "westeurope"
  resource_group_name = "orders"
  tenant_id           = "00000000-0000-0000-0000-000000000000"
  sku_name            = "standard"
}
