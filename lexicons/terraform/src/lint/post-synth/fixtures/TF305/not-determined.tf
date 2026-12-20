# Written for TF305 (chant #5679).
# TF305: not determined. role_based_access_control_enabled comes from a variable.

variable "rbac" {
  type = bool
}

resource "azurerm_kubernetes_cluster" "cluster" {
  name                = "orders-cluster"
  location            = "westeurope"
  resource_group_name = "orders"
  dns_prefix          = "orders"
  role_based_access_control_enabled = var.rbac

  default_node_pool {
    name       = "default"
    node_count = 1
    vm_size    = "Standard_D2_v2"
  }

  identity {
    type = "SystemAssigned"
  }
}
