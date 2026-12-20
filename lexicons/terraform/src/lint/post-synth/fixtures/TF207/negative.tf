# Written for TF207 (chant #5679).
# TF207: silent. AUDIT and ENFORCED.

resource "aws_cognito_user_pool" "audit" {
  name = "audit"

  user_pool_add_ons {
    advanced_security_mode = "AUDIT"
  }
}

resource "aws_cognito_user_pool" "enforced" {
  name = "enforced"

  user_pool_add_ons {
    advanced_security_mode = "ENFORCED"
  }
}
