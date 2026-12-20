# Written for TF402 (chant #5679).
# TF402: two warnings. google_storage_bucket.unset omits uniform_bucket_level_access;
# google_storage_bucket.off sets it to false.

resource "google_storage_bucket" "unset" {
  name     = "orders-unset"
  location = "EU"
}

resource "google_storage_bucket" "off" {
  name                        = "orders-off"
  location                    = "EU"
  uniform_bucket_level_access = false
}
