# Written for TF219 (chant #5679).
# TF219: not determined. access_logs.enabled comes from a variable.

variable "logs" {
  type = bool
}

resource "aws_lb" "var" {
  name    = "var"
  subnets = ["subnet-0a1b2c3d4e5f60718", "subnet-0b1c2d3e4f5a60718"]

  access_logs {
    bucket  = "orders-lb-logs"
    enabled = var.logs
  }
}
