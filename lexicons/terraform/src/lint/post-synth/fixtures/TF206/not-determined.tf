# Written for TF206 (chant #5679).
# TF206: two not determined. aws_lb_listener.policy takes its policy from a variable; aws_lb_listener.proto takes its
# protocol from a variable and sets no policy, so whether the policy matters is unknown.

variable "policy" {
  type = string
}

variable "proto" {
  type = string
}

resource "aws_lb_listener" "policy" {
  load_balancer_arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/web/50dc6c495c0c9188"
  port              = 443
  protocol = "HTTPS"
  ssl_policy = var.policy

  default_action {
    type             = "forward"
    target_group_arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/web/73e2d6bc24d8a067"
  }
}

resource "aws_lb_listener" "proto" {
  load_balancer_arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/web/50dc6c495c0c9188"
  port              = 443
  protocol = var.proto

  default_action {
    type             = "forward"
    target_group_arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/web/73e2d6bc24d8a067"
  }
}
