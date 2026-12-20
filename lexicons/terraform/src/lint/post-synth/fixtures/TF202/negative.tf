# Written for TF202 (chant #5679).
# TF202: silent. A function in a VPC.

resource "aws_lambda_function" "private" {
  function_name = "private"
  role          = "arn:aws:iam::123456789012:role/lambda"
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  vpc_config {
    subnet_ids         = ["subnet-0a1b2c3d"]
    security_group_ids = ["sg-0a1b2c3d"]
  }
}
