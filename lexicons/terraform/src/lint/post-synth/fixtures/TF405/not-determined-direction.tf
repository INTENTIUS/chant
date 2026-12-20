# Written for TF405 (chant #5679).
# TF405: not determined. The rule is open to 0.0.0.0/0, and its direction comes
# from a variable.

variable "direction" {
  type = string
}

resource "google_compute_firewall" "either" {
  name          = "allow-web"
  network       = "default"
  direction     = var.direction
  source_ranges = ["0.0.0.0/0"]

  allow {
    protocol = "tcp"
  }
}
