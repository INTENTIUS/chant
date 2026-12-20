# Written for TF210 (chant #5679).
# TF210: not determined. block_public_policy comes from a variable.

variable "block_policy" {
  type = bool
}

resource "aws_s3_bucket_public_access_block" "var" {
  bucket                  = "orders-assets"
  block_public_acls       = true
  block_public_policy     = var.block_policy
  ignore_public_acls      = true
  restrict_public_buckets = true
}
