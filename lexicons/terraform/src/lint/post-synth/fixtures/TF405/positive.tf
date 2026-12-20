# Written for TF405 (chant #5679).
# TF405: one warning. google_compute_firewall.open lists 0.0.0.0/0 among its source_ranges.

resource "google_compute_firewall" "open" {
  name          = "allow-web"
  network       = "default"
  source_ranges = ["10.0.0.0/8", "0.0.0.0/0"]

  allow {
    protocol = "tcp"
    ports    = ["443"]
  }
}
