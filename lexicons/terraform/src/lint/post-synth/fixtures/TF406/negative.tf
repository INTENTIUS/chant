# Written for TF406 (chant #5679).
# TF406: silent. The cluster sets a workload pool.

resource "google_container_cluster" "wi" {
  name               = "orders"
  location           = "europe-west1"
  initial_node_count = 1

  workload_identity_config {
    workload_pool = "my-project.svc.id.goog"
  }
}
