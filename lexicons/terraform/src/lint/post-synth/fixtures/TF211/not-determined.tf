# Written for TF211 (chant #5679).
# TF211: not determined, twice. The policy of aws_s3_bucket.var comes from a variable;
# aws_s3_bucket.passed is passed to a module, which may attach a policy.

variable "policy" {
  type = string
}

resource "aws_s3_bucket" "var" {
  bucket = "orders-var"
}

resource "aws_s3_bucket_policy" "var" {
  bucket = aws_s3_bucket.var.id
  policy = var.policy
}

resource "aws_s3_bucket" "passed" {
  bucket = "orders-passed"
}

module "bucket_policy" {
  source = "./modules/bucket-policy"
  bucket = aws_s3_bucket.passed.id
}
