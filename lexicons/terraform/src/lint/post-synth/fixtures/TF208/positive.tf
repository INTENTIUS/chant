# Written for TF208 (chant #5679).
# TF208: two errors. aws_ecr_repository.plain has no image_scanning_configuration; aws_ecr_repository.off sets scan_on_push = false.

resource "aws_ecr_repository" "plain" {
  name = "plain"
}

resource "aws_ecr_repository" "off" {
  name = "off"

  image_scanning_configuration {
    scan_on_push = false
  }
}
