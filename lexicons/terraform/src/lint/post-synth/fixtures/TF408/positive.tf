# Written for TF408 (chant #5679).
# TF408: two warnings. The bucket and the SQL instance name no Cloud KMS key.

resource "google_storage_bucket" "plain" {
  name     = "orders-archive"
  location = "EU"
}

resource "google_sql_database_instance" "plain" {
  name             = "orders"
  database_version = "POSTGRES_15"

  settings {
    tier = "db-f1-micro"
  }
}
