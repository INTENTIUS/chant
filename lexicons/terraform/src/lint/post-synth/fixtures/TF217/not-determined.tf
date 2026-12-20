# Written for TF217 (chant #5679).
# TF217: not determined. mfa_configuration comes from a variable.

variable "mfa" {
  type = string
}

resource "aws_cognito_user_pool" "var" {
  name              = "var"
  mfa_configuration = var.mfa
}
