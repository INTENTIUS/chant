/**
 * Security group ingress open to the internet: WAW019 (sensitive ports) and
 * WAW049 (any port but an ALB listener's 80 or 443), CloudFormation.
 *
 * Both judge each ingress rule: an inline `SecurityGroupIngress` entry of an
 * `AWS::EC2::SecurityGroup`, or a standalone `AWS::EC2::SecurityGroupIngress`.
 * A rule is open when `CidrIp` or `CidrIpv6` is `0.0.0.0/0` or `::/0`.
 * `IpProtocol` is not read.
 *
 * A port reads as CloudFormation's helper reads it: a number, or text that is
 * an integer, is that number; anything else is -1. Both ports missing, or both
 * -1, is every port. An intrinsic port is not judged.
 */
import { describeRule, type AttrMap, type Condition, type MessageArgs, type Shape } from "../../rule-description";

const OPEN = ["0.0.0.0/0", "::/0"];
const SENSITIVE = [22, 3389, 3306, 5432];

const RULE: AttrMap = { cidrIp: "CidrIp", cidrIpv6: "CidrIpv6", fromPort: "FromPort", toPort: "ToPort" };
const SHAPES: Shape[] = [
  { type: "AWS::EC2::SecurityGroup", attrs: { rules: { list: "SecurityGroupIngress", attrs: RULE } } },
  { type: "AWS::EC2::SecurityGroupIngress", attrs: { rules: { self: true, attrs: RULE } } },
];

const open: Condition = { any: [{ attr: "cidrIp", op: "within", value: OPEN }, { attr: "cidrIpv6", op: "within", value: OPEN }] };

/** A number, or text that is an integer: the port reads as that number, else as -1. */
const integer = (attr: string): Condition => ({ any: [{ attr, op: "is_type", value: "number" }, { attr, op: "regex_match", value: "^\\s*-?\\d+\\s*$" }] });
const minusOne = (attr: string): Condition => ({
  any: [{ not: integer(attr) }, { all: [{ attr, op: "greater_than_or_equal", value: -1 }, { attr, op: "less_than_or_equal", value: -1 }] }],
});
const covers = (port: number): Condition => ({
  all: [
    { any: [{ not: integer("fromPort") }, { attr: "fromPort", op: "less_than_or_equal", value: port }] },
    { all: [integer("toPort"), { attr: "toPort", op: "greater_than_or_equal", value: port }] },
  ],
});
const sensitivePorts: Condition = {
  any: [
    { all: [{ attr: "fromPort", op: "not_exists" }, { attr: "toPort", op: "not_exists" }] },
    { all: [minusOne("fromPort"), minusOne("toPort")] },
    ...SENSITIVE.map(covers),
  ],
};

/** Holds for a value or an absence, unknown for an intrinsic. */
const known = (attr: string): Condition => ({ any: [{ attr, op: "truthy" }, { attr, op: "falsy" }] });
const albListener: Condition = {
  any: [80, 443].map((p): Condition => ({ all: [{ attr: "fromPort", op: "equals", value: p }, { attr: "toPort", op: "equals", value: p }] })),
};

function where(m: MessageArgs): string {
  const ip = m.value("cidrIp");
  const cidr = typeof ip === "string" && OPEN.includes(ip) ? ip : m.value("cidrIpv6");
  const from = m.value("fromPort");
  const to = m.value("toPort");
  return `${cidr}${from !== undefined && to !== undefined ? ` on ports ${from}-${to}` : " on all ports"}`;
}

export const securityGroupSensitiveIngress = describeRule({
  key: "aws/security-group-sensitive-ingress",
  cloud: "aws",
  each: "rules",
  require: { not: { all: [open, sensitivePorts] } },
  faces: {
    cloudformation: {
      id: "WAW019",
      description: "Security group allows unrestricted ingress on sensitive ports (SSH, RDP, database)",
      level: "error",
      resources: SHAPES,
      unknown: "pass",
      message: (m) => `Security group "${m.name}" allows unrestricted ingress from ${where(m)} — restrict to specific CIDR ranges`,
    },
  },
});

export const securityGroupBroadIngress = describeRule({
  key: "aws/security-group-broad-ingress",
  cloud: "aws",
  each: "rules",
  require: { not: { all: [open, known("fromPort"), known("toPort"), { not: albListener }] } },
  faces: {
    cloudformation: {
      id: "WAW049",
      description: "Security group allows unrestricted ingress on a port other than ALB:80/443",
      level: "error",
      resources: SHAPES,
      unknown: "pass",
      message: (m) => `Security group "${m.name}" allows unrestricted ingress from ${where(m)} — restrict to specific CIDR ranges (only ALB:80/443 is exempt)`,
    },
  },
});
