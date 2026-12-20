# Written for TF211 (chant #5679).
# TF211: two errors. aws_s3_bucket.open has no bucket policy; aws_s3_bucket.weak has one
# whose only statement allows reads and denies nothing.

resource "aws_s3_bucket" "open" {
  bucket = "orders-open"
}

resource "aws_s3_bucket" "weak" {
  bucket = "orders-weak"
}

resource "aws_s3_bucket_policy" "weak" {
  bucket = aws_s3_bucket.weak.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::123456789012:root" }
        Action    = "s3:GetObject"
        Resource  = "${aws_s3_bucket.weak.arn}/*"
      }
    ]
  })
}
