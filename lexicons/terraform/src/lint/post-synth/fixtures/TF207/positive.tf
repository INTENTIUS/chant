# Written for TF207 (chant #5679).
# TF207: two errors. aws_cognito_user_pool.plain has no user_pool_add_ons block; aws_cognito_user_pool.off sets the mode to OFF.

resource "aws_cognito_user_pool" "plain" {
  name = "plain"
}

resource "aws_cognito_user_pool" "off" {
  name = "off"

  user_pool_add_ons {
    advanced_security_mode = "OFF"
  }
}
