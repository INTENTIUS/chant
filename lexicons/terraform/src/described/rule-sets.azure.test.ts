/**
 * The azure rule set (#5679): each rule's source face over its `.tf`
 * fixtures and its plan face over its plan fixtures, six cases a rule, plus
 * what is particular to the azure rules: the provider defaults that keep a
 * correctly defaulted resource silent, and that every resource type of a rule
 * is read.
 *
 * Fixtures: `lint/post-synth/fixtures/<ID>/` and `__fixtures__/plan-rules/<ID>/`.
 * The registration checks (barrel, catalog, lineage, presets) are in
 * `rule-sets.test.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { checkPlan } from "@intentius/chant/plan-policy/testing";
import type { PlanPolicy } from "@intentius/chant/plan-policy";
import type { PostSynthCheck, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { azureRules } from "@intentius/chant/rule-description/azure";
import { loadFixture } from "../lint/post-synth/fixtures/load";
import { postSynthChecks } from "../lint/post-synth";
import * as azurePlan from "../plan-rules/azure";

const PLAN_FIXTURES = join(import.meta.dirname, "..", "__fixtures__", "plan-rules");
const planFixture = (id: string, name: string): unknown => JSON.parse(readFileSync(join(PLAN_FIXTURES, id, `${name}.json`), "utf-8"));

const APPS = ["azurerm_linux_web_app.linux_web", "azurerm_windows_web_app.windows_web", "azurerm_linux_function_app.linux_fn", "azurerm_windows_function_app.windows_fn"];

interface Row {
  id: string;
  /** The azure rule it ports. */
  ports: string;
  /** `"<severity> <entity>"` per source finding, sorted, for `positive.tf`. */
  positive: string[];
  /** The same for `not-determined.tf`. */
  notDetermined: string[];
  /** The resource of each plan finding, in order, for `fail.json` and `unknown.json`. */
  fail: string[];
  unknown: string[];
}

const warn = (id: string, addrs: string[]) => addrs.map((a) => `warning ${id}/${a}`).sort();
const info = (id: string, addrs: string[]) => addrs.map((a) => `info ${id}/${a}`).sort();

const RULES: Row[] = [
  {
    id: "TF301",
    ports: "AZR014",
    positive: warn("TF301", ["azurerm_storage_account.public"]),
    notDetermined: info("TF301", ["azurerm_storage_account.account"]),
    fail: ["azurerm_storage_account.store"],
    unknown: ["azurerm_storage_account.store"],
  },
  { id: "TF302", ports: "AZR020", positive: warn("TF302", APPS), notDetermined: info("TF302", ["azurerm_linux_web_app.app"]), fail: APPS, unknown: [APPS[0]!] },
  { id: "TF303", ports: "AZR021", positive: warn("TF303", APPS), notDetermined: info("TF303", ["azurerm_linux_web_app.app"]), fail: APPS, unknown: [APPS[0]!] },
  { id: "TF304", ports: "AZR022", positive: warn("TF304", APPS), notDetermined: info("TF304", ["azurerm_linux_web_app.app"]), fail: APPS, unknown: [APPS[0]!] },
  {
    id: "TF305",
    ports: "AZR025",
    positive: warn("TF305", ["azurerm_kubernetes_cluster.off"]),
    notDetermined: info("TF305", ["azurerm_kubernetes_cluster.cluster"]),
    fail: ["azurerm_kubernetes_cluster.aks"],
    unknown: ["azurerm_kubernetes_cluster.aks"],
  },
  {
    id: "TF306",
    ports: "AZR026",
    positive: warn("TF306", ["azurerm_kubernetes_cluster.bare", "azurerm_kubernetes_cluster.profile"]),
    notDetermined: info("TF306", ["azurerm_kubernetes_cluster.cluster"]),
    fail: ["azurerm_kubernetes_cluster.bare", "azurerm_kubernetes_cluster.profile"],
    unknown: ["azurerm_kubernetes_cluster.aks"],
  },
  {
    id: "TF307",
    ports: "AZR027",
    positive: warn("TF307", ["azurerm_container_registry.shared"]),
    notDetermined: info("TF307", ["azurerm_container_registry.registry"]),
    fail: ["azurerm_container_registry.acr"],
    unknown: ["azurerm_container_registry.acr"],
  },
];

const checkOf = (id: string): PostSynthCheck => {
  const c = postSynthChecks.find((x) => x.id === id);
  if (!c) throw new Error(`no post-synth check ${id} in the barrel`);
  return c;
};
const faceOf = (id: string) => azureRules.map((d) => d.faces.terraform).find((f) => f?.id === id)!;
const planOf = (id: string): PlanPolicy => (azurePlan as Record<string, unknown>)[id] as PlanPolicy;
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
  test("pass.json: no findings", async () => {
    expect(await checkPlan(planOf(row.id), planFixture(row.id, "pass"))).toEqual({ denials: [], warnings: [] });
  });

  test("fail.json: a warning for each failing resource", async () => {
    const v = await checkPlan(planOf(row.id), planFixture(row.id, "fail"));
    expect(v.warnings.map((f) => f.resource)).toEqual(row.fail);
    expect(v.denials).toEqual([]);
    for (const f of v.warnings) {
      expect(f.rule).toBe(row.id);
      expect(f.message.startsWith(`${f.resource} `)).toBe(true);
    }
  });

  test("unknown.json: a value known only after apply is a warning, named", async () => {
    const v = await checkPlan(planOf(row.id), planFixture(row.id, "unknown"));
    expect(v.warnings.map((f) => f.resource)).toEqual(row.unknown);
    expect(v.denials).toEqual([]);
    for (const f of v.warnings) expect(f.message).toMatch(new RegExp(`^Not determined at plan time: ${f.resource.replace(/\./g, "\\.")}: .*is known only after apply`));
  });
});

describe("the ARM check of a ported rule is the rule it credits", () => {
  test.each(RULES)("$id ports $ports", (row) => {
    const d = azureRules.find((r) => r.faces.terraform?.id === row.id)!;
    expect(d.faces.arm?.id).toBe(row.ports);
  });
});

describe("a provider default keeps a defaulted resource silent", () => {
  test.each([
    ["TF301", "default", "allow_nested_items_to_be_public unset (default false)"],
    ["TF305", "default", "role_based_access_control_enabled unset (default true)"],
    ["TF307", "default", "admin_enabled unset (default false)"],
  ])("%s: %s, %s", async (id, label) => {
    const negative = await loadFixture(id, "negative");
    expect(checkOf(id).check(negative).filter((x) => (x.entity ?? "").endsWith(`.${label}`))).toEqual([]);
    const positive = await loadFixture(id, "positive");
    expect(checkOf(id).check(positive).filter((x) => (x.entity ?? "").endsWith(`.${label}`))).toEqual([]);
  });

  test("TF304: a site_config that leaves minimum_tls_version unset takes the default 1.2", async () => {
    const d = checkOf("TF304").check(await loadFixture("TF304", "negative"));
    expect(d).toEqual([]);
  });
});

describe("every resource type of a multi-type rule is read", () => {
  test.each(["TF302", "TF303", "TF304"])("%s names all four azurerm app resources", (id) => {
    expect(faceOf(id).resources.map((r) => r.type)).toEqual([
      "azurerm_linux_web_app",
      "azurerm_windows_web_app",
      "azurerm_linux_function_app",
      "azurerm_windows_function_app",
    ]);
  });
});
