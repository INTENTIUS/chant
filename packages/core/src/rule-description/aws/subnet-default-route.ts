/**
 * A subnet whose route table has no working default route: WAW066
 * (CloudFormation).
 *
 * Each route table a subnet's `SubnetRouteTableAssociation`s name is judged
 * once, in the order the associations name them. A table with no `0.0.0.0/0`
 * route is a warning. A table whose default routes are none of them public
 * and all dangling is an error. A default route is public when its
 * `GatewayId` is an `igw-` text or refers to one `AWS::EC2::InternetGateway`.
 * It is dangling when its target attribute (`GatewayId` if set, else the first
 * of the others that is set) refers to one name and no resource has it; a
 * literal id, an expression naming several resources, or no target resolves.
 * Findings follow the order in which the associations name the subnets.
 */
import { describeRule, type AttrMap, type Condition } from "../../rule-description";

const TARGETS = ["NatGatewayId", "TransitGatewayId", "VpcPeeringConnectionId", "EgressOnlyInternetGatewayId", "LocalGatewayId", "CarrierGatewayId", "NetworkInterfaceId", "InstanceId"];
const IS_DEFAULT: Condition = { attr: "destination", op: "equals", value: "0.0.0.0/0" };

/** A target attribute, the names it refers to, and the resource it refers to when it names one. */
const target = (attr: string): AttrMap => ({
  [attr]: attr,
  [`${attr}.refs`]: { references: attr, attrs: {} },
  [`${attr}.target`]: { related: "*", by: { refersTo: attr, unique: true }, document: true, attrs: { type: "Type" } },
});
/** The attribute refers to one name that no resource has. */
const dangles = (attr: string): Condition => ({ all: [{ count: `${attr}.refs`, op: "equals", value: 1 }, { none: `${attr}.target` }] });
const set = (attr: string): Condition => ({ attr, op: "exists" });
const unset = (attr: string): Condition => ({ attr, op: "not_exists" });

const PUBLIC: Condition = {
  all: [
    set("GatewayId"),
    { any: [{ attr: "GatewayId", op: "starting_with", value: "igw-" }, { some: "GatewayId.target", where: { attr: "type", op: "equals", value: "AWS::EC2::InternetGateway" } }] },
  ],
};
const DANGLING: Condition = {
  any: [
    { all: [set("GatewayId"), dangles("GatewayId")] },
    ...TARGETS.map((attr, i): Condition => ({ all: [unset("GatewayId"), ...TARGETS.slice(0, i).map(unset), set(attr), dangles(attr)] })),
  ],
};

const routes = {
  related: ["AWS::EC2::Route"],
  by: { refersFrom: "RouteTableId" },
  literal: true,
  attrs: { RouteTableId: "RouteTableId", destination: "DestinationCidrBlock", ...target("GatewayId"), ...Object.assign({}, ...TARGETS.map(target)) },
};

export const subnetDefaultRoute = describeRule({
  key: "aws/subnet-default-route",
  cloud: "aws",
  each: "routeTables",
  require: {
    not: {
      any: [
        { none: "routes", where: IS_DEFAULT },
        {
          all: [
            { none: "routes", where: { all: [IS_DEFAULT, PUBLIC] } },
            { every: "routes", where: { any: [{ not: IS_DEFAULT }, DANGLING] } },
          ],
        },
      ],
    },
  },
  faces: {
    cloudformation: {
      id: "WAW066",
      description: "Private subnet's route table has no default route, or its default route targets a gateway that does not exist in the template",
      level: "warning",
      levels: [{ when: { some: "routes", where: IS_DEFAULT }, level: "error" }],
      resources: [
        {
          type: "AWS::EC2::Subnet",
          attrs: {
            associations: {
              related: ["AWS::EC2::SubnetRouteTableAssociation"],
              by: { refersFrom: "SubnetId" },
              attrs: { SubnetId: "SubnetId", RouteTableId: "RouteTableId" },
            },
            routeTables: { related: ["AWS::EC2::RouteTable"], through: "associations", by: { refersTo: "RouteTableId" }, attrs: { routes } },
          },
        },
      ],
      order: "associations",
      unknown: "pass",
      message: (m) =>
        m.related!("routes").some((r) => r.value("destination") === "0.0.0.0/0")
          ? `Subnet "${m.name}"'s route table "${m.item!.name}" has a default route (0.0.0.0/0) whose target does not exist in this template — outbound traffic from this subnet is black-holed`
          : `Subnet "${m.name}" is associated with route table "${m.item!.name}", which has no default route (0.0.0.0/0) — outbound traffic from this subnet has no path out, black-holed by omission`,
    },
  },
});
