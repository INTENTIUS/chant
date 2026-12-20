# Written for TF403 (chant #5679).
# TF403: silent. Versioning is on.

resource "google_storage_bucket" "on" {
  name     = "orders"
  location = "EU"

  versioning {
    enabled = true
  }
}
