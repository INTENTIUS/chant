/**
 * The gcp rules of the Terraform `gcp` set, TF402-TF406 (#5679): each rule's
 * source face over its `.tf` fixtures and its plan face over its plan fixtures. Registration (check, catalog entry, lineage, plan
 * export) is covered for every set rule by `rule-sets.test.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { checkPlan } from "@intentius/chant/plan-policy/testing";
import { type PlanPolicy } from "@intentius/chant/plan-policy";
import type { PostSynthCheck, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { loadFixture } from "../lint/post-synth/fixtures/load";
import { postSynthChecks } from "../lint/post-synth";
import { describedRules } from "../lint/rule-sets";
import * as gcpPlan from "../plan-rules/gcp";

const PLAN_FIXTURES = join(import.meta.dirname, "..", "__fixtures__", "plan-rules");
const planFixture = (id: string, name: string): unknown => JSON.parse(readFileSync(join(PLAN_FIXTURES, id, `${name}.json`), "utf-8"));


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
    id: "TF402",
    positive: ["warning TF402/google_storage_bucket.off", "warning TF402/google_storage_bucket.unset"],
    notDetermined: ["info TF402/google_storage_bucket.bucket"],
    fail: ["google_storage_bucket.bucket"],
    unknown: ["google_storage_bucket.bucket"],
  },
  {
    id: "TF403",
    positive: ["warning TF403/google_storage_bucket.off", "warning TF403/google_storage_bucket.unset"],
    notDetermined: ["info TF403/google_storage_bucket.bucket"],
    fail: ["google_storage_bucket.bucket"],
    unknown: ["google_storage_bucket.bucket"],
  },
  {
    id: "TF404",
    positive: ["warning TF404/google_sql_database_instance.off", "warning TF404/google_sql_database_instance.unset"],
    notDetermined: ["info TF404/google_sql_database_instance.db"],
    fail: ["google_sql_database_instance.db"],
    unknown: ["google_sql_database_instance.db"],
  },
  {
    id: "TF405",
    positive: ["warning TF405/google_compute_firewall.open"],
    notDetermined: ["info TF405/google_compute_firewall.rule"],
    fail: ["google_compute_firewall.rule"],
    unknown: ["google_compute_firewall.rule"],
  },
  {
    id: "TF406",
    positive: ["warning TF406/google_container_cluster.empty", "warning TF406/google_container_cluster.unset"],
    notDetermined: ["info TF406/google_container_cluster.cluster"],
    fail: ["google_container_cluster.cluster"],
    unknown: ["google_container_cluster.cluster"],
  },
];

const checkOf = (id: string): PostSynthCheck => {
  const c = postSynthChecks.find((x) => x.id === id);
  if (!c) throw new Error(`no post-synth check ${id} in the barrel`);
  return c;
};
const faceOf = (id: string) => describedRules.map((d) => d.faces.terraform).find((f) => f?.id === id)!;
const planOf = (id: string): PlanPolicy => {
  const f = faceOf(id);
  return (gcpPlan as Record<string, unknown>)[id] as PlanPolicy;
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


describe("a Terraform face is error or warning", () => {
  test("TF403 is a warning where WGC107 is info", () => {
    expect(faceOf("TF403").level).toBe("warning");
    expect(describedRules.find((d) => d.faces.terraform?.id === "TF403")!.faces.kcc!.level).toBe("info");
  });
});
