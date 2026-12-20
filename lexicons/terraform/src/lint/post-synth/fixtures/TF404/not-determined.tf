# Written for TF404 (chant #5679).
# TF404: not determined. backup_configuration.enabled comes from a variable.

variable "backups" {
  type = bool
}

resource "google_sql_database_instance" "db" {
  name             = "orders"
  database_version = "POSTGRES_15"

  settings {
    tier = "db-f1-micro"

    backup_configuration {
      enabled = var.backups
    }
  }
}
