# Written for TF409 (chant #5679).
# TF409: silent. A dedicated service account with the cloud-platform scope, the
# default account with narrow scopes, and a pool with no node_config.

resource "google_service_account" "nodes" {
  account_id = "gke-nodes"
}

resource "google_container_node_pool" "dedicated" {
  name    = "general"
  cluster = "main"

  node_config {
    service_account = google_service_account.nodes.email
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
  }
}

resource "google_container_node_pool" "narrow" {
  name    = "batch"
  cluster = "main"

  node_config {
    oauth_scopes = ["https://www.googleapis.com/auth/cloud-platform.read-only", "logging-write"]
  }
}

resource "google_container_node_pool" "bare" {
  name    = "spare"
  cluster = "main"
}
