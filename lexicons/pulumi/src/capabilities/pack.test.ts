/**
 * The pulumi capability pack (#5712): core's rules answer over a stack
 * export as they do over a Terraform root, with the edges drawn from the
 * resolved ids, names and ARNs an export holds.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { attachCapabilities } from "@intentius/chant/capabilities/catalog";
import { buildView } from "@intentius/chant/capabilities/view";
import { buildGraphIr } from "@intentius/chant/graph-ir";
import { readPulumiMember } from "../workspace-member";
import { pulumiPlugin } from "../plugin";
import { pulumiCapabilityPack } from "./pack";
import mapping from "./mapping.json" with { type: "json" };

const urn = (type: string, name: string) => `urn:pulumi:dev::app::${type}::${name}`;
const res = (type: string, name: string, id: string, inputs: Record<string, unknown>, outputs: Record<string, unknown> = {}) => ({ urn: urn(type, name), type, custom: true, id, inputs, outputs: { id, ...outputs } });

const allow = (statement: Record<string, unknown>) => JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", ...statement }] });
const ROLE_ARN = "arn:aws:iam::111122223333:role/app-role";
const QUEUE_ARN = "arn:aws:sqs:eu-west-1:111122223333:jobs";

function graph(over: { policyPad?: number } = {}) {
  const resources = [
    res("aws:ec2/vpc:Vpc", "net", "vpc-1", { cidrBlock: "10.0.0.0/16" }),
    res("aws:ec2/subnet:Subnet", "public", "subnet-1", { vpcId: "vpc-1" }),
    res("aws:ec2/internetGateway:InternetGateway", "igw", "igw-1", { vpcId: "vpc-1" }),
    res("aws:ec2/routeTable:RouteTable", "rt", "rtb-1", { vpcId: "vpc-1", routes: [{ cidrBlock: "0.0.0.0/0", gatewayId: "igw-1" }] }),
    res("aws:ec2/routeTableAssociation:RouteTableAssociation", "assoc", "rtbassoc-1", { subnetId: "subnet-1", routeTableId: "rtb-1" }),
    res("aws:ec2/securityGroup:SecurityGroup", "web", "sg-web", { vpcId: "vpc-1", ingress: [{ protocol: "tcp", fromPort: 443, toPort: 443, cidrBlocks: ["0.0.0.0/0"] }] }),
    res("aws:ec2/securityGroup:SecurityGroup", "db", "sg-db", { vpcId: "vpc-1", ingress: [{ protocol: "tcp", fromPort: 5432, toPort: 5432, securityGroups: ["sg-web"] }] }),
    res("aws:ec2/securityGroup:SecurityGroup", "admin", "sg-admin", { vpcId: "vpc-1" }),
    res("aws:ec2/securityGroupRule:SecurityGroupRule", "ssh", "sgrule-1", { type: "ingress", securityGroupId: "sg-admin", protocol: "tcp", fromPort: 22, toPort: 22, cidrBlocks: ["0.0.0.0/0"] }),
    res("aws:iam/role:Role", "app", "app-role", { name: "app-role", assumeRolePolicy: allow({ Principal: { Service: "ec2.amazonaws.com" }, Action: "sts:AssumeRole" }) }, { arn: ROLE_ARN, name: "app-role" }),
    res("aws:iam/rolePolicy:RolePolicy", "app", "app-role:app", {
      role: "app-role",
      policy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          { Effect: "Allow", Action: ["s3:GetObject"], Resource: "arn:aws:s3:::customer-data/*" },
          { Effect: "Allow", Action: ["sqs:SendMessage"], Resource: QUEUE_ARN },
          ...(over.policyPad ? [{ Sid: "x".repeat(over.policyPad), Effect: "Allow", Action: "logs:*", Resource: "*" }] : []),
        ],
      }),
    }),
    res("aws:iam/instanceProfile:InstanceProfile", "app", "app-profile", { role: "app-role", name: "app-profile" }, { name: "app-profile" }),
    res("aws:ec2/instance:Instance", "web", "i-web", { instanceType: "t3.micro", subnetId: "subnet-1", vpcSecurityGroupIds: ["sg-web"], iamInstanceProfile: "app-profile" }),
    res("aws:ec2/instance:Instance", "private", "i-private", { instanceType: "t3.micro", vpcSecurityGroupIds: ["sg-web"] }),
    res("aws:rds/instance:Instance", "db", "db-1", { instanceClass: "db.t3.micro", vpcSecurityGroupIds: ["sg-db"], storageEncrypted: false }),
    res("aws:s3/bucket:Bucket", "customers", "customer-data", { bucket: "customer-data", tags: { "data-classification": "restricted" } }, { arn: "arn:aws:s3:::customer-data" }),
    res("aws:sqs/queue:Queue", "jobs", "https://sqs/jobs", { name: "jobs" }, { arn: QUEUE_ARN, name: "jobs" }),
  ];
  const dir = mkdtempSync(join(tmpdir(), "pulumi-capabilities-"));
  writeFileSync(join(dir, "Pulumi.yaml"), "name: app\nruntime: nodejs\n");
  writeFileSync(join(dir, "stack-export.json"), JSON.stringify({ version: 3, deployment: { resources } }));
  return buildGraphIr(readPulumiMember({ member: { dir, label: "app" } }).entities, dir);
}

const names = (ids: Iterable<string>) => [...ids].map((id) => id.slice(id.lastIndexOf("::") + 2)).sort();
const setOf = (ir: ReturnType<typeof graph>, cap: string, args: number[] = []) => {
  const engine = attachCapabilities(ir, [pulumiCapabilityPack]);
  return names(engine.set(cap, engine.bind(cap, args)).keys());
};

describe("the pulumi capability pack", () => {
  test("is on the plugin", () => {
    expect(pulumiPlugin.capabilityPack).toBe(pulumiCapabilityPack);
  });

  test("network: reachable from the internet, with rules inline and separate", () => {
    const ir = graph();
    expect(setOf(ir, "internet-facing")).toEqual(["web"]);
    expect(setOf(ir, "internet-reachable", [443])).toEqual(["web"]);
    expect(setOf(ir, "internet-reachable", [22])).toEqual([]);
    expect(setOf(ir, "open-ingress", [443])).toEqual(["private", "web"]);
    const view = buildView(ir, [pulumiCapabilityPack]);
    expect(view.edges.filter((e) => e.name === "ingress").map((e) => e.from.slice(e.from.lastIndexOf("::") + 2)).sort()).toEqual(["admin", "db", "web"]);
    expect(view.edges.filter((e) => e.name === "source").map((e) => e.to.slice(e.to.lastIndexOf("::") + 2))).toEqual(["web"]);
  });

  test("data and identity: a bucket's classification, and a policy's ARNs joined to what they name", () => {
    const ir = graph();
    expect(setOf(ir, "holds-secret")).toEqual(["customers"]);
    expect(setOf(ir, "stores-data")).toEqual(["customers", "db", "jobs"]);
    const view = buildView(ir, [pulumiCapabilityPack]);
    expect(view.edges.filter((e) => e.name === "resource").map((e) => e.to.slice(e.to.lastIndexOf("::") + 2)).sort()).toEqual(["customers", "jobs"]);
    expect(view.edges.some((e) => e.name === "attachedTo" && e.to.endsWith("Role::app"))).toBe(true);
  });

  test("a policy longer than a name is still read", () => {
    const view = buildView(graph({ policyPad: 3000 }), [pulumiCapabilityPack]);
    expect([...view.nodes.values()].filter((n) => n.label === "Statement" && n.attrs.doc === "permission")).toHaveLength(3);
  });

  test("every edge the mapping names is one its own catalog can draw, so no rule goes quiet", () => {
    const drawn = new Set<string>();
    for (const r of pulumiCapabilityPack.references!.refs) {
      const spec = (mapping.labels as Record<string, string | { label: string }>)[r.from];
      if (spec) drawn.add(`${typeof spec === "string" ? spec : spec.label}.${r.viaAttr ?? r.path.split(/[.[]/)[0]}`);
    }
    const named = Object.entries(mapping.edges).flatMap(([label, e]) => Object.keys(e).map((via) => `${label}.${via}`));
    expect(named.filter((n) => !drawn.has(n))).toEqual([]);
  });
});
