/**
 * The Terraform rule sets built from rule descriptions (#5679): each rule's
 * source face over its `.tf` fixtures, its plan face over its plan fixtures,
 * and the registration every set rule needs (check, catalog entry with its
 * lineage, plan export, presets).
 *
 * A new set rule adds one row to {@link RULES}, its fixtures under
 * `lint/post-synth/fixtures/<ID>/` (`positive.tf`, `negative.tf`,
 * `not-determined.tf`) and `__fixtures__/plan-rules/<ID>/` (`pass.json`,
 * `fail.json`, `unknown.json`, in the form `terraform show -json` prints).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { checkPlan, runPolicyCommand } from "@intentius/chant/plan-policy/testing";
import { isPlanPolicy, type PlanPolicy } from "@intentius/chant/plan-policy";
import type { PostSynthCheck, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { resolvePresetIds } from "@intentius/chant/lint/config";
import { loadFixture } from "../lint/post-synth/fixtures/load";
import { postSynthChecks } from "../lint/post-synth";
import { terraformAuditCatalog } from "../lint/audit-catalog";
import { describedRules, RULE_SETS, ruleSetIds, setRules, terraformRuleSetCatalog } from "../lint/rule-sets";
import { terraformPlugin } from "../plugin";
import * as awsPlan from "../plan-rules/aws";
import * as azurePlan from "../plan-rules/azure";
import * as gcpPlan from "../plan-rules/gcp";
import * as checkovPlan from "../plan-rules/checkov";

const PLAN_FIXTURES = join(import.meta.dirname, "..", "__fixtures__", "plan-rules");
const planFixture = (id: string, name: string): unknown => JSON.parse(readFileSync(join(PLAN_FIXTURES, id, `${name}.json`), "utf-8"));

const PLAN_SETS: Record<string, Record<string, unknown>> = { aws: awsPlan, azure: azurePlan, gcp: gcpPlan };
/** Every `plan-rules/<set>` module, `checkov` included (its exports are named by Checkov id, its policies `checkov:<id>`). */
const PLAN_MODULES: Record<(typeof RULE_SETS)[number], Record<string, unknown>> = { aws: awsPlan, azure: azurePlan, gcp: gcpPlan, checkov: checkovPlan };

interface Row {
  id: string;
  /** `"<severity> <entity>"` per source finding, sorted, for each `.tf` fixture. */
  positive: string[];
  notDetermined: string[];
  /** The resource of each plan finding, in order, for `fail.json` and `unknown.json`. */
  fail: string[];
  unknown: string[];
}

