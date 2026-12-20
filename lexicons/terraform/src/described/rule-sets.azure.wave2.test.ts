/**
 * The azure rules of the Terraform `azure` set added in the second wave
 * (#5679): each rule's source face over its `.tf` fixtures and its plan face
 * over its plan fixtures. Registration (check, catalog entry, lineage, plan
 * export) is covered for every set rule by `rule-sets.test.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { checkPlan } from "@intentius/chant/plan-policy/testing";
import type { PlanPolicy } from "@intentius/chant/plan-policy";
import type { PostSynthCheck, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { loadFixture } from "../lint/post-synth/fixtures/load";
import { postSynthChecks } from "../lint/post-synth";
import { describedRules, handWrittenSetRules } from "../lint/rule-sets";
import * as azurePlan from "../plan-rules/azure";

const PLAN_FIXTURES = join(import.meta.dirname, "..", "__fixtures__", "plan-rules");
type Plan = { resource_changes: Array<{ address: string; change: { after: Record<string, unknown>; after_unknown: Record<string, unknown>; actions: string[] } }>; configuration?: unknown };
const planFixture = (id: string, name: string): Plan => JSON.parse(readFileSync(join(PLAN_FIXTURES, id, `${name}.json`), "utf-8"));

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
    id: "TF308",
    positive: ["error TF308/azurerm_subscription_policy_assignment.audit_only"],
    notDetermined: ["info TF308/azurerm_resource_policy_assignment.assignment"],
    fail: ["azurerm_subscription_policy_assignment.assignment"],
    unknown: ["azurerm_subscription_policy_assignment.assignment"],
  },
  {
    id: "TF309",
    positive: ["warning TF309/azurerm_mssql_database.warehouse"],
    notDetermined: ["info TF309/azurerm_mssql_database.db"],
    fail: ["azurerm_mssql_database.db"],
    unknown: ["azurerm_mssql_database.db"],
  },
  {
    id: "TF310",
    positive: ["warning TF310/azurerm_virtual_machine.legacy"],
    notDetermined: ["info TF310/azurerm_virtual_machine.vm"],
    fail: ["azurerm_virtual_machine.vm"],
    unknown: ["azurerm_virtual_machine.vm"],
  },
  {
    id: "TF311",
    positive: ["warning TF311/azurerm_linux_virtual_machine.web", "warning TF311/azurerm_virtual_machine.legacy"],
    notDetermined: ["info TF311/azurerm_linux_virtual_machine.vm"],
    fail: ["azurerm_linux_virtual_machine.vm", "azurerm_virtual_machine.legacy"],
    unknown: ["azurerm_linux_virtual_machine.vm"],
  },
  {
    id: "TF312",
    positive: ["warning TF312/azurerm_mssql_server.bare", "warning TF312/azurerm_mssql_server.off"],
    notDetermined: ["info TF312/azurerm_mssql_server.db"],
    fail: ["azurerm_mssql_server.db", "azurerm_mssql_server.off"],
    unknown: ["azurerm_mssql_server.db"],
  },
  {
    id: "TF313",
    positive: ["warning TF313/azurerm_network_interface.web"],
    notDetermined: ["info TF313/azurerm_network_interface.nic"],
    fail: ["azurerm_network_interface.nic"],
    unknown: ["azurerm_network_interface.nic"],
  },
];

const checkOf = (id: string): PostSynthCheck => {
  const c = postSynthChecks.find((x) => x.id === id);
  if (!c) throw new Error(`no post-synth check ${id} in the barrel`);
  return c;
};
const levelOf = (id: string): "error" | "warning" =>
  describedRules.map((d) => d.faces.terraform).find((f) => f?.id === id)?.level ?? handWrittenSetRules.find((h) => h.id === id)!.level;
const planOf = (id: string): PlanPolicy => (azurePlan as Record<string, unknown>)[id] as PlanPolicy;
const verdicts = (d: PostSynthDiagnostic[]) => d.map((x) => `${x.severity} ${x.entity}`).sort();

describe.each(RULES)("$id over .tf source", (row) => {
  test("positive.tf: the findings at the rule's level", async () => {
    const d = checkOf(row.id).check(await loadFixture(row.id, "positive"));
    expect(verdicts(d)).toEqual(row.positive);
    for (const x of d) {
      expect(x).toMatchObject({ checkId: row.id, lexicon: "terraform", severity: levelOf(row.id) });
      expect(x.message).toMatch(/^"(?:data\.)?[a-z0-9_]+\.[\w-]+" /);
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
  const level = () => (levelOf(row.id) === "error" ? "denials" : "warnings");
  const other = () => (levelOf(row.id) === "error" ? "warnings" : "denials");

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


describe("TF308 and TF309: an unset value takes the provider default", () => {
  test("TF308 plan: an enforce the configuration leaves unset, unknown in the plan, reads as the default true", async () => {
    expect(await checkPlan(planOf("TF308"), planFixture("TF308", "pass"))).toEqual({ denials: [], warnings: [] });
  });

  test("TF311: an empty boot_diagnostics block turns boot diagnostics on", async () => {
    expect(checkOf("TF311").check(await loadFixture("TF311", "negative"))).toEqual([]);
  });
});

describe("TF312 and TF313 follow references between resources", () => {
  test("TF312 plan: a policy names a new server by reference in the configuration, an existing one by its known id", async () => {
    expect(await checkPlan(planOf("TF312"), planFixture("TF312", "pass"))).toEqual({ denials: [], warnings: [] });
  });

  test("TF312: a policy with enabled = false does not audit its server", async () => {
    const v = await checkPlan(planOf("TF312"), planFixture("TF312", "fail"));
    expect(v.warnings[1]!.message).toContain("its auditing policy sets `enabled = false`");
  });

  test("TF313: a group on the NIC's subnet covers the NIC (AZR028 fires there; TF313 does not)", async () => {
    expect(checkOf("TF313").check(await loadFixture("TF313", "negative"))).toEqual([]);
    expect(await checkPlan(planOf("TF313"), planFixture("TF313", "pass"))).toEqual({ denials: [], warnings: [] });
  });

  test("TF313: the finding names the uncovered subnet", async () => {
    const [d] = checkOf("TF313").check(await loadFixture("TF313", "positive"));
    expect(d!.message).toContain("its subnet azurerm_subnet.app");
  });
});
