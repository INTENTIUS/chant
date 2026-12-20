# Written for TF312 (chant #5679).
# TF312: two warnings. azurerm_mssql_server.bare has no auditing policy;
# azurerm_mssql_server.off has one that sets enabled = false.

resource "azurerm_mssql_server" "bare" {
  name                = "orders-sql"
  resource_group_name = "data"
  location            = "westeurope"
  version             = "12.0"
}

resource "azurerm_mssql_server" "off" {
  name                = "billing-sql"
  resource_group_name = "data"
  location            = "westeurope"
  version             = "12.0"
}

resource "azurerm_mssql_server_extended_auditing_policy" "off" {
  server_id = azurerm_mssql_server.off.id
  enabled   = false
}
