# Written for TF309 (chant #5679).
# TF309: one warning. The database turns TDE off.

resource "azurerm_mssql_database" "warehouse" {
  name                                = "warehouse"
  server_id                           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/data/providers/Microsoft.Sql/servers/main"
  sku_name                            = "DW100c"
  transparent_data_encryption_enabled = false
}
