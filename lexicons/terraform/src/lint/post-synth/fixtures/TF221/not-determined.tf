# Written for TF221 (chant #5679).
# TF221: not determined. retention_in_days comes from a variable.

variable "days" {
  type = number
}

resource "aws_cloudwatch_log_group" "var" {
  name              = "/app/var"
  retention_in_days = var.days
}
