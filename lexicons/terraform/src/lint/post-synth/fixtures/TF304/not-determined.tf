# Written for TF304 (chant #5679).
# TF304: not determined. The minimum TLS version comes from a variable.

variable "min_tls" {
  type = string
}

resource "azurerm_linux_web_app" "app" {
  name                = "orders-app"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"

  site_config {
    minimum_tls_version = var.min_tls
  }
}
