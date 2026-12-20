# Written for TF304 (chant #5679).
# TF304: four warnings, one per app resource type. Each sets a version below 1.2.

resource "azurerm_linux_web_app" "linux_web" {
  name                = "orders-linux_web"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"

  site_config {
    minimum_tls_version = "1.0"
  }
}

resource "azurerm_windows_web_app" "windows_web" {
  name                = "orders-windows_web"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"

  site_config {
    minimum_tls_version = "1.1"
  }
}

resource "azurerm_linux_function_app" "linux_fn" {
  name                = "orders-linux_fn"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"
  storage_account_name       = "ordersstore"
  storage_account_access_key = "placeholder"

  site_config {
    minimum_tls_version = "1.0"
  }
}

resource "azurerm_windows_function_app" "windows_fn" {
  name                = "orders-windows_fn"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"
  storage_account_name       = "ordersstore"
  storage_account_access_key = "placeholder"

  site_config {
    minimum_tls_version = "1.1"
  }
}
