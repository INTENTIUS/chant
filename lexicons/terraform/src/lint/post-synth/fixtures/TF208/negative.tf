# Written for TF208 (chant #5679, #5692).
# TF208: silent. aws_ecr_repository.on scans on push; aws_ecr_repository.registry does not, but the registry scanning configuration on its Region scans every repository on push (filter "*").

resource "aws_ecr_repository" "on" {
  name = "on"

  image_scanning_configuration {
    scan_on_push = true
  }
}

resource "aws_ecr_registry_scanning_configuration" "all" {
  scan_type = "ENHANCED"

  rule {
    scan_frequency = "CONTINUOUS_SCAN"
    repository_filter {
      filter      = "*"
      filter_type = "WILDCARD"
    }
  }
}

resource "aws_ecr_repository" "registry" {
  name = "registry"
}
