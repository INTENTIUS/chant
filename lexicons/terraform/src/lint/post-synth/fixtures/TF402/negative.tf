# Written for TF402 (chant #5679).
# TF402: silent. Uniform bucket-level access is on.

resource "google_storage_bucket" "on" {
  name                        = "orders"
  location                    = "EU"
  uniform_bucket_level_access = true
}
