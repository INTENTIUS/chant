# Written for TF217 (chant #5679).
# TF217: silent. MFA is required.

resource "aws_cognito_user_pool" "on" {
  name              = "on"
  mfa_configuration = "ON"

  software_token_mfa_configuration {
    enabled = true
  }
}
