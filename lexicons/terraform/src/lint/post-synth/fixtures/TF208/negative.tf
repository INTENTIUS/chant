# Written for TF208 (chant #5679).
# TF208: silent. Scanning on push.

resource "aws_ecr_repository" "on" {
  name = "on"

  image_scanning_configuration {
    scan_on_push = true
  }
}
