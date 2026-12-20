/**
 * The `checkov` rule set (#5679). Each shipped rule replays its Checkov
 * policy's own fixture, copied into `__fixtures__/<id>/` by
 * `scripts/checkov/replay.ts`: the source face over the `.tf` files, the plan
 * face over the plan JSON terraform made from them. Both must agree with
 * `expected.yaml`. Nothing here needs terraform, the network or a Checkov
 * checkout.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { PostSynthContext } from "@intentius/chant/lint/post-synth";
import { applyInlineSuppressions } from "@intentius/chant/lint/suppressions";
import { checkPlan, runPolicyCommand } from "@intentius/chant/plan-policy/testing";
import { isPlanPolicy, type PlanPolicy } from "@intentius/chant/plan-policy";
import { resolvePresetIds } from "@intentius/chant/lint/config";
import { ruleDocUrl } from "@intentius/chant/audit/catalog";
import { blocksToEntities } from "../hcl/parse";
import { terraformPlugin } from "../plugin";
import { terraformSerializer } from "../serializer";
import { ruleSetIds, terraformRuleSetCatalog } from "../lint/rule-sets";
import * as checkovPlan from "../plan-rules/checkov";
import { checkovRules } from "./index";
import { checkovChecks } from "./checks";
import { disagreements, parseExpected, planJudged, sourceJudged } from "./agreement";
import { CHECKOV_PIN, checkovFileUrl } from "./pin";

const FIXTURES = join(import.meta.dirname, "__fixtures__");
const ids = checkovRules.map((r) => r.source.id);
const tfOf = (id: string) => readdirSync(join(FIXTURES, id)).filter((f) => f.endsWith(".tf")).sort();

async function fixtureContext(id: string, prefix = ""): Promise<PostSynthContext> {
  const files = tfOf(id).map((name, i) => ({ name, source: (i === 0 ? prefix : "") + readFileSync(join(FIXTURES, id, name), "utf-8") }));
  const entities = await blocksToEntities(files, "checkov");
  return { outputs: new Map(), entities, buildResult: { outputs: new Map(), entities, warnings: [], errors: [], sourceFileCount: files.length } };
}

const expectedOf = (id: string) => parseExpected(readFileSync(join(FIXTURES, id, "expected.yaml"), "utf-8"));
const planOf = (id: string): unknown => JSON.parse(readFileSync(join(FIXTURES, id, "plan.json"), "utf-8"));

test("the set is not empty, and every shipped rule has its fixture", () => {
  expect(ids.length).toBeGreaterThan(0);
  expect(readdirSync(FIXTURES).filter((d) => !d.includes(".")).sort()).toEqual([...ids].sort());
});

describe.each(checkovRules.map((r) => [r.source.id, r] as const))("checkov:%s agrees with its Checkov fixture", (id, rule) => {
  const types = new Set(rule.description.faces.terraform!.resources.map((r) => r.type));

  test("source face: every expected address is judged as Checkov expects", async () => {
    const ctx = await fixtureContext(id);
    const check = checkovChecks.find((c) => c.id === `checkov:${id}`)!;
    const diags = check.check(ctx);
    const addresses = [...ctx.entities.keys()].map((k) => k.slice(k.indexOf("/") + 1)).filter((a) => types.has(a.slice(0, a.indexOf("."))));
    expect(disagreements(expectedOf(id), sourceJudged(addresses, diags))).toEqual([]);
    for (const d of diags) expect(d).toMatchObject({ checkId: `checkov:${id}`, lexicon: "terraform" });
  });

  test("plan face: every expected address is judged as Checkov expects", async () => {
    const plan = planOf(id) as { resource_changes: Array<{ address: string; mode: string; type: string }> };
    const policy = (checkovPlan as Record<string, unknown>)[id] as PlanPolicy;
    const verdict = await checkPlan(policy, plan);
    const addresses = plan.resource_changes.filter((c) => c.mode === "managed" && types.has(c.type)).map((c) => c.address);
    expect(disagreements(expectedOf(id), planJudged(addresses, verdict))).toEqual([]);
    expect(verdict.denials).toEqual([]);
    for (const f of verdict.warnings) expect(f.rule).toBe(`checkov:${id}`);
  });
});

describe("registration", () => {
  test("each rule is an opt-in check in the checkov set, reached through the plugin, under a declared rule prefix", () => {
    const fromPlugin = new Set(terraformPlugin.postSynthChecks!().map((c) => c.id));
    expect(terraformSerializer.extraRulePrefixes).toContain("checkov:");
    for (const c of checkovChecks) {
      expect(c.id.startsWith("checkov:")).toBe(true);
      expect(c).toMatchObject({ auditOptIn: true, ruleSet: "checkov" });
      expect(fromPlugin.has(c.id)).toBe(true);
    }
  });

  test("each rule has a report-only catalog entry crediting its Checkov policy at the pinned release", () => {
    for (const r of checkovRules) {
      const id = `checkov:${r.source.id}`;
      const m = terraformRuleSetCatalog[id]!;
      expect(m).toMatchObject({ id, tier: "report-only", title: r.source.name });
      expect(m.lineage).toEqual([{ tool: "checkov", rule: r.source.id, url: checkovFileUrl(r.source.file), relation: "overlaps" }]);
      expect(r.source.url).toContain(`/blob/${CHECKOV_PIN.version}/`);
      expect(terraformPlugin.auditCatalog?.()[id]).toEqual(m);
    }
  });

  test("the checkov preset is recommended plus the set; recommended and all hold none of it", () => {
    const presets = terraformPlugin.lintPresets!();
    const set = ruleSetIds().checkov;
    expect(set).toEqual(ids.map((id) => `checkov:${id}`).sort());
    for (const id of set) {
      expect(presets.checkov).toContain(id);
      expect(presets.recommended).not.toContain(id);
      expect(presets.all).not.toContain(id);
    }
    expect(resolvePresetIds(presets, "aws+checkov")!.has(set[0]!)).toBe(true);
  });

  test("plan-rules/checkov exports exactly the set, each policy named by its rule id", () => {
    const exported = Object.entries(checkovPlan).filter(([, v]) => isPlanPolicy(v));
    expect(exported.map(([k]) => k).sort()).toEqual([...ids].sort());
    for (const [k, v] of exported) expect((v as PlanPolicy).name).toBe(`checkov:${k}`);
  });
});

describe("an id with a colon works where ids are used", () => {
  const id = checkovRules[0]!.source.id;
  const ruleId = `checkov:${id}`;

  test("a chant-ignore comment naming it suppresses its finding", async () => {
    const failing = expectedOf(id).fail[0]!;
    const ctx = await fixtureContext(id);
    const diags = checkovChecks.find((c) => c.id === ruleId)!.check(ctx).filter((d) => d.message.startsWith(`"${failing}"`));
    expect(diags.length).toBe(1);
    const file = tfOf(id)[0]!;
    const source = readFileSync(join(FIXTURES, id, file), "utf-8");
    const [type, name] = failing.split(".");
    const marked = source.replace(`resource "${type}" "${name}"`, `# chant-ignore ${ruleId}\nresource "${type}" "${name}"`);
    const entities = await blocksToEntities([{ name: file, source: marked }], "checkov");
    const again = checkovChecks.find((c) => c.id === ruleId)!.check({ outputs: new Map(), entities } as unknown as PostSynthContext);
    const { diagnostics, suppressed } = applyInlineSuppressions(again.filter((d) => d.message.startsWith(`"${failing}"`)), entities);
    expect(diagnostics).toEqual([]);
    expect(suppressed).toHaveLength(1);
  });

  test("each rule has a heading on the audit rules page, and its docs link targets the heading's slug, which drops the colon", () => {
    const page = readFileSync(join(import.meta.dirname, "../../../../docs/src/content/docs/lint-rules/audit-rules.mdx"), "utf-8");
    for (const r of checkovRules) expect(page).toContain(`\n### checkov:${r.source.id}\n`);
    expect(ruleDocUrl(ruleId)).toBe(`https://intentius.io/chant/lint-rules/audit-rules/#checkov${id.toLowerCase()}`);
  });

  test("chant plan policy runs the set from a policy file in the sandbox", async () => {
    const plan = planOf(id) as { resource_changes: unknown[] };
    const result = await runPolicyCommand({ policies: join(import.meta.dirname, "..", "__fixtures__", "plan-rules-checkov-policy"), plan });
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    const failing = expectedOf(id).fail;
    expect(result.verdict?.warnings.filter((w) => w.rule === ruleId).map((w) => w.resource).sort()).toEqual([...failing].sort());
  }, 60_000);
});
