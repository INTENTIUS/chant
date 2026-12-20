# Written for TF207 (chant #5679).
# TF207: not determined. The mode comes from a variable.

variable "mode" {
  type = string
}

resource "aws_cognito_user_pool" "var" {
  name = "var"

  user_pool_add_ons {
    advanced_security_mode = var.mode
  }
}
