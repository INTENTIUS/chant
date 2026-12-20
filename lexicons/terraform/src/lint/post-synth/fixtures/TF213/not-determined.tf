# Written for TF213 (chant #5679).
# TF213: not determined. The CIDR of a rule on port 9200 comes from a variable.

variable "cidr" {
  type = string
}

resource "aws_vpc_security_group_ingress_rule" "search" {
  security_group_id = "sg-0a1b2c3d4e5f60718"
  ip_protocol       = "tcp"
  from_port         = 9200
  to_port           = 9200
  cidr_ipv4         = var.cidr
}
