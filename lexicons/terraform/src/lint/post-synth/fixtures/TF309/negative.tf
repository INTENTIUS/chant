# Written for TF309 (chant #5679).
# TF309: silent. TDE is left at its default, or set on.

resource "azurerm_mssql_database" "orders" {
  name      = "orders"
  server_id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/data/providers/Microsoft.Sql/servers/main"
}

resource "azurerm_mssql_database" "billing" {
  name                                = "billing"
  server_id                           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/data/providers/Microsoft.Sql/servers/main"
  transparent_data_encryption_enabled = true
}
