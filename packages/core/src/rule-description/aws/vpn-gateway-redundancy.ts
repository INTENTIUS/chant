/**
 * A VPN or transit gateway with a single VPN connection: WAW068
 * (CloudFormation).
 *
 * A connection attaches to the gateway its `VpnGatewayId` refers to, or, when
 * that is not set, its `TransitGatewayId`, if the value refers to that one
 * resource. A gateway with exactly one is a finding. Findings follow the order
 * of the connections.
 */
import { describeRule } from "../../rule-description";

const VPN_GATEWAY = "AWS::EC2::VPNGateway";
const attrs = {
  connections: {
    related: ["AWS::EC2::VPNConnection"],
    by: { refersFrom: ["vpnGatewayId", "transitGatewayId"], unique: true },
    attrs: { vpnGatewayId: "VpnGatewayId", transitGatewayId: "TransitGatewayId" },
  },
};

export const vpnGatewayRedundancy = describeRule({
  key: "aws/vpn-gateway-redundancy",
  cloud: "aws",
  require: { not: { count: "connections", op: "equals", value: 1 } },
  faces: {
    cloudformation: {
      id: "WAW068",
      description: "VPN Gateway or Transit Gateway has only one attached VPN Connection — no redundant path for hybrid connectivity",
      level: "warning",
      resources: [VPN_GATEWAY, "AWS::EC2::TransitGateway"].map((type) => ({ type, attrs })),
      order: "connections",
      unknown: "pass",
      message: (m) =>
        `${m.type === VPN_GATEWAY ? "VPN Gateway" : "Transit Gateway"} "${m.name}" has only one VPN connection ("${m.related!("connections")[0]!.name}") attached — no redundant path if this connection, its tunnels, or its Customer Gateway fail; attach a second VPNConnection (ideally to a separate Customer Gateway) for hybrid-connectivity redundancy`,
    },
  },
});
