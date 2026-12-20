# Written for TF214 (chant #5679).
# TF214: not determined. allowed_oauth_flows comes from a variable.

variable "flows" {
  type = list(string)
}

resource "aws_cognito_user_pool_client" "var" {
  name                                 = "web"
  user_pool_id                         = "us-east-1_EXAMPLE"
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = var.flows
}
