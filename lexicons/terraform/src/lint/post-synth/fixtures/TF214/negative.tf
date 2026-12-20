# Written for TF214 (chant #5679).
# TF214: silent. The code grant only, and a client with no OAuth flows.

resource "aws_cognito_user_pool_client" "code" {
  name                                 = "web"
  user_pool_id                         = "us-east-1_EXAMPLE"
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid"]
  callback_urls                        = ["https://example.com/callback"]
}

resource "aws_cognito_user_pool_client" "machine" {
  name         = "machine"
  user_pool_id = "us-east-1_EXAMPLE"
}
