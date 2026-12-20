# Written for TF205 (chant #5679).
# TF205: not determined. require_tls comes from a variable.

variable "tls" {
  type = bool
}

resource "aws_db_proxy" "var" {
  name                   = "var"
  engine_family          = "POSTGRESQL"
  role_arn               = "arn:aws:iam::123456789012:role/proxy"
  vpc_subnet_ids         = ["subnet-0a1b2c3d"]

  auth {
    auth_scheme = "SECRETS"
    iam_auth    = "REQUIRED"
    secret_arn  = "arn:aws:secretsmanager:us-east-1:123456789012:secret:db"
  }

  require_tls = var.tls
}