const RULES: Row[] = [
  {
    id: "TF200",
    positive: ["error TF200/aws_db_instance.public"],
    notDetermined: ["info TF200/aws_db_instance.db"],
    fail: ["aws_db_instance.public"],
    unknown: ["aws_db_instance.db"],
  },
  {
    id: "TF201",
    positive: ["warning TF201/aws_kms_key.off", "warning TF201/aws_kms_key.unset"],
    notDetermined: ["info TF201/aws_kms_key.rotation", "info TF201/aws_kms_key.spec"],
    fail: ["aws_kms_key.off"],
    unknown: ["aws_kms_key.rotation"],
  },
  {
    id: "TF300",
    positive: ["warning TF300/azurerm_key_vault.vault"],
    notDetermined: ["info TF300/azurerm_key_vault.vault"],
    fail: ["azurerm_key_vault.vault"],
    unknown: ["azurerm_key_vault.vault"],
  },
  {
    id: "TF301",
    positive: ["warning TF301/azurerm_storage_account.public"],
    notDetermined: ["info TF301/azurerm_storage_account.account"],
    fail: ["azurerm_storage_account.store"],
    unknown: ["azurerm_storage_account.store"],
  },
  {
    id: "TF302",
    positive: ["warning TF302/azurerm_linux_function_app.linux_fn", "warning TF302/azurerm_linux_web_app.linux_web", "warning TF302/azurerm_windows_function_app.windows_fn", "warning TF302/azurerm_windows_web_app.windows_web"],
    notDetermined: ["info TF302/azurerm_linux_web_app.app"],
    fail: ["azurerm_linux_web_app.linux_web", "azurerm_windows_web_app.windows_web", "azurerm_linux_function_app.linux_fn", "azurerm_windows_function_app.windows_fn"],
    unknown: ["azurerm_linux_web_app.linux_web"],
  },
  {
    id: "TF303",
    positive: ["warning TF303/azurerm_linux_function_app.linux_fn", "warning TF303/azurerm_linux_web_app.linux_web", "warning TF303/azurerm_windows_function_app.windows_fn", "warning TF303/azurerm_windows_web_app.windows_web"],
    notDetermined: ["info TF303/azurerm_linux_web_app.app"],
    fail: ["azurerm_linux_web_app.linux_web", "azurerm_windows_web_app.windows_web", "azurerm_linux_function_app.linux_fn", "azurerm_windows_function_app.windows_fn"],
    unknown: ["azurerm_linux_web_app.linux_web"],
  },
  {
    id: "TF304",
    positive: ["warning TF304/azurerm_linux_function_app.linux_fn", "warning TF304/azurerm_linux_web_app.linux_web", "warning TF304/azurerm_windows_function_app.windows_fn", "warning TF304/azurerm_windows_web_app.windows_web"],
    notDetermined: ["info TF304/azurerm_linux_web_app.app"],
    fail: ["azurerm_linux_web_app.linux_web", "azurerm_windows_web_app.windows_web", "azurerm_linux_function_app.linux_fn", "azurerm_windows_function_app.windows_fn"],
    unknown: ["azurerm_linux_web_app.linux_web"],
  },
  {
    id: "TF305",
    positive: ["warning TF305/azurerm_kubernetes_cluster.off"],
    notDetermined: ["info TF305/azurerm_kubernetes_cluster.cluster"],
    fail: ["azurerm_kubernetes_cluster.aks"],
    unknown: ["azurerm_kubernetes_cluster.aks"],
  },
  {
    id: "TF306",
    positive: ["warning TF306/azurerm_kubernetes_cluster.bare", "warning TF306/azurerm_kubernetes_cluster.profile"],
    notDetermined: ["info TF306/azurerm_kubernetes_cluster.cluster"],
    fail: ["azurerm_kubernetes_cluster.bare", "azurerm_kubernetes_cluster.profile"],
    unknown: ["azurerm_kubernetes_cluster.aks"],
  },
  {
    id: "TF307",
    positive: ["warning TF307/azurerm_container_registry.shared"],
    notDetermined: ["info TF307/azurerm_container_registry.registry"],
    fail: ["azurerm_container_registry.acr"],
    unknown: ["azurerm_container_registry.acr"],
  },
  {
    id: "TF400",
    positive: ["warning TF400/google_kms_crypto_key.empty", "warning TF400/google_kms_crypto_key.unset"],
    notDetermined: ["info TF400/google_kms_crypto_key.key"],
    fail: ["google_kms_crypto_key.key"],
    unknown: ["google_kms_crypto_key.key"],
  },
  {
    id: "TF401",
    positive: ["warning TF401/google_sql_database_instance.db"],
    notDetermined: ["info TF401/google_sql_database_instance.dynamic", "info TF401/google_sql_database_instance.var"],
    fail: ["google_sql_database_instance.db"],
    unknown: ["google_sql_database_instance.partly", "google_sql_database_instance.whole"],
  },
];

/** Set rules whose source and plan cases are in a per-cloud test file beside this one. */
const checkOf = (id: string): PostSynthCheck => {
  const c = postSynthChecks.find((x) => x.id === id);
  if (!c) throw new Error(`no post-synth check ${id} in the barrel`);
  return c;
};
const faceOf = (id: string) => describedRules.map((d) => d.faces.terraform).find((f) => f?.id === id)!;
const planOf = (id: string): PlanPolicy => {
  const f = faceOf(id);
  return PLAN_SETS[f.set!]![id] as PlanPolicy;
};
const verdicts = (d: PostSynthDiagnostic[]) => d.map((x) => `${x.severity} ${x.entity}`).sort();

