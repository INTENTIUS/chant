# Written for TF403 (chant #5679).
# TF403: two warnings. google_storage_bucket.unset has no versioning block;
# google_storage_bucket.off sets enabled = false.

resource "google_storage_bucket" "unset" {
  name     = "orders-unset"
  location = "EU"
}

resource "google_storage_bucket" "off" {
  name     = "orders-off"
  location = "EU"

  versioning {
    enabled = false
  }
}
