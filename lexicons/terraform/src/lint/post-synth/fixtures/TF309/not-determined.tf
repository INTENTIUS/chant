# Written for TF309 (chant #5679).
# TF309: not determined. transparent_data_encryption_enabled comes from a variable.

variable "tde" {
  type = bool
}

resource "azurerm_mssql_database" "db" {
  name                                = "orders"
  server_id                           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/data/providers/Microsoft.Sql/servers/main"
  transparent_data_encryption_enabled = var.tde
}
