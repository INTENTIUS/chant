# Written for TF406 (chant #5679).
# TF406: not determined. workload_pool comes from a variable.

variable "project" {
  type = string
}

resource "google_container_cluster" "cluster" {
  name               = "orders"
  location           = "europe-west1"
  initial_node_count = 1

  workload_identity_config {
    workload_pool = "${var.project}.svc.id.goog"
  }
}
