# Written for TF305 (chant #5679).
# TF305: one warning. azurerm_kubernetes_cluster.off turns Kubernetes RBAC off. The cluster that leaves
# it unset takes the provider default (true) and is silent.

resource "azurerm_kubernetes_cluster" "off" {
  name                = "orders-off"
  location            = "westeurope"
  resource_group_name = "orders"
  dns_prefix          = "orders"
  role_based_access_control_enabled = false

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
