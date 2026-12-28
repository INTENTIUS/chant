import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkPlan, runPolicyCommand } from "@intentius/chant/plan-policy/testing";
import { deny, ErroredPreviewError, NotAPreviewError, policy, pulumiPreview, UnknownPlanValueError } from "./plan-policy";
import { PULUMI_UNKNOWN } from "./values";

const TESTDATA = join(import.meta.dirname, "testdata");
const POLICIES = join(TESTDATA, "plan-policy");
const PREVIEW = JSON.parse(readFileSync(join(TESTDATA, "pulumi-preview", "preview.json"), "utf-8"));
const VPC = "urn:pulumi:floci::corpus-aws-ts::aws:ec2/vpc:Vpc::main";

const urn = (type: string, name: string) => `urn:pulumi:dev::shop::${type}::${name}`;
const step = (op: string, type: string, name: string, inputs: unknown, old?: unknown) => ({
  op,
  urn: urn(type, name),
  ...(old !== undefined ? { oldState: { urn: urn(type, name), type, custom: true, inputs: old } } : {}),
  ...(op !== "delete" ? { newState: { urn: urn(type, name), type, custom: true, inputs } } : {}),
});

describe("chant plan policy over a recorded preview, through the command", () => {
  it("denies: exit 0, the denial in the verdict, at the URN", async () => {
    const result = await runPolicyCommand({ policies: join(POLICIES, "deny"), plan: PREVIEW });
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.verdict?.warnings).toEqual([]);
    expect(result.verdict?.denials).toEqual([{ rule: "keep-vpc", resource: VPC, message: expect.stringMatching(/^main is replaced: 10\.\S+ to 10\./) }]);
  }, 60_000);

  it("exits 1 when a policy reads a value known only after the update, naming it", async () => {
    const result = await runPolicyCommand({ policies: join(POLICIES, "unknown"), plan: PREVIEW });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("SecurityGroup::app-sg: after.vpcId is known only after apply");
    expect(result.stderr).toContain("inTheVpc");
  }, 60_000);

  it("refuses a Terraform plan", async () => {
    const result = await runPolicyCommand({ policies: join(POLICIES, "deny"), plan: { format_version: "1.2", resource_changes: [] } });
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("not a Pulumi preview");
  }, 60_000);
});

describe("the typed preview", () => {
  const preview = pulumiPreview(PREVIEW);
  const names = (list: { name: string }[]) => list.map((r) => r.name).sort();

  it("reads the recorded preview's changes, one per resource", () => {
    expect([preview.stack, preview.project]).toEqual(["floci", "corpus-aws-ts"]);
    expect(names(preview.replaces())).toEqual(["app-sg", "main"]);
    expect(names(preview.updates())).toEqual(["db-password", "events"]);
    expect(names(preview.deletes())).toEqual(["app-sg", "main", "vpc-id", "worker-2"]);
    expect(preview.changes()).toHaveLength(6);
    expect(preview.resources().length).toBeGreaterThan(6);
    expect(preview.deletes("aws:sqs/queue:Queue")[0].after).toEqual({});
    expect(preview.resources().some((r) => r.type.startsWith("pulumi:"))).toBe(false);
  });

  it("marks a secret, and an input known only after the update", () => {
    const [db] = preview.updates("aws:ssm/parameter:Parameter");
    expect(db.isSensitive("value")).toBe(true);
    expect(db.isSensitive("value", { before: true })).toBe(true);
    expect(db.isSensitive("name")).toBe(false);
    const [sg] = preview.replaces("aws:ec2/securityGroup:SecurityGroup");
    expect(sg.isKnown("vpcId")).toBe(false);
    expect(() => sg.after.vpcId).toThrow(UnknownPlanValueError);
  });

  it("refuses an unknown under a list, and a write", () => {
    const [r] = pulumiPreview({ steps: [step("create", "t:i:T", "a", { subnets: ["s-1", PULUMI_UNKNOWN], size: 1 })] }).creates();
    expect(r.after.subnets[0]).toBe("s-1");
    expect(() => r.after.subnets[1]).toThrow(/after\.subnets\[1\] is known only after apply/);
    expect(r.isKnown("subnets[0]")).toBe(true);
    expect(r.isKnown("subnets")).toBe(false);
    expect(() => JSON.stringify(r.after)).toThrow(UnknownPlanValueError);
    expect(() => { (r.after as Record<string, unknown>).size = 2; }).toThrow(/read-only/);
  });

  it("a name the engine drew for this preview is known only after the update", () => {
    const [r] = pulumiPreview({ steps: [step("create", "t:i:T", "events", { __defaults: ["name"], name: "events-3f45941", size: 1 })] }).creates();
    expect(r.isKnown("name")).toBe(false);
    expect("__defaults" in r.after).toBe(false);
    expect(r.after.size).toBe(1);
  });

  it("gathers a replacement printed as several steps into one", () => {
    const [r, ...rest] = pulumiPreview({
      steps: [step("create-replacement", "t:i:T", "a", { n: 2 }, { n: 1 }), step("replace", "t:i:T", "a", { n: 2 }, { n: 1 }), step("delete-replaced", "t:i:T", "a", { n: 1 }, { n: 1 })],
    }).creates();
    expect(rest).toEqual([]);
    expect([r.action, r.before.n, r.after.n]).toEqual(["replace", 1, 2]);
  });

  it("refuses a document that is no preview, a step it does not know, and a preview that errored", () => {
    expect(() => pulumiPreview({ deployment: {} })).toThrow(NotAPreviewError);
    expect(() => pulumiPreview({ steps: [step("teleport", "t:i:T", "a", {})] })).toThrow(/a step chant does not know: teleport/);
    expect(() => pulumiPreview({ steps: [], diagnostics: [{ severity: "error", message: "boom\n" }] })).toThrow(ErroredPreviewError);
    expect(pulumiPreview({ changeSummary: {} }).changes()).toEqual([]);
  });

  it("checkPlan runs a policy in the test's process", async () => {
    const noDeletes = policy("no-deletes", (p) => p.deletes().filter((r) => r.action === "delete").map((r) => deny(`${r.name} is deleted`, r)));
    expect((await checkPlan(noDeletes, PREVIEW)).denials.map((d) => d.message).sort()).toEqual(["vpc-id is deleted", "worker-2 is deleted"]);
  });
});
