/**
 * A value known only after apply, read with the plan's `configuration`
 * (#5679). An unknown value the configuration takes from one managed resource
 * or data source is set; an unknown value of a `computed` attribute the
 * configuration does not set is unset. Every other unknown value stays not
 * determined, and fails at the rule's level. These hold for every described
 * rule, so the aws rules that rely on an unknown value failing are pinned
 * here, beside the `blocks` marker they share the plan face with.
 */
import { describe, expect, test } from "vitest";
import { checkPlan } from "@intentius/chant/plan-policy/testing";
import { describeRule, type Op, type TerraformShape } from "@intentius/chant/rule-description";
import { terraformPlanRule } from "./plan";
import { TF215, TF216 } from "../plan-rules/aws";

function rule(op: Op, shape: Partial<TerraformShape> = {}) {
  const d = describeRule({
    key: "gcp/test-plan-configuration",
    cloud: "gcp",
    require: { attr: "thing", op },
    faces: {
      terraform: {
        id: "TFX2",
        description: "thing",
        level: "warning",
        resources: [{ type: "test_resource", attrs: { thing: "thing" }, ...shape }],
        message: "fails.",
        notDetermined: "unknown.",
        plan: { message: "fails.", notDetermined: "unknown." },
      },
    },
  });
  return terraformPlanRule(d, "TFX2");
}

/** A plan of one resource, with the configuration's `expressions` for it when given. */
function plan(type: string, name: string, after: Record<string, unknown>, afterUnknown: Record<string, unknown>, expressions?: Record<string, unknown>): unknown {
  return {
    format_version: "1.2",
    terraform_version: "1.9.0",
    resource_changes: [{ address: `${type}.${name}`, mode: "managed", type, name, provider_name: "registry.terraform.io/x/test", change: { actions: ["create"], before: null, after, after_unknown: afterUnknown } }],
    ...(expressions ? { configuration: { root_module: { resources: [{ address: `${type}.${name}`, mode: "managed", type, name, expressions }] } } } : {}),
  };
}

const ref = (...references: string[]) => ({ references });
const verdict = async (p: ReturnType<typeof rule>, x: unknown) => ((v) => ({ denials: v.denials.map((f) => f.message), warnings: v.warnings.map((f) => f.message) }))(await checkPlan(p, x));

describe("an unknown value read with the configuration", () => {
  test("taken from one managed resource: set, so exists passes and not_exists fails", async () => {
    const p = plan("test_resource", "r", {}, { thing: true }, { thing: ref("test_other.o.id", "test_other.o") });
    expect((await verdict(rule("exists"), p)).warnings).toEqual([]);
    expect((await verdict(rule("not_exists"), p)).warnings).toEqual(["test_resource.r fails."]);
    expect((await verdict(rule("is_not_empty"), p)).warnings).toEqual([]);
  });

  test("taken from one managed resource: its value is still unknown to equals", async () => {
    const p = plan("test_resource", "r", {}, { thing: true }, { thing: ref("test_other.o.id", "test_other.o") });
    expect((await verdict(rule("equals"), p)).warnings).toEqual([expect.stringMatching(/^Not determined at plan time: test_resource\.r: `thing` is known only after apply/)]);
  });

  test("from a variable, or from two resources: not determined", async () => {
    for (const e of [ref("var.v"), ref("test_other.a.id", "test_other.b.id")]) {
      const out = await verdict(rule("exists"), plan("test_resource", "r", {}, { thing: true }, { thing: e }));
      expect(out.warnings).toEqual([expect.stringMatching(/^Not determined at plan time:/)]);
    }
  });

  test("with no configuration in the plan: not determined", async () => {
    const out = await verdict(rule("exists", { computed: ["thing"] }), plan("test_resource", "r", {}, { thing: true }));
    expect(out.warnings).toEqual([expect.stringMatching(/^Not determined at plan time:/)]);
  });

  test("unset in the configuration: absent for a computed attribute, not determined otherwise", async () => {
    const p = plan("test_resource", "r", {}, { thing: true }, {});
    expect((await verdict(rule("exists", { computed: ["thing"] }), p)).warnings).toEqual(["test_resource.r fails."]);
    expect((await verdict(rule("exists", { computed: ["thing"], defaults: { thing: "x" } }), p)).warnings).toEqual([]);
    expect((await verdict(rule("exists"), p)).warnings).toEqual([expect.stringMatching(/^Not determined at plan time:/)]);
  });

  test("a block the configuration has, known only after apply, is not determined; one it lacks is absent when marked computed", async () => {
    const unknownBlock = (expressions: Record<string, unknown>) => plan("test_resource", "r", { thing: [] }, { thing: true }, expressions);
    expect((await verdict(rule("exists", { blocks: ["thing"] }), unknownBlock({ thing: [{ inner: { constant_value: "x" } }] }))).warnings).toEqual([expect.stringMatching(/^Not determined at plan time:/)]);
    expect((await verdict(rule("exists", { blocks: ["thing"], computed: ["thing"] }), unknownBlock({}))).warnings).toEqual(["test_resource.r fails."]);
  });

  test("a known empty block is absent whatever the configuration says", async () => {
    const p = plan("test_resource", "r", { thing: [] }, {}, { thing: ref("test_other.o.id", "test_other.o") });
    expect((await verdict(rule("exists", { blocks: ["thing"] }), p)).warnings).toEqual(["test_resource.r fails."]);
  });
});

