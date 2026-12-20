# Written for TF222 (chant #5679).
# TF222: two errors. aws_cloudtrail.paused turns logging off; aws_cloudtrail.org is an
# organization trail that leaves is_multi_region_trail at its default, false.

resource "aws_cloudtrail" "paused" {
  name           = "paused"
  s3_bucket_name = "orders-trail"
  enable_logging = false
}

resource "aws_cloudtrail" "org" {
  name                  = "org"
  s3_bucket_name        = "orders-trail"
  is_organization_trail = true
}
