# Written for TF226 (chant #5679).
# TF226: one error. The function runs on python3.9, which AWS has deprecated.

resource "aws_lambda_function" "old" {
  function_name = "old"
  role          = "arn:aws:iam::123456789012:role/lambda"
  handler       = "app.handler"
  runtime       = "python3.9"
  filename      = "app.zip"
}
