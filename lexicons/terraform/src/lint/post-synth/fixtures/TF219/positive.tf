# Written for TF219 (chant #5679).
# TF219: three warnings. aws_lb.plain has no access_logs block; aws_alb.off turns logs off;
# aws_lb.bucket_only names a bucket but leaves enabled at its default, false.

resource "aws_lb" "plain" {
  name    = "plain"
  subnets = ["subnet-0a1b2c3d4e5f60718", "subnet-0b1c2d3e4f5a60718"]
}

resource "aws_alb" "off" {
  name    = "off"
  subnets = ["subnet-0a1b2c3d4e5f60718", "subnet-0b1c2d3e4f5a60718"]

  access_logs {
    bucket  = "orders-lb-logs"
    enabled = false
  }
}

resource "aws_lb" "bucket_only" {
  name               = "bucket-only"
  load_balancer_type = "application"
  subnets            = ["subnet-0a1b2c3d4e5f60718", "subnet-0b1c2d3e4f5a60718"]

  access_logs {
    bucket = "orders-lb-logs"
  }
}
