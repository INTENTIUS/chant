# Written for TF306 (chant #5679).
# TF306: not determined. network_policy comes from a variable.

variable "policy" {
  type = string
}

resource "azurerm_kubernetes_cluster" "cluster" {
  name                = "orders-cluster"
  location            = "westeurope"
  resource_group_name = "orders"
  dns_prefix          = "orders"

  network_profile {
    network_plugin = "azure"
    network_policy = var.policy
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
