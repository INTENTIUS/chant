import { readFileSync } from "node:fs";
import { join } from "node:path";
import { format, inspect } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { checkPlan, runPolicyCommand } from "@intentius/chant/plan-policy/testing";
import { isPlanVerdict } from "@intentius/chant/plan-policy";
import { deny, policy, terraformPlan, ErroredPlanError, NotAPlanError, UnknownPlanValueError } from "./plan-policy";
import { TF030, TF036 } from "./plan-rules";

const FIXTURES = join(import.meta.dirname, "__fixtures__", "plan-policy");
const PLAN = JSON.parse(readFileSync(join(FIXTURES, "plan.json"), "utf-8"));

/** A plan of the given resource changes. */
function planOf(...changes: Array<{ address: string; type: string; actions: string[]; after?: unknown; after_unknown?: unknown; after_sensitive?: unknown; before?: unknown }>) {
  return {
    format_version: "1.2",
    planned_values: {},
    resource_changes: changes.map((c) => ({
      address: c.address,
      mode: "managed",
      type: c.type,
      name: c.address.split(".").pop(),
      change: {
        actions: c.actions,
        before: c.before ?? null,
        after: c.after ?? null,
        after_unknown: c.after_unknown ?? {},
        after_sensitive: c.after_sensitive ?? {},
      },
    })),
  };
}

describe("chant plan policy, through the command", () => {
  it("a policy file denies a plan: exit 0, the denial in the verdict", async () => {
    const result = await runPolicyCommand({ policies: join(FIXTURES, "deny"), plan: PLAN });
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    const printed = JSON.parse(result.stdout);
    expect(isPlanVerdict(printed)).toBe(true);
    expect(printed).toEqual({
      denials: [{ rule: "t3-micro", resource: "", message: "module.app.aws_instance.big[0] must be t3.micro" }],
      warnings: [],
    });
  }, 60_000);

  it("refuses with exit 1 when a policy reads a value known only after apply, naming it", async () => {
    const result = await runPolicyCommand({ policies: join(FIXTURES, "unknown", "ami.ts"), plan: PLAN });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("aws_instance.small: after.ami is known only after apply");
    expect(result.stderr).toContain("approvedAmi");
  }, 60_000);

  it("refuses a policy that writes outside the sandbox", async () => {
    const result = await runPolicyCommand({ policies: join(FIXTURES, "escape"), plan: PLAN });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/sandbox denied FileSystemWrite/);
  }, 60_000);

  it("refuses a file that exports no plan policy, input that is not a plan, and no input", async () => {
    const empty = await runPolicyCommand({ policies: join(FIXTURES, "empty"), plan: PLAN });
    expect(empty.exitCode).toBe(1);
    expect(empty.stderr).toContain("exports no plan policy");

    const state = await runPolicyCommand({ policies: join(FIXTURES, "deny"), plan: { format_version: "1.0", values: {} } });
    expect(state.exitCode).toBe(1);
    expect(state.stderr).toContain("not a Terraform plan");

    const none = await runPolicyCommand({ policies: join(FIXTURES, "deny"), plan: "" });
    expect(none.exitCode).toBe(1);
    expect(none.stderr).toContain("no plan on stdin");
  }, 60_000);

  it("util.inspect and console.log of a guarded value in the sandbox show known values and mark unknown ones (#5665)", async () => {
    const plan = planOf({
      address: "aws_instance.a",
      type: "aws_instance",
      actions: ["create"],
      after: { instance_type: "t3.micro", ebs: [{ size: 8 }, null] },
      after_unknown: { ami: true, ebs: [{}, true] },
    });
    // The sandbox forwards a policy's own output to this process's stderr, each line prefixed.
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
      lines.push(String(chunk).replace(/^\[plan-policy:show\.ts\] /, ""));
      return true;
    });
    let result: Awaited<ReturnType<typeof runPolicyCommand>>;
    try {
      result = await runPolicyCommand({ policies: join(FIXTURES, "inspect"), plan });
    } finally {
      spy.mockRestore();
    }
    expect(result.exitCode).toBe(0);
    const printed = lines.join("");
    const shown = "{ instance_type: 't3.micro', ebs: [ { size: 8 }, (known after apply) ], ami: (known after apply) }";
    expect(printed).toContain(`inspect aws_instance.a ${shown}`);
    // console.log breaks the line its own way; read it flat.
    expect(printed.replace(/\s+/g, " ")).toContain(`log aws_instance.a ${shown}`);
    expect(printed).not.toContain("null");
  }, 60_000);
});

