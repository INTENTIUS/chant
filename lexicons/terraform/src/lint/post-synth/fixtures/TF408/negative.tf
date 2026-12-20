# Written for TF408 (chant #5679).
# TF408: silent. The bucket names a key managed in this root; the SQL instance
# names one by its full path.

resource "google_kms_crypto_key" "data" {
  name     = "data"
  key_ring = "projects/demo/locations/europe-west1/keyRings/main"
}

resource "google_storage_bucket" "sealed" {
  name     = "orders-archive"
  location = "EU"

  encryption {
    default_kms_key_name = google_kms_crypto_key.data.id
  }
}

resource "google_sql_database_instance" "sealed" {
  name                = "orders"
  database_version    = "POSTGRES_15"
  encryption_key_name = "projects/demo/locations/europe-west1/keyRings/main/cryptoKeys/data"

  settings {
    tier = "db-f1-micro"
  }
}
