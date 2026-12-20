# Written for TF208 (chant #5679).
# TF208: not determined. scan_on_push comes from a variable.

variable "scan" {
  type = bool
}

resource "aws_ecr_repository" "var" {
  name = "var"

  image_scanning_configuration {
    scan_on_push = var.scan
  }
}