describe("the aws rules that fail on a value known only after apply", () => {
  test("TF216: web_acl_id from a variable is not determined, a warning at its level", async () => {
    const out = await verdict(TF216, plan("aws_cloudfront_distribution", "d", { enabled: true }, { web_acl_id: true }, { web_acl_id: ref("var.acl") }));
    expect(out).toEqual({ denials: [], warnings: [expect.stringMatching(/^Not determined at plan time: aws_cloudfront_distribution\.d: `web_acl_id` is known only after apply/)] });
  });

  test("TF216: web_acl_id from a managed web ACL is set, so it passes", async () => {
    const out = await verdict(TF216, plan("aws_cloudfront_distribution", "d", { enabled: true }, { web_acl_id: true }, { web_acl_id: ref("aws_wafv2_web_acl.w.arn", "aws_wafv2_web_acl.w") }));
    expect(out).toEqual({ denials: [], warnings: [] });
  });

  test("TF216: web_acl_id unset is a finding, with or without the configuration", async () => {
    expect((await verdict(TF216, plan("aws_cloudfront_distribution", "d", { enabled: true, web_acl_id: null }, {}, {}))).warnings).toEqual([expect.stringMatching(/^aws_cloudfront_distribution\.d plans no `web_acl_id`/)]);
    expect((await verdict(TF216, plan("aws_cloudfront_distribution", "d", { enabled: true, web_acl_id: null }, {}))).warnings).toHaveLength(1);
  });

  test("TF215: transit_encryption from a managed resource is still not determined", async () => {
    const after = { volume: [{ name: "data", efs_volume_configuration: [{ file_system_id: "fs-1" }] }] };
    const unknown = { volume: [{ efs_volume_configuration: [{ transit_encryption: true }] }] };
    const expressions = { volume: [{ name: { constant_value: "data" }, efs_volume_configuration: [{ transit_encryption: ref("aws_ssm_parameter.p.value", "aws_ssm_parameter.p") }] }] };
    const out = await verdict(TF215, plan("aws_ecs_task_definition", "t", after, unknown, expressions));
    expect(out.denials).toEqual([]);
    expect(out.warnings).toEqual([expect.stringMatching(/^Not determined at plan time: aws_ecs_task_definition\.t: .*transit_encryption` is known only after apply/)]);
  });
});
