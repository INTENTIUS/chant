# Written for TF405 (chant #5679).
# TF405: one warning. direction is set to INGRESS and disabled to false.

resource "google_compute_firewall" "ingress" {
  name          = "allow-ssh"
  network       = "default"
  direction     = "INGRESS"
  disabled      = false
  source_ranges = ["0.0.0.0/0"]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}