describe.each(RULES)("$id over .tf source", (row) => {
  test("positive.tf: the findings at the rule's level", async () => {
    const d = checkOf(row.id).check(await loadFixture(row.id, "positive"));
    expect(verdicts(d)).toEqual(row.positive);
    for (const x of d) {
      expect(x).toMatchObject({ checkId: row.id, lexicon: "terraform", severity: faceOf(row.id).level });
      expect(x.message).toMatch(/^"[a-z0-9_]+\.[\w-]+" /);
    }
  });

  test("negative.tf: silent", async () => {
    expect(checkOf(row.id).check(await loadFixture(row.id, "negative"))).toEqual([]);
  });

  test("not-determined.tf: info only, each message starting Not determined", async () => {
    const d = checkOf(row.id).check(await loadFixture(row.id, "not-determined"));
    expect(verdicts(d)).toEqual(row.notDetermined);
    for (const x of d) expect(x.message).toMatch(new RegExp(`^Not determined: "[^"]+" .+\\. ${row.id} does not evaluate expressions`));
  });
});

describe.each(RULES)("$id over a plan", (row) => {
  const level = () => (faceOf(row.id).level === "error" ? "denials" : "warnings");
  const other = () => (faceOf(row.id).level === "error" ? "warnings" : "denials");

  test("pass.json: no findings", async () => {
    expect(await checkPlan(planOf(row.id), planFixture(row.id, "pass"))).toEqual({ denials: [], warnings: [] });
  });

  test("fail.json: a finding at the rule's level for each failing resource", async () => {
    const v = await checkPlan(planOf(row.id), planFixture(row.id, "fail"));
    expect(v[level()].map((f) => f.resource)).toEqual(row.fail);
    expect(v[other()]).toEqual([]);
    for (const f of v[level()]) {
      expect(f.rule).toBe(row.id);
      expect(f.message.startsWith(`${f.resource} `)).toBe(true);
    }
  });

  test("unknown.json: a value known only after apply fails at the rule's level, named", async () => {
    const v = await checkPlan(planOf(row.id), planFixture(row.id, "unknown"));
    expect(v[level()].map((f) => f.resource)).toEqual(row.unknown);
    expect(v[other()]).toEqual([]);
    for (const f of v[level()]) expect(f.message).toMatch(new RegExp(`^Not determined at plan time: ${f.resource.replace(/\./g, "\\.")}: .*is known only after apply`));
  });
});

describe("TF401 judges each authorized network on its own", () => {
  test("source: the open network is named by its number", async () => {
    const [d] = checkOf("TF401").check(await loadFixture("TF401", "positive"));
    expect(d!.message).toContain("authorized network 1 is `0.0.0.0/0`");
  });

  test("plan: a known network in a partly unknown list is still judged", async () => {
    const v = await checkPlan(planOf("TF401"), planFixture("TF401", "unknown"));
    expect(v.warnings[0]!.message).toContain("`settings[0].ip_configuration[0].authorized_networks[1].value` is known only after apply");
    expect(v.warnings[1]!.message).toContain("`settings[0].ip_configuration[0].authorized_networks` is known only after apply");
  });
});

