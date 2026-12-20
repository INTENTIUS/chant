# Written for TF303 (chant #5679).
# TF303: not determined. https_only comes from a variable.

variable "https_only" {
  type = bool
}

resource "azurerm_linux_web_app" "app" {
  name                = "orders-app"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"
  https_only = var.https_only

  site_config {}
}
