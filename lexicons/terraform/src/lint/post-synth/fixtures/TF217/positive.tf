# Written for TF217 (chant #5679).
# TF217: two warnings. aws_cognito_user_pool.optional makes MFA optional;
# aws_cognito_user_pool.unset leaves mfa_configuration at its default, OFF.

resource "aws_cognito_user_pool" "optional" {
  name              = "optional"
  mfa_configuration = "OPTIONAL"

  software_token_mfa_configuration {
    enabled = true
  }
}

resource "aws_cognito_user_pool" "unset" {
  name = "unset"
}
