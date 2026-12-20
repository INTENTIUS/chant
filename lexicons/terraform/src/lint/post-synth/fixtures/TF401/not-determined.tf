# Written for TF401 (chant #5679).
# TF401: two not determined. google_sql_database_instance.var reads a network
# from a variable; google_sql_database_instance.dynamic builds its networks in
# a dynamic block.

variable "cidr" {
  type = string
}

variable "networks" {
  type = list(string)
}

resource "google_sql_database_instance" "var" {
  name             = "orders"
  database_version = "POSTGRES_15"

  settings {
    tier = "db-f1-micro"

    ip_configuration {
      authorized_networks {
        name  = "input"
        value = var.cidr
      }
    }
  }
}

resource "google_sql_database_instance" "dynamic" {
  name             = "logs"
  database_version = "POSTGRES_15"

  settings {
    tier = "db-f1-micro"

    ip_configuration {
      dynamic "authorized_networks" {
        for_each = var.networks
        content {
          value = authorized_networks.value
        }
      }
    }
  }
}
