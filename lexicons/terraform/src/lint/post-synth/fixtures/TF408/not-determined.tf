# Written for TF408 (chant #5679).
# TF408: not determined. The key comes from a variable, which may be empty.

variable "key" {
  type = string
}

resource "google_storage_bucket" "bucket" {
  name     = "orders-archive"
  location = "EU"

  encryption {
    default_kms_key_name = var.key
  }
}
