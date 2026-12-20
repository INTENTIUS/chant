# Written for TF226 (chant #5679).
# TF226: not determined. runtime comes from a variable.

variable "runtime" {
  type = string
}

resource "aws_lambda_function" "var" {
  function_name = "var"
  role          = "arn:aws:iam::123456789012:role/lambda"
  handler       = "app.handler"
  runtime       = var.runtime
  filename      = "app.zip"
}
