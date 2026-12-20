# Written for TF405 (chant #5679).
# TF405: not determined. source_ranges comes from a variable.

variable "ranges" {
  type = list(string)
}

resource "google_compute_firewall" "rule" {
  name          = "allow-web"
  network       = "default"
  source_ranges = var.ranges

  allow {
    protocol = "tcp"
  }
}
