# Written for TF209 (chant #5679).
# TF209: one warning. aws_ec2_transit_gateway_route.drop sets blackhole = true.

resource "aws_ec2_transit_gateway_route" "drop" {
  destination_cidr_block         = "10.20.0.0/16"
  transit_gateway_route_table_id = "tgw-rtb-0a1b2c3d4e5f60718"
  blackhole = true
}
