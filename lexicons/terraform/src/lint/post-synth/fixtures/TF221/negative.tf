# Written for TF221 (chant #5679).
# TF221: silent. A 30-day retention; a DELIVERY group, whose retention AWS fixes at 2 days.

resource "aws_cloudwatch_log_group" "month" {
  name              = "/app/month"
  retention_in_days = 30
}

resource "aws_cloudwatch_log_group" "delivery" {
  name            = "/app/delivery"
  log_group_class = "DELIVERY"
}
