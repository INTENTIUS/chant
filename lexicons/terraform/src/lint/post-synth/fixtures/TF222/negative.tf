# Written for TF222 (chant #5679).
# TF222: silent. A trail at its defaults; an organization trail in every Region.

resource "aws_cloudtrail" "account" {
  name           = "account"
  s3_bucket_name = "orders-trail"
}

resource "aws_cloudtrail" "org" {
  name                  = "org"
  s3_bucket_name        = "orders-trail"
  is_organization_trail = true
  is_multi_region_trail = true
}
