# Written for TF404 (chant #5679).
# TF404: not determined. Backups are off, and whether the instance is a replica
# comes from a variable.

variable "primary" {
  type = string
}

resource "google_sql_database_instance" "maybe_replica" {
  name                 = "orders-maybe"
  database_version     = "POSTGRES_15"
  master_instance_name = var.primary

  settings {
    tier = "db-f1-micro"
  }
}
