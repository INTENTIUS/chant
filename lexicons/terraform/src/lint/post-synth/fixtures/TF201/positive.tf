# Written for TF201 (chant #5679).
# TF201: two warnings. aws_kms_key.unset leaves rotation at its default
# (false); aws_kms_key.off turns it off. Both are symmetric keys.

resource "aws_kms_key" "unset" {
  description = "app data"
}

resource "aws_kms_key" "off" {
  description         = "app logs"
  enable_key_rotation = false
}
