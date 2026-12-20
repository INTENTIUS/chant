# Written for TF215 (chant #5679).
# TF215: not determined. transit_encryption comes from a variable.

variable "transit" {
  type = string
}

resource "aws_ecs_task_definition" "var" {
  family                = "app"
  container_definitions = "[]"

  volume {
    name = "data"
    efs_volume_configuration {
      file_system_id     = "fs-0123456789abcdef0"
      transit_encryption = var.transit
    }
  }
}
