# Written for TF208 (chant #5679, #5692).
# TF208: not determined. scan_on_push comes from a variable on aws_ecr_repository.var; aws_ecr_repository.filtered does not scan on push, and the registry scanning filter comes from a variable.

variable "scan" {
  type = bool
}

variable "filter" {
  type = string
}

resource "aws_ecr_repository" "var" {
  name = "var"

  image_scanning_configuration {
    scan_on_push = var.scan
  }
}

resource "aws_ecr_registry_scanning_configuration" "from_var" {
  scan_type = "BASIC"

  rule {
    scan_frequency = "SCAN_ON_PUSH"
    repository_filter {
      filter      = var.filter
      filter_type = "WILDCARD"
    }
  }
}

resource "aws_ecr_repository" "filtered" {
  name = "filtered"
}
