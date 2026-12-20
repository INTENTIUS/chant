# Written for TF404 (chant #5679).
# TF404: silent. Backups are on.

resource "google_sql_database_instance" "on" {
  name             = "orders"
  database_version = "POSTGRES_15"

  settings {
    tier = "db-f1-micro"

    backup_configuration {
      enabled = true
    }
  }
}
