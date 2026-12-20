# Written for TF210 (chant #5679).
# TF210: two errors. aws_s3_bucket_public_access_block.partial turns block_public_policy off
# and omits ignore_public_acls and restrict_public_buckets, which default to false;
# aws_s3_account_public_access_block.account omits restrict_public_buckets.

resource "aws_s3_bucket" "assets" {
  bucket = "orders-assets"
}

resource "aws_s3_bucket_public_access_block" "partial" {
  bucket              = aws_s3_bucket.assets.id
  block_public_acls   = true
  block_public_policy = false
}

resource "aws_s3_account_public_access_block" "account" {
  block_public_acls   = true
  block_public_policy = true
  ignore_public_acls  = true
}
