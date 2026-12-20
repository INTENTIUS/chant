# Written for TF312 (chant #5679).
# TF312: silent. One server's policy names it by reference; the other's by a
# literal id ending in the server's name.

resource "azurerm_mssql_server" "orders" {
  name                = "orders-sql"
  resource_group_name = "data"
  location            = "westeurope"
  version             = "12.0"
}

resource "azurerm_mssql_server_extended_auditing_policy" "orders" {
  server_id              = azurerm_mssql_server.orders.id
  log_monitoring_enabled = true
}

resource "azurerm_mssql_server" "billing" {
  name                = "billing-sql"
  resource_group_name = "data"
  location            = "westeurope"
  version             = "12.0"
}

resource "azurerm_mssql_server_extended_auditing_policy" "billing" {
  server_id              = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/data/providers/Microsoft.Sql/servers/billing-sql"
  log_monitoring_enabled = true
}
