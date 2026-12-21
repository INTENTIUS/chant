# Written for TF202 (chant #5679).
# TF202: two warnings. aws_lambda_function.plain has no vpc_config block;
# aws_lambda_function.detached names no subnets, which detaches it (#5680).

resource "aws_lambda_function" "plain" {
  function_name = "plain"
  role          = "arn:aws:iam::123456789012:role/lambda"
  handler       = "index.handler"
  runtime       = "nodejs22.x"
}

resource "aws_lambda_function" "detached" {
  function_name = "detached"
  role          = "arn:aws:iam::123456789012:role/lambda"
  handler       = "index.handler"
  runtime       = "nodejs22.x"

  vpc_config {
    subnet_ids         = []
    security_group_ids = []
  }
}
