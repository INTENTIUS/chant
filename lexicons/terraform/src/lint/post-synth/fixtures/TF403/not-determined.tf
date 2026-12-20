# Written for TF403 (chant #5679).
# TF403: not determined. versioning.enabled comes from a variable.

variable "versioned" {
  type = bool
}

resource "google_storage_bucket" "bucket" {
  name     = "orders"
  location = "EU"

  versioning {
    enabled = var.versioned
  }
}
