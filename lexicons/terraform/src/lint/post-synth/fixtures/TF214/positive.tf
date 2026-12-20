# Written for TF214 (chant #5679).
# TF214: one error. The client lists implicit in allowed_oauth_flows.

resource "aws_cognito_user_pool_client" "implicit" {
  name                                 = "web"
  user_pool_id                         = "us-east-1_EXAMPLE"
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code", "implicit"]
  allowed_oauth_scopes                 = ["openid"]
  callback_urls                        = ["https://example.com/callback"]
}
