# Written for TF306 (chant #5679).
# TF306: two warnings. One cluster has no network_profile block; the other sets one without a network_policy.

resource "azurerm_kubernetes_cluster" "bare" {
  name                = "orders-bare"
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

resource "azurerm_kubernetes_cluster" "profile" {
  name                = "orders-profile"
  location            = "westeurope"
  resource_group_name = "orders"
  dns_prefix          = "orders"

  network_profile {
    network_plugin = "azure"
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
