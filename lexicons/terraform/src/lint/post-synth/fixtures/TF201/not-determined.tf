# Written for TF201 (chant #5679).
# TF201: two not determined. aws_kms_key.rotation reads rotation from a
# variable; aws_kms_key.spec does not rotate, and whether it must depends on
# a key spec that comes from a variable.

variable "rotate" {
  type = bool
}

variable "spec" {
  type = string
}

resource "aws_kms_key" "rotation" {
  enable_key_rotation = var.rotate
}

resource "aws_kms_key" "spec" {
  customer_master_key_spec = var.spec
}
