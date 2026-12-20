# Written for TF312 (chant #5679).
# TF312: not determined. The only auditing policy names its server through a
# variable, so it may be this server's.

variable "server_id" {
  type = string
}

resource "azurerm_mssql_server" "db" {
  name                = "orders-sql"
  resource_group_name = "data"
  location            = "westeurope"
  version             = "12.0"
}

resource "azurerm_mssql_server_extended_auditing_policy" "audit" {
  server_id              = var.server_id
  log_monitoring_enabled = true
}
