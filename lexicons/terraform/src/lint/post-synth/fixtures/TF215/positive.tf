# Written for TF215 (chant #5679).
# TF215: two warnings on one task definition. Volume data omits transit_encryption,
# which defaults to DISABLED; volume logs sets DISABLED. The host volume scratch is not EFS.

resource "aws_ecs_task_definition" "app" {
  family                = "app"
  container_definitions = "[]"

  volume {
    name = "data"
    efs_volume_configuration {
      file_system_id = "fs-0123456789abcdef0"
    }
  }

  volume {
    name = "logs"
    efs_volume_configuration {
      file_system_id     = "fs-0123456789abcdef0"
      transit_encryption = "DISABLED"
    }
  }

  volume {
    name      = "scratch"
    host_path = "/scratch"
  }
}
