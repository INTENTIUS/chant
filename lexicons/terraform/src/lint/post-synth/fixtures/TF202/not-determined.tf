# Written for TF202 (chant #5679).
# TF202: not determined. The subnets come from a variable.

variable "subnets" {
  type = list(string)
}

resource "aws_lambda_function" "var" {
  function_name = "var"
  role          = "arn:aws:iam::123456789012:role/lambda"
  handler       = "index.handler"
  runtime       = "nodejs22.x"
  vpc_config {
    subnet_ids         = var.subnets
    security_group_ids = ["sg-0a1b2c3d"]
  }
}
