# Written for TF302 (chant #5679).
# TF302: not determined. The identity type comes from a variable.

variable "identity_type" {
  type = string
}

resource "azurerm_linux_web_app" "app" {
  name                = "orders-app"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"
  identity {
    type = var.identity_type
  }

  site_config {}
}
