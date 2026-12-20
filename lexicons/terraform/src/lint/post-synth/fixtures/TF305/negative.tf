# Written for TF305 (chant #5679).
# TF305: silent. RBAC is on, or left at the provider default (true).

resource "azurerm_kubernetes_cluster" "on" {
  name                = "orders-on"
  location            = "westeurope"
  resource_group_name = "orders"
  dns_prefix          = "orders"
  role_based_access_control_enabled = true

  default_node_pool {
    name       = "default"
    node_count = 1
    vm_size    = "Standard_D2_v2"
  }

  identity {
    type = "SystemAssigned"
  }
}

resource "azurerm_kubernetes_cluster" "default" {
  name                = "orders-default"
  location            = "westeurope"
  resource_group_name = "orders"
  dns_prefix          = "orders"

  default_node_pool {
    name       = "default"
    node_count = 1
    vm_size    = "Standard_D2_v2"
  }

  identity {
    type = "SystemAssigned"
  }
}
