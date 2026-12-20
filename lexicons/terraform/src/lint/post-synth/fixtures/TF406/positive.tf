# Written for TF406 (chant #5679).
# TF406: two warnings. google_container_cluster.unset has no workload_identity_config;
# google_container_cluster.empty sets workload_pool to the empty string.

resource "google_container_cluster" "unset" {
  name               = "orders-unset"
  location           = "europe-west1"
  initial_node_count = 1
}

resource "google_container_cluster" "empty" {
  name               = "orders-empty"
  location           = "europe-west1"
  initial_node_count = 1

  workload_identity_config {
    workload_pool = ""
  }
}
