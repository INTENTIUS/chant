# Written for TF219 (chant #5679).
# TF219: silent. Logs on; a Network Load Balancer is not judged.

resource "aws_lb" "logged" {
  name    = "logged"
  subnets = ["subnet-0a1b2c3d4e5f60718", "subnet-0b1c2d3e4f5a60718"]

  access_logs {
    bucket  = "orders-lb-logs"
    enabled = true
  }
}

resource "aws_lb" "network" {
  name               = "network"
  load_balancer_type = "network"
  subnets            = ["subnet-0a1b2c3d4e5f60718"]
}
