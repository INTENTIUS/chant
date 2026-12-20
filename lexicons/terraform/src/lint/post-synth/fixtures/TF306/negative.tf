# Written for TF306 (chant #5679).
# TF306: silent. The cluster sets a network policy.

resource "azurerm_kubernetes_cluster" "secured" {
  name                = "orders-secured"
  location            = "westeurope"
  resource_group_name = "orders"
  dns_prefix          = "orders"

  network_profile {
    network_plugin = "azure"
    network_policy = "calico"
  }

  default_node_pool {
    name       = "default"
    node_count = 1
    vm_size    = "Standard_D2_v2"
  }

  identity {
    type = "SystemAssigned"
  }
}
