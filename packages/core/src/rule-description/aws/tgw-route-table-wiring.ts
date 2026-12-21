/**
 * Transit gateway route table wiring left half done: WAW065 (CloudFormation).
 *
 * A route table whose associations name attachments while its propagations
 * name none is a finding that counts the distinct attachment names, a
 * parameter included. Then an attachment no association or propagation names
 * is a finding. All route table findings of a template come before the
 * attachment findings.
 */
import { describeRule, type RuleDescription } from "../../rule-description";

const ID = "WAW065";
const DESCRIPTION = "Transit Gateway route table has associations but no propagations, or an attachment wired into no route table";
const ASSOCIATION = "AWS::EC2::TransitGatewayRouteTableAssociation";
const PROPAGATION = "AWS::EC2::TransitGatewayRouteTablePropagation";
const wiring = (type: string) => ({
  related: [type],
  by: { refersFrom: "routeTableId" },
  attrs: { routeTableId: "TransitGatewayRouteTableId", attachmentId: "TransitGatewayAttachmentId" },
});
const ATTACHMENTS = ["AWS::EC2::TransitGatewayAttachment", "AWS::EC2::TransitGatewayVpcAttachment", "AWS::EC2::TransitGatewayVpnAttachment", "AWS::EC2::TransitGatewayPeeringAttachment"];

const unwiredAttachment: RuleDescription = {
  key: "aws/tgw-route-table-wiring/attachment",
  cloud: "aws",
  require: { some: "wiring" },
  faces: {
    cloudformation: {
      id: ID,
      description: DESCRIPTION,
      level: "warning",
      resources: ATTACHMENTS.map((type) => ({
        type,
        attrs: { wiring: { related: [ASSOCIATION, PROPAGATION], by: { refersFrom: "attachmentId" }, attrs: { attachmentId: "TransitGatewayAttachmentId" } } },
      })),
      unknown: "pass",
      message:
        'Transit Gateway attachment "{name}" is referenced by no TransitGatewayRouteTableAssociation or TransitGatewayRouteTablePropagation — it has no route table wiring, so nothing can route to or from it',
    },
  },
};

export const tgwRouteTableWiring = describeRule({
  key: "aws/tgw-route-table-wiring",
  cloud: "aws",
  when: { some: "associated" },
  require: { some: "propagated" },
  faces: {
    cloudformation: {
      id: ID,
      description: DESCRIPTION,
      level: "warning",
      resources: [
        {
          type: "AWS::EC2::TransitGatewayRouteTable",
          attrs: {
            associations: wiring(ASSOCIATION),
            propagations: wiring(PROPAGATION),
            associated: { references: "attachmentId", of: "associations", attrs: {} },
            propagated: { references: "attachmentId", of: "propagations", attrs: {} },
          },
        },
      ],
      grouped: true,
      unknown: "pass",
      message: (m) =>
        `TransitGatewayRouteTable "${m.name}" has ${m.related!("associated").length} association(s) but no route propagations — the associated attachment's routes never populate this table, likely incomplete wiring`,
    },
  },
  parts: [unwiredAttachment],
});
