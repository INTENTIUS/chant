# Written for TF401 (chant #5679).
# TF401: silent. A private authorized network, and an instance with no
# ip_configuration at all.

resource "google_sql_database_instance" "private" {
  name             = "orders"
  database_version = "POSTGRES_15"

  settings {
    tier = "db-f1-micro"

    ip_configuration {
      authorized_networks {
        name  = "office"
        value = "10.0.0.0/8"
      }
    }
  }
}

resource "google_sql_database_instance" "bare" {
  name             = "logs"
  database_version = "POSTGRES_15"

  settings {
    tier = "db-f1-micro"
  }
}
