# Written for TF405 (chant #5679).
# TF405: silent. A private range, a rule matched on tags with no source_ranges,
# and three rules open to 0.0.0.0/0 that admit nothing: an egress rule, a deny
# rule and a disabled rule.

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

resource "google_compute_firewall" "egress" {
  name          = "allow-egress"
  network       = "default"
  direction     = "EGRESS"
  source_ranges = ["0.0.0.0/0"]

  allow {
    protocol = "tcp"
  }
}

resource "google_compute_firewall" "deny" {
  name          = "deny-all"
  network       = "default"
  source_ranges = ["0.0.0.0/0"]

  deny {
    protocol = "all"
  }
}

resource "google_compute_firewall" "disabled" {
  name          = "allow-web-off"
  network       = "default"
  disabled      = true
  source_ranges = ["0.0.0.0/0"]

  allow {
    protocol = "tcp"
  }
}
