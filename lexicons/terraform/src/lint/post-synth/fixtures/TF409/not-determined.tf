# Written for TF409 (chant #5679).
# TF409: not determined. The pool has the cloud-platform scope, and its service
# account comes from a variable.

variable "service_account" {
  type = string
}

resource "google_container_node_pool" "pool" {
  name    = "general"
  cluster = "main"

  node_config {
    service_account = var.service_account
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
  }
}
