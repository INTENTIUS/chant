# Written for TF221 (chant #5679).
# TF221: two warnings. aws_cloudwatch_log_group.unset has no retention_in_days (0, never expire);
# aws_cloudwatch_log_group.zero sets 0.

resource "aws_cloudwatch_log_group" "unset" {
  name = "/app/unset"
}

resource "aws_cloudwatch_log_group" "zero" {
  name              = "/app/zero"
  retention_in_days = 0
}
