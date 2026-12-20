# Written for TF210 (chant #5679).
# TF210: silent. Every setting on; a bucket with no public access block keeps the
# Block Public Access S3 turns on for every new bucket.

resource "aws_s3_bucket" "assets" {
  bucket = "orders-assets"
}

resource "aws_s3_bucket_public_access_block" "assets" {
  bucket                  = aws_s3_bucket.assets.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket" "plain" {
  bucket = "orders-plain"
}
