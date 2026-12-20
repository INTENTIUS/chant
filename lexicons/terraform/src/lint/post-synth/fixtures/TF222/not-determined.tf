# Written for TF222 (chant #5679).
# TF222: not determined. enable_logging comes from a variable.

variable "logging" {
  type = bool
}

resource "aws_cloudtrail" "var" {
  name           = "var"
  s3_bucket_name = "orders-trail"
  enable_logging = var.logging
}
