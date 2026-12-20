# Written for TF209 (chant #5679).
# TF209: silent. A route to an attachment, with blackhole false and unset (the provider default is false).

resource "aws_ec2_transit_gateway_route" "explicit" {
  destination_cidr_block         = "10.20.0.0/16"
  transit_gateway_route_table_id = "tgw-rtb-0a1b2c3d4e5f60718"
  blackhole = false
  transit_gateway_attachment_id = "tgw-attach-0a1b2c3d4e5f60718"
}

resource "aws_ec2_transit_gateway_route" "unset" {
  destination_cidr_block         = "10.20.0.0/16"
  transit_gateway_route_table_id = "tgw-rtb-0a1b2c3d4e5f60718"
  transit_gateway_attachment_id = "tgw-attach-0a1b2c3d4e5f60718"
}
