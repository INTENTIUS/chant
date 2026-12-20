# Written for TF404 (chant #5679).
# TF404: silent. Backups are on; the two read replicas take no backups of their own.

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

resource "google_sql_database_instance" "replica" {
  name                 = "orders-replica"
  database_version     = "POSTGRES_15"
  master_instance_name = google_sql_database_instance.on.name

  settings {
    tier = "db-f1-micro"
  }
}

resource "google_sql_database_instance" "named_replica" {
  name                 = "orders-replica-2"
  database_version     = "POSTGRES_15"
  master_instance_name = "orders"

  settings {
    tier = "db-f1-micro"
  }
}
