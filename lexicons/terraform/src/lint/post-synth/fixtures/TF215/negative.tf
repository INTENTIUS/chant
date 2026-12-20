# Written for TF215 (chant #5679).
# TF215: silent. The EFS volume encrypts in transit; the host volume is not EFS.

resource "aws_ecs_task_definition" "app" {
  family                = "app"
  container_definitions = "[]"

  volume {
    name = "data"
    efs_volume_configuration {
      file_system_id     = "fs-0123456789abcdef0"
      transit_encryption = "ENABLED"
    }
  }

  volume {
    name      = "scratch"
    host_path = "/scratch"
  }
}
