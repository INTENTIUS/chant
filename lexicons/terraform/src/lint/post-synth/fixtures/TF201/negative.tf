# Written for TF201 (chant #5679).
# TF201: silent. A rotating key; an asymmetric key, which AWS does not rotate;
# and a rotating key whose spec comes from a variable: rotation settles it.

resource "aws_kms_key" "rotating" {
  description         = "app data"
  enable_key_rotation = true
}

resource "aws_kms_key" "signing" {
  description              = "signing"
  customer_master_key_spec = "RSA_2048"
  key_usage                = "SIGN_VERIFY"
}

variable "spec" {
  type = string
}

resource "aws_kms_key" "settled" {
  customer_master_key_spec = var.spec
  enable_key_rotation      = true
}
