# Written for TF208 (chant #5679, #5692).
# TF208: two errors. aws_ecr_repository.plain has no image_scanning_configuration; aws_ecr_repository.off sets scan_on_push = false.
# The registry scanning configuration scans only repositories matching "prod-*", which does not cover every repository.

resource "aws_ecr_registry_scanning_configuration" "narrow" {
  scan_type = "BASIC"

  rule {
    scan_frequency = "SCAN_ON_PUSH"
    repository_filter {
      filter      = "prod-*"
      filter_type = "WILDCARD"
    }
  }
}

resource "aws_ecr_repository" "plain" {
  name = "plain"
}

resource "aws_ecr_repository" "off" {
  name = "off"

  image_scanning_configuration {
    scan_on_push = false
  }
}
