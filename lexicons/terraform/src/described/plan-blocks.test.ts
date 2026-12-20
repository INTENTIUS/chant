/**
 * An absent nested block in a plan. `terraform show -json` writes a block the
 * configuration does not have as `[]`, and a list attribute set to `[]` as
 * `[]` too, so the plan alone does not say which is which. A description says
 * it: `blocks` on the shape names the attributes that are blocks, and only
 * those read an empty list as absent. Without it an empty list is a value.
 */
import { describe, expect, test } from "vitest";
import { checkPlan } from "@intentius/chant/plan-policy/testing";
import { describeRule, type Op, type TerraformShape } from "@intentius/chant/rule-description";
import { terraformPlanRule } from "./plan";

function rule(op: Op, shape: Partial<TerraformShape> = {}) {
  const d = describeRule({
    key: "gcp/test-plan-blocks",
    cloud: "gcp",
    require: { attr: "thing", op },
    faces: {
      terraform: {
        id: "TFX1",
        description: "thing",
        level: "warning",
        resources: [{ type: "test_resource", attrs: { thing: "thing", inner: "thing.inner" }, ...shape }],
        message: "fails.",
        notDetermined: "unknown.",
        plan: { message: "fails.", notDetermined: "unknown." },
      },
    },
  });
  return terraformPlanRule(d, "TFX1");
}

function plan(after: Record<string, unknown>, afterUnknown: Record<string, unknown> = {}): unknown {
  return {
    format_version: "1.2",
    terraform_version: "1.9.0",
    resource_changes: [
      { address: "test_resource.r", mode: "managed", type: "test_resource", name: "r", provider_name: "registry.terraform.io/x/test", change: { actions: ["create"], before: null, after, after_unknown: afterUnknown } },
    ],
  };
}

const findings = async (r: ReturnType<typeof rule>, p: unknown) => ((v) => [...v.denials, ...v.warnings].map((f) => f.message))(await checkPlan(r, p));

describe("nested blocks in a plan", () => {
  test("an absent block written as [] is absent for a shape that marks it a block", async () => {
    expect(await findings(rule("exists", { blocks: ["thing"] }), plan({ thing: [] }))).toHaveLength(1);
    expect(await findings(rule("not_exists", { blocks: ["thing"] }), plan({ thing: [] }))).toEqual([]);
  });

  test("an absent block written as null is absent", async () => {
    expect(await findings(rule("exists", { blocks: ["thing"] }), plan({ thing: null }))).toHaveLength(1);
    expect(await findings(rule("exists"), plan({ thing: null }))).toHaveLength(1);
  });

  test("a present block exists", async () => {
    const p = plan({ thing: [{ inner: "x" }] });
    expect(await findings(rule("exists", { blocks: ["thing"] }), p)).toEqual([]);
    expect(await findings(rule("not_exists", { blocks: ["thing"] }), p)).toHaveLength(1);
  });

  test("an empty list attribute that is not a block is a value that exists", async () => {
    expect(await findings(rule("exists"), plan({ thing: [] }))).toEqual([]);
    expect(await findings(rule("not_exists"), plan({ thing: [] }))).toHaveLength(1);
  });

  test("a block known only after apply is not determined, not absent", async () => {
    const out = await findings(rule("exists", { blocks: ["thing"] }), plan({ thing: [] }, { thing: true }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^Not determined at plan time:/);
  });

  test("a path through an empty block is absent whether or not it is marked", async () => {
    const d = (shape: Partial<TerraformShape>) => rule("exists", { ...shape, attrs: { thing: "thing.inner" } });
    expect(await findings(d({}), plan({ thing: [] }))).toHaveLength(1);
    expect(await findings(d({ blocks: ["thing"] }), plan({ thing: [{ inner: "x" }] }))).toEqual([]);
  });

  test("a description that lists a block it has no path for is refused", () => {
    expect(() => rule("exists", { blocks: ["nothing"] })).toThrow(/lists "nothing" in blocks/);
  });
});
