# Written for TF405 (chant #5679).
# TF405: silent. A private range, and a rule matched on tags with no source_ranges.

resource "google_compute_firewall" "private" {
  name          = "allow-internal"
  network       = "default"
  source_ranges = ["10.0.0.0/8"]

  allow {
    protocol = "tcp"
  }
}

resource "google_compute_firewall" "tagged" {
  name        = "allow-tagged"
  network     = "default"
  source_tags = ["web"]

  allow {
    protocol = "tcp"
  }
}
