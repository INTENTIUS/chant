# Written for TF202 (chant #5679).
# TF202: one warning. aws_lambda_function.plain has no vpc_config block.

resource "aws_lambda_function" "plain" {
  function_name = "plain"
  role          = "arn:aws:iam::123456789012:role/lambda"
  handler       = "index.handler"
  runtime       = "nodejs22.x"
}
