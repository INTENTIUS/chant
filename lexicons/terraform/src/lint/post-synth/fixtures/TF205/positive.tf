# Written for TF205 (chant #5679).
# TF205: two errors. aws_db_proxy.unset leaves require_tls unset; aws_db_proxy.off sets it to false.

resource "aws_db_proxy" "unset" {
  name                   = "unset"
  engine_family          = "POSTGRESQL"
  role_arn               = "arn:aws:iam::123456789012:role/proxy"
  vpc_subnet_ids         = ["subnet-0a1b2c3d"]

  auth {
    auth_scheme = "SECRETS"
    iam_auth    = "REQUIRED"
    secret_arn  = "arn:aws:secretsmanager:us-east-1:123456789012:secret:db"
  }
}

resource "aws_db_proxy" "off" {
  name                   = "off"
  engine_family          = "POSTGRESQL"
  role_arn               = "arn:aws:iam::123456789012:role/proxy"
  vpc_subnet_ids         = ["subnet-0a1b2c3d"]

  auth {
    auth_scheme = "SECRETS"
    iam_auth    = "REQUIRED"
    secret_arn  = "arn:aws:secretsmanager:us-east-1:123456789012:secret:db"
  }

  require_tls = false
}
