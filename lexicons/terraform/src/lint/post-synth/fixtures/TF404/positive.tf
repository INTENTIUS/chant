# Written for TF404 (chant #5679).
# TF404: two warnings. google_sql_database_instance.unset has no backup_configuration;
# google_sql_database_instance.off sets enabled = false.

resource "google_sql_database_instance" "unset" {
  name             = "orders-unset"
  database_version = "POSTGRES_15"

  settings {
    tier = "db-f1-micro"
  }
}

resource "google_sql_database_instance" "off" {
  name             = "orders-off"
  database_version = "POSTGRES_15"

  settings {
    tier = "db-f1-micro"

    backup_configuration {
      enabled = false
    }
  }
}
