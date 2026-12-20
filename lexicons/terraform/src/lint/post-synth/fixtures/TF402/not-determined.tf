# Written for TF402 (chant #5679).
# TF402: not determined. uniform_bucket_level_access comes from a variable.

variable "uniform" {
  type = bool
}

resource "google_storage_bucket" "bucket" {
  name                        = "orders"
  location                    = "EU"
  uniform_bucket_level_access = var.uniform
}