describe("every rule-set rule is registered", () => {
  const setFaces = describedRules.flatMap((d) => (d.faces.terraform?.set ? [{ d, f: d.faces.terraform }] : []));

  test("the table above covers every set rule", () => {
    const ids = setFaces.map(({ f }) => f.id);
    for (const r of RULES) expect(ids).toContain(r.id);
  });

  // The cases themselves are in this file and in rule-sets.<cloud>.test.ts. This holds every set rule to the six fixtures those cases read.
  test.each(setFaces.map(({ f }) => f.id).filter((id) => /^TF\d+$/.test(id)))("%s: has its three source fixtures and its three plan fixtures", (id) => {
    const src = join(import.meta.dirname, "..", "lint", "post-synth", "fixtures", id);
    const plan = join(import.meta.dirname, "..", "__fixtures__", "plan-rules", id);
    for (const f of ["positive.tf", "negative.tf", "not-determined.tf"]) expect(existsSync(join(src, f)), `${id}/${f}`).toBe(true);
    for (const f of ["pass.json", "fail.json", "unknown.json"]) expect(existsSync(join(plan, f)), `${id}/${f}`).toBe(true);
  });

  test.each(setFaces.map(({ d, f }) => [f.id, d, f] as const))("%s: an opt-in check in its set, with the face's description", (id, _d, f) => {
    const c = checkOf(id);
    expect(c.description).toBe(f.description);
    expect(c.auditOptIn).toBe(true);
    expect(c.ruleSet).toBe(f.set);
  });

  test.each(setFaces.map(({ d, f }) => [f.id, d, f] as const))("%s: a plan policy exported under its id from plan-rules/<set>", (id, _d, f) => {
    const p = PLAN_SETS[f.set!]?.[id];
    expect(isPlanPolicy(p)).toBe(true);
    expect((p as PlanPolicy).name).toBe(id);
  });

  test.each(setFaces.map(({ d, f }) => [f.id, d, f] as const))("%s: a catalog entry crediting the rule it ports", (id, d, f) => {
    const m = terraformRuleSetCatalog[id]!;
    expect(m).toMatchObject({ id, tier: f.catalog!.tier, category: f.catalog!.category, yamlBased: false });
    const credited = (m.lineage ?? []).filter((l) => l.tool === "chant").map((l) => l.rule);
    const ported = [...(["cloudformation", "arm", "kcc"] as const).flatMap((k) => (d.faces[k] ? [d.faces[k]!.id] : [])), ...(f.ports ?? [])];
    expect(credited).toEqual(ported);
    expect(terraformPlugin.auditCatalog?.()[id]).toEqual(m);
  });
});

describe("every set rule listed in set-rules-<cloud>.ts is registered like a described one", () => {
  const rows = setRules.map((r) => [r.id, r] as const);

  test.each(rows)("%s: has its three source fixtures and its three plan fixtures", (id) => {
    const src = join(import.meta.dirname, "..", "lint", "post-synth", "fixtures", id);
    const plan = join(import.meta.dirname, "..", "__fixtures__", "plan-rules", id);
    for (const f of ["positive.tf", "negative.tf", "not-determined.tf"]) expect(existsSync(join(src, f)), `${id}/${f}`).toBe(true);
    for (const f of ["pass.json", "fail.json", "unknown.json"]) expect(existsSync(join(plan, f)), `${id}/${f}`).toBe(true);
  });

  test.each(rows)("%s: an opt-in check in its set, with the entry's description", (id, r) => {
    const c = checkOf(id);
    expect(c.description).toBe(r.description);
    expect(c.auditOptIn).toBe(true);
    expect(c.ruleSet).toBe(r.set);
  });

  test.each(rows)("%s: a plan policy exported under its id from plan-rules/<set>", (id, r) => {
    const p = PLAN_SETS[r.set]?.[id];
    expect(isPlanPolicy(p)).toBe(true);
    expect((p as PlanPolicy).name).toBe(id);
  });

  test.each(rows)("%s: a catalog entry crediting the rules it ports", (id, r) => {
    const m = terraformRuleSetCatalog[id]!;
    expect(m).toMatchObject({ id, tier: r.catalog.tier, category: r.catalog.category, title: r.catalog.title, yamlBased: false });
    expect((m.lineage ?? []).filter((l) => l.tool === "chant").map((l) => l.rule)).toEqual(r.ports);
    expect(terraformPlugin.auditCatalog?.()[id]).toEqual(m);
  });
});

