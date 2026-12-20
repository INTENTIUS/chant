# Written for TF303 (chant #5679).
# TF303: silent. Every app sets https_only = true.

resource "azurerm_linux_web_app" "linux_web" {
  name                = "orders-linux_web"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"
  https_only = true

  site_config {}
}

resource "azurerm_windows_web_app" "windows_web" {
  name                = "orders-windows_web"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"
  https_only = true

  site_config {}
}

resource "azurerm_linux_function_app" "linux_fn" {
  name                = "orders-linux_fn"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"
  storage_account_name       = "ordersstore"
  storage_account_access_key = "placeholder"
  https_only = true

  site_config {}
}

resource "azurerm_windows_function_app" "windows_fn" {
  name                = "orders-windows_fn"
  location            = "westeurope"
  resource_group_name = "orders"
  service_plan_id     = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/orders/providers/Microsoft.Web/serverFarms/orders"
  storage_account_name       = "ordersstore"
  storage_account_access_key = "placeholder"
  https_only = true

  site_config {}
}
