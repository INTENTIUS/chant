# Written for TF203 (chant #5679).
# TF203: not determined. enabled comes from a variable.

variable "pitr" {
  type = bool
}

resource "aws_dynamodb_table" "var" {
  name         = "var"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }

  point_in_time_recovery {
    enabled = var.pitr
  }
}