describe("each set is exactly the rules registered for it", () => {
  const sets = ruleSetIds();
  const ID = { aws: /^TF2\d\d$/, azure: /^TF3\d\d$/, gcp: /^TF4\d\d$/, checkov: /^checkov:CKV2?_[A-Z]+_\d+$/ } as const;

  test("ids are unique across sets, described rules and set-rules entries", () => {
    const all = Object.values(sets).flat();
    expect(new Set(all).size).toBe(all.length);
    const listed = [...describedRules.flatMap((d) => (d.faces.terraform ? [d.faces.terraform.id] : [])), ...setRules.map((r) => r.id)];
    expect(new Set(listed).size).toBe(listed.length);
  });

  test.each(RULE_SETS.map((s) => [s] as const))("%s: its ids are the opt-in source checks of the set, and the policies plan-rules/<set> exports", (set) => {
    expect(sets[set].length).toBeGreaterThan(0);
    for (const id of sets[set]) expect(id).toMatch(ID[set]);
    const checks = terraformPlugin.postSynthChecks!().filter((c) => c.ruleSet === set);
    for (const c of checks) expect(c.auditOptIn, c.id).toBe(true);
    expect(checks.map((c) => c.id).sort()).toEqual(sets[set]);
    // No plan-rules/<set> export is outside the set, and no set rule lacks one.
    const policies = Object.values(PLAN_MODULES[set]).filter(isPlanPolicy).map((p) => (p as PlanPolicy).name);
    expect(policies.sort()).toEqual(sets[set]);
  });

  test("every set rule has a catalog entry, and no other rule is in the set catalog", () => {
    expect(Object.keys(terraformRuleSetCatalog).sort()).toEqual(Object.values(sets).flat().sort());
  });
});

describe("presets: recommended does not move, each set is recommended plus the set", () => {
  const presets = terraformPlugin.lintPresets!();
  const recommended = Object.values(terraformAuditCatalog).filter((m) => m.tier === "merge-worthy").map((m) => m.id).sort();

  test("recommended and all hold no set rule", () => {
    expect(presets.recommended!.slice().sort()).toEqual(recommended);
    expect(presets.recommended).toHaveLength(32);
    const setIds = Object.values(ruleSetIds()).flat();
    for (const id of setIds) {
      expect(presets.recommended).not.toContain(id);
      expect(presets.all).not.toContain(id);
    }
  });

  test("aws, azure, gcp and checkov are recommended plus their set", () => {
    const sets = ruleSetIds();
    for (const set of ["aws", "azure", "gcp", "checkov"] as const) {
      expect(presets[set]!.slice().sort()).toEqual([...recommended, ...sets[set]].sort());
    }
  });

  test("names joined with + are unioned, and an unknown part is an error that names it", () => {
    const both = resolvePresetIds(presets, "aws+gcp")!;
    expect(both.has("TF200")).toBe(true);
    expect(both.has("TF401")).toBe(true);
    expect(both.has("TF300")).toBe(false);
    expect(both.has("TF036")).toBe(true);
    expect(() => resolvePresetIds(presets, "aws+nope")).toThrow(/unknown preset "nope"/);
  });
});

describe("a policy file re-exports the sets and runs them in the sandbox", () => {
  test("chant plan policy over a plan with a public RDS instance and an open Cloud SQL network", async () => {
    const plan = {
      format_version: "1.2",
      planned_values: {},
      resource_changes: [
        ...(planFixture("TF200", "fail") as { resource_changes: unknown[] }).resource_changes,
        ...(planFixture("TF401", "fail") as { resource_changes: unknown[] }).resource_changes,
      ],
    };
    const result = await runPolicyCommand({ policies: join(import.meta.dirname, "..", "__fixtures__", "plan-rules-policy"), plan });
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    // The whole verdict over these two fixtures, from the aws and gcp sets and TF036: every rule that fires, at its level.
    const v = result.verdict!;
    expect({ denials: v.denials.map((d) => `${d.rule} ${d.resource}`), warnings: v.warnings.map((d) => `${d.rule} ${d.resource}`) }).toEqual({
      denials: ["TF200 aws_db_instance.public"],
      warnings: ["TF223 aws_db_instance.public", "TF401 google_sql_database_instance.db", "TF404 google_sql_database_instance.db", "TF408 google_sql_database_instance.db"],
    });
  }, 60_000);
});
