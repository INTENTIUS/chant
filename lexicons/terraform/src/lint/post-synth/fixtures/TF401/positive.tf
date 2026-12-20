# Written for TF401 (chant #5679).
# TF401: one warning, for authorized network 1. Network 2 is private.

resource "google_sql_database_instance" "db" {
  name             = "orders"
  database_version = "POSTGRES_15"
  region           = "europe-west1"

  settings {
    tier = "db-f1-micro"

    ip_configuration {
      ipv4_enabled = true

      authorized_networks {
        name  = "anyone"
        value = "0.0.0.0/0"
      }

      authorized_networks {
        name  = "office"
        value = "10.0.0.0/8"
      }
    }
  }
}
