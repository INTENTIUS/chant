# Written for TF409 (chant #5679).
# TF409: two warnings. Both pools have the cloud-platform scope on the default
# service account: one leaves service_account unset, the other names "default".

resource "google_container_node_pool" "unset" {
  name    = "general"
  cluster = "main"

  node_config {
    oauth_scopes = ["https://www.googleapis.com/auth/cloud-platform"]
  }
}

resource "google_container_node_pool" "named" {
  name    = "batch"
  cluster = "main"

  node_config {
    service_account = "default"
    oauth_scopes    = ["cloud-platform"]
  }
}