describe("the typed Terraform plan", () => {
  it("selects by action, a replacement counting as a delete and a create", () => {
    const plan = terraformPlan(
      planOf(
        { address: "aws_instance.a", type: "aws_instance", actions: ["create"] },
        { address: "aws_instance.b", type: "aws_instance", actions: ["delete", "create"] },
        { address: "aws_instance.c", type: "aws_instance", actions: ["update"] },
        { address: "aws_instance.d", type: "aws_instance", actions: ["delete"] },
        { address: "aws_instance.e", type: "aws_instance", actions: ["no-op"] },
        { address: "aws_s3_bucket.f", type: "aws_s3_bucket", actions: ["create"] },
      ),
    );
    const addrs = (rs: { address: string }[]) => rs.map((r) => r.address);
    expect(addrs(plan.creates("aws_instance"))).toEqual(["aws_instance.a", "aws_instance.b"]);
    expect(addrs(plan.deletes())).toEqual(["aws_instance.b", "aws_instance.d"]);
    expect(addrs(plan.replaces())).toEqual(["aws_instance.b"]);
    expect(addrs(plan.updates())).toEqual(["aws_instance.c"]);
    expect(addrs(plan.resources("aws_instance"))).toEqual(["aws_instance.a", "aws_instance.b", "aws_instance.c", "aws_instance.e"]);
    expect(addrs(plan.changes())).toHaveLength(5);
  });

  it("marks unknown values, refuses to read them and enumerates them", () => {
    const [r] = terraformPlan(
      planOf({
        address: "aws_security_group.web",
        type: "aws_security_group",
        actions: ["create"],
        after: { name: "web", ingress: [{ from_port: 22 }, null] },
        after_unknown: { id: true, ingress: [{ cidr_blocks: true }, true] },
      }),
    ).creates();
    expect(r.isKnown("name")).toBe(true);
    expect(r.isKnown("id")).toBe(false);
    expect(r.isKnown("ingress")).toBe(false);
    expect(r.isKnown("ingress[0].from_port")).toBe(true);
    expect(r.isKnown(["ingress", 0, "cidr_blocks"])).toBe(false);
    expect(r.after.name).toBe("web");
    expect(r.after.ingress[0].from_port).toBe(22);
    expect(() => r.after.id).toThrow(UnknownPlanValueError);
    expect(() => r.after.ingress[0].cidr_blocks).toThrow("after.ingress[0].cidr_blocks is known only after apply");
    expect(() => r.after.ingress[1]).toThrow(UnknownPlanValueError);
    expect(() => JSON.stringify(r.after)).toThrow(UnknownPlanValueError);
    expect(Reflect.ownKeys(r.after)).toContain("id");
    expect("id" in r.after).toBe(true);
    expect(() => Object.keys(r.after)).toThrow(UnknownPlanValueError);
    expect(() => {
      (r.after as Record<string, unknown>).name = "x";
    }).toThrow(/read-only/);
  });

  it("guards what a property descriptor hands back: an unknown value refuses, a known one is guarded (#5663)", () => {
    const [r] = terraformPlan(
      planOf({
        address: "aws_instance.a",
        type: "aws_instance",
        actions: ["create"],
        after: { tags: { team: "x" }, ebs: [{ size: 8 }] },
        after_unknown: { ami: true, ebs: [{ kms_key_id: true }] },
      }),
    ).creates();
    expect(() => Object.getOwnPropertyDescriptor(r.after, "ami")?.value).toThrow("aws_instance.a: after.ami is known only after apply");
    expect(() => Object.getOwnPropertyDescriptors(r.after)).toThrow(UnknownPlanValueError);
    expect(() => ({ ...r.after })).toThrow(UnknownPlanValueError);
    expect(() => Object.assign({}, r.after)).toThrow(UnknownPlanValueError);
    const tags = Object.getOwnPropertyDescriptor(r.after, "tags")!.value as Record<string, unknown>;
    expect(tags.team).toBe("x");
    expect(() => {
      tags.team = "y";
    }).toThrow(/read-only/);
    const ebs = Object.getOwnPropertyDescriptor(r.after, "ebs")!.value as Array<Record<string, unknown>>;
    expect(ebs[0]!.size).toBe(8);
    expect(() => Object.getOwnPropertyDescriptor(ebs[0], "kms_key_id")).toThrow("after.ebs[0].kms_key_id is known only after apply");
    expect(Object.getOwnPropertyDescriptor(ebs, "length")!.value).toBe(1);
    expect(() => Object.setPrototypeOf(r.after.tags, null)).toThrow(/read-only/);
    expect(() => Object.preventExtensions(r.after.tags)).toThrow(/read-only/);
    expect(() => Object.freeze(r.after.tags)).toThrow(/read-only/);
    expect(r.raw.address).toBe("aws_instance.a");
  });

  it("refuses a plan that errored, with its own message (#5663)", async () => {
    expect(() => terraformPlan({ ...PLAN, errored: true })).toThrow(ErroredPlanError);
    const result = await runPolicyCommand({ policies: join(FIXTURES, "deny"), plan: { ...PLAN, errored: true } });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("the plan errored");
    expect(terraformPlan({ ...PLAN, errored: false }).resourceChanges.length).toBeGreaterThan(0);
  }, 60_000);

  it("inspecting a guarded value never formats the plan's own object, whatever the options (#5665)", () => {
    const [r] = terraformPlan(
      planOf({ address: "aws_instance.a", type: "aws_instance", actions: ["create"], after: { name: "x", list: [1, null] }, after_unknown: { id: true, list: [false, true] } }),
    ).creates();
    const shown = "{ name: 'x', list: [ 1, (known after apply) ], id: (known after apply) }";
    expect(inspect(r.after, { breakLength: Infinity })).toBe(shown);
    expect(inspect(r, { breakLength: Infinity, depth: 4 })).toContain(`after: ${shown}`);
    // showProxy and %o format the proxy's target: a shadow that renders the same guarded value.
    expect(inspect(r.after, { showProxy: true, breakLength: Infinity })).toContain("id: (known after apply)");
    expect(format("%o", r.after)).toContain("id: (known after apply)");
    for (const text of [inspect(r.after, { showProxy: true }), format("%o", r.after)]) expect(text).not.toMatch(/list: \[ 1, null/);
    // without the hook, the shadow holds no plan value.
    expect(inspect(r.after, { customInspect: false })).toBe("{}");
    expect(inspect(r.after.list, { customInspect: false })).toBe("[ <2 empty items> ]");
    // the shadow changes nothing a policy reads.
    expect(Array.isArray(r.after.list)).toBe(true);
    expect(r.after.list.length).toBe(2);
    expect(r.after.list[0]).toBe(1);
    expect(Object.getPrototypeOf(r.after)).toBe(Object.prototype);
    expect(Reflect.ownKeys(r.after.list)).toEqual(["0", "1", "length"]);
  });

  it("marks sensitive values and lets a policy read them", () => {
    const r = terraformPlan(PLAN).creates().find((c) => c.name === "big")!;
    expect(r.isSensitive("user_data")).toBe(true);
    expect(r.isSensitive("instance_type")).toBe(false);
    expect(r.after.user_data).toBe("s3cr3t");
    expect(r.moduleAddress).toBe("module.app");
  });

  it("refuses a document that is not a plan", () => {
    expect(() => terraformPlan([])).toThrow(NotAPlanError);
    expect(() => terraformPlan({ format_version: "1.0", values: {} })).toThrow(/state, not a plan/);
  });

  it("checkPlan runs a policy in process, with the rule name and resource", async () => {
    const t3 = policy("t3-only", (plan) =>
      plan.creates("aws_instance").filter((r) => r.after.instance_type !== "t3.micro").map((r) => deny("too big", r)),
    );
    expect(await checkPlan(t3, PLAN)).toEqual({
      denials: [{ rule: "t3-only", resource: "module.app.aws_instance.big[0]", message: "too big" }],
      warnings: [],
    });
  });
});

describe("TF030 over a plan", () => {
  const sg = (after: unknown, after_unknown: unknown = {}) =>
    planOf({ address: "aws_security_group.web", type: "aws_security_group", actions: ["create"], after, after_unknown });

  it("denies SSH open to the world, from a value a variable resolved", async () => {
    const v = await checkPlan(TF030, sg({ ingress: [{ cidr_blocks: ["0.0.0.0/0"], ipv6_cidr_blocks: [], from_port: 22, to_port: 22, protocol: "tcp" }] }));
    expect(v.denials).toHaveLength(1);
    expect(v.denials[0]).toMatchObject({ rule: "TF030", resource: "aws_security_group.web" });
    expect(v.denials[0].message).toContain("port 22 (SSH)");
  });

  it("passes 443 open to the world, and SSH from a private range", async () => {
    const v = await checkPlan(
      TF030,
      sg({
        ingress: [
          { cidr_blocks: ["0.0.0.0/0"], ipv6_cidr_blocks: [], from_port: 443, to_port: 443, protocol: "tcp" },
          { cidr_blocks: ["10.0.0.0/8"], ipv6_cidr_blocks: [], from_port: 22, to_port: 22, protocol: "tcp" },
        ],
      }),
    );
    expect(v).toEqual({ denials: [], warnings: [] });
  });

  it("denies a rule whose CIDR is known only after apply when its port is sensitive; a 443 rule still passes", async () => {
    const v = await checkPlan(
      TF030,
      sg(
        {
          ingress: [
            { ipv6_cidr_blocks: [], from_port: 22, to_port: 22, protocol: "tcp" },
            { ipv6_cidr_blocks: [], from_port: 443, to_port: 443, protocol: "tcp" },
          ],
        },
        { ingress: [{ cidr_blocks: true }, { cidr_blocks: true }] },
      ),
    );
    expect(v.denials).toHaveLength(1);
    expect(v.denials[0].message).toMatch(/^Not determined at plan time: aws_security_group\.web ingress rule 1: `ingress\[0\]\.cidr_blocks` is known only after apply/);
  });

  it("reads the standalone rule resources", async () => {
    const v = await checkPlan(
      TF030,
      planOf(
        { address: "aws_security_group_rule.r", type: "aws_security_group_rule", actions: ["create"], after: { type: "ingress", cidr_blocks: ["0.0.0.0/0"], from_port: 0, to_port: 65535, protocol: "tcp" } },
        { address: "aws_security_group_rule.e", type: "aws_security_group_rule", actions: ["create"], after: { type: "egress", cidr_blocks: ["0.0.0.0/0"], from_port: 0, to_port: 0, protocol: "-1" } },
        { address: "aws_vpc_security_group_ingress_rule.i", type: "aws_vpc_security_group_ingress_rule", actions: ["update"], after: { cidr_ipv6: "::/0", ip_protocol: "-1" } },
      ),
    );
    expect(v.denials.map((d) => d.resource)).toEqual(["aws_security_group_rule.r", "aws_vpc_security_group_ingress_rule.i"]);
  });
});

describe("TF036 over a plan", () => {
  const vol = (after: unknown, after_unknown: unknown = {}) =>
    planOf({ address: "aws_ebs_volume.data", type: "aws_ebs_volume", actions: ["create"], after, after_unknown });

  it("passes an encrypted volume, warns on encrypted = false and on encryption decided at apply", async () => {
    expect(await checkPlan(TF036, vol({ encrypted: true }))).toEqual({ denials: [], warnings: [] });
    const off = await checkPlan(TF036, vol({ encrypted: false }));
    expect(off.warnings[0]).toMatchObject({ rule: "TF036", resource: "aws_ebs_volume.data" });
    expect(off.warnings[0].message).toContain("plans `encrypted = false`");
    const later = await checkPlan(TF036, vol({}, { encrypted: true }));
    expect(later.warnings[0].message).toMatch(/^Not determined at plan time/);
    expect(later.denials).toEqual([]);
  });
});
