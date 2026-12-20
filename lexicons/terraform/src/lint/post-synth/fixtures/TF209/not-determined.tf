# Written for TF209 (chant #5679).
# TF209: not determined. blackhole comes from a variable.

variable "drop" {
  type = bool
}

resource "aws_ec2_transit_gateway_route" "var" {
  destination_cidr_block         = "10.20.0.0/16"
  transit_gateway_route_table_id = "tgw-rtb-0a1b2c3d4e5f60718"
  blackhole = var.drop
}
