/**
 * The gcp rules of the Terraform `gcp` set added in the second wave (#5679),
 * and the corrections to TF404 and TF405: each rule's source face over its
 * `.tf` fixtures and its plan face over its plan fixtures. Registration
 * (check, catalog entry, lineage, plan export) is covered for every set rule
 * by `rule-sets.test.ts`.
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
import * as gcpPlan from "../plan-rules/gcp";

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
    id: "TF407",
    positive: [
      "warning TF407/data.google_iam_policy.doc",
      "warning TF407/google_bigquery_dataset.shared",
      "warning TF407/google_cloud_run_v2_service_iam_member.invoker",
      "warning TF407/google_pubsub_topic_iam_policy.inline",
      "warning TF407/google_storage_bucket_acl.acl",
      "warning TF407/google_storage_bucket_iam_binding.readers",
    ],
    notDetermined: ["info TF407/google_storage_bucket_acl.acl", "info TF407/google_storage_bucket_iam_member.viewer"],
    fail: [
      "google_storage_bucket_iam_member.viewer",
      "google_storage_bucket_iam_binding.team",
      "google_project_iam_policy.project",
      "google_storage_bucket_acl.acl",
      "google_bigquery_dataset.data",
    ],
    unknown: ["google_storage_bucket_iam_member.viewer", "google_project_iam_policy.project", "google_bigquery_dataset.data"],
  },
  {
    id: "TF408",
    positive: ["warning TF408/google_sql_database_instance.plain", "warning TF408/google_storage_bucket.plain"],
    notDetermined: ["info TF408/google_storage_bucket.bucket"],
    fail: ["google_storage_bucket.bucket", "google_sql_database_instance.db"],
    unknown: ["google_storage_bucket.bucket"],
  },
  {
    id: "TF409",
    positive: ["warning TF409/google_container_node_pool.named", "warning TF409/google_container_node_pool.unset"],
    notDetermined: ["info TF409/google_container_node_pool.pool"],
    fail: ["google_container_node_pool.pool"],
    unknown: ["google_container_node_pool.pool"],
  },
  {
    id: "TF410",
    positive: ["error TF410/google_org_policy_policy.off"],
    notDetermined: ["info TF410/google_org_policy_policy.policy"],
    fail: ["google_org_policy_policy.policy"],
    unknown: ["google_org_policy_policy.policy"],
  },
  {
    id: "TF411",
    positive: ["warning TF411/google_org_policy_policy.bare", "warning TF411/google_org_policy_policy.empty"],
    notDetermined: ["info TF411/google_org_policy_policy.policy"],
    fail: ["google_org_policy_policy.policy"],
    unknown: ["google_org_policy_policy.policy"],
  },
  {
    id: "TF412",
    positive: ["error TF412/google_project_iam_audit_config.all"],
    notDetermined: ["info TF412/google_organization_iam_audit_config.all"],
    fail: ["google_project_iam_audit_config.all"],
    unknown: ["google_project_iam_audit_config.all"],
  },
];

const checkOf = (id: string): PostSynthCheck => {
  const c = postSynthChecks.find((x) => x.id === id);
  if (!c) throw new Error(`no post-synth check ${id} in the barrel`);
  return c;
};
const levelOf = (id: string): "error" | "warning" =>
  describedRules.map((d) => d.faces.terraform).find((f) => f?.id === id)?.level ?? handWrittenSetRules.find((h) => h.id === id)!.level;
const planOf = (id: string): PlanPolicy => (gcpPlan as Record<string, unknown>)[id] as PlanPolicy;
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

describe("TF404 skips read replicas (corrected from WGC108)", () => {
  test("source: a replica named by reference or by literal is silent; a replica named by a variable is not determined", async () => {
    expect(checkOf("TF404").check(await loadFixture("TF404", "negative"))).toEqual([]);
    expect(verdicts(checkOf("TF404").check(await loadFixture("TF404", "not-determined-replica")))).toEqual(["info TF404/google_sql_database_instance.maybe_replica"]);
  });

  test("plan: the replica beside the failing primary passes; an unset master_instance_name, unknown in the plan, reads as unset", async () => {
    const v = await checkPlan(planOf("TF404"), planFixture("TF404", "fail"));
    expect(v.warnings.map((f) => f.resource)).toEqual(["google_sql_database_instance.db"]);
    expect(v.warnings[0]!.message).toContain("without `settings.backup_configuration.enabled = true`");
  });

  test("plan: an existing primary reads master_instance_name as an empty string and still fails", async () => {
    const plan = planFixture("TF404", "fail");
    const db = plan.resource_changes[0]!;
    db.change.actions = ["no-op"];
    db.change.after.master_instance_name = "";
    delete db.change.after_unknown.master_instance_name;
    const v = await checkPlan(planOf("TF404"), plan);
    expect(v.warnings.map((f) => f.resource)).toEqual(["google_sql_database_instance.db"]);
  });

  test("plan: a master_instance_name the configuration sets but the plan does not know is not determined", async () => {
    const plan = planFixture("TF404", "fail");
    const config = plan.configuration as { root_module: { resources: Array<{ expressions: Record<string, unknown> }> } };
    config.root_module.resources[0]!.expressions.master_instance_name = { references: ["var.primary"] };
    const v = await checkPlan(planOf("TF404"), plan);
    expect(v.warnings.map((f) => f.resource)).toEqual(["google_sql_database_instance.db"]);
    expect(v.warnings[0]!.message).toMatch(/^Not determined at plan time: .*`master_instance_name` is known only after apply/);
  });

  test("plan: without a configuration section, an unknown master_instance_name stays unknown", async () => {
    const plan = planFixture("TF404", "fail");
    delete plan.configuration;
    const v = await checkPlan(planOf("TF404"), plan);
    expect(v.warnings[0]!.message).toMatch(/^Not determined at plan time:/);
  });
});

describe("TF405 judges only enabled ingress allow rules (corrected from WGC109)", () => {
  test("source: egress, deny and disabled rules open to 0.0.0.0/0 are silent", async () => {
    expect(checkOf("TF405").check(await loadFixture("TF405", "negative"))).toEqual([]);
  });

  test("source: an explicit INGRESS with disabled = false fires; a direction from a variable is not determined", async () => {
    expect(verdicts(checkOf("TF405").check(await loadFixture("TF405", "positive-ingress")))).toEqual(["warning TF405/google_compute_firewall.ingress"]);
    expect(verdicts(checkOf("TF405").check(await loadFixture("TF405", "not-determined-direction")))).toEqual(["info TF405/google_compute_firewall.either"]);
  });

  test("plan: the egress, deny and disabled rules in fail.json pass beside the open rule", async () => {
    const v = await checkPlan(planOf("TF405"), planFixture("TF405", "fail"));
    expect(v.warnings.map((f) => f.resource)).toEqual(["google_compute_firewall.rule"]);
  });

  test("plan: a direction the configuration sets but the plan does not know is not determined", async () => {
    const plan = planFixture("TF405", "fail");
    const config = plan.configuration as { root_module: { resources: Array<{ expressions: Record<string, unknown> }> } };
    config.root_module.resources[0]!.expressions.direction = { references: ["var.direction"] };
    const v = await checkPlan(planOf("TF405"), plan);
    expect(v.warnings.map((f) => f.resource)).toEqual(["google_compute_firewall.rule"]);
    expect(v.warnings[0]!.message).toMatch(/^Not determined at plan time: .*`direction` is known only after apply/);
  });
});

describe("TF407 reads members where each resource keeps them", () => {
  test("source: every public grant is named with where it is", async () => {
    const d = checkOf("TF407").check(await loadFixture("TF407", "positive"));
    const byEntity = Object.fromEntries(d.map((x) => [x.entity, x.message]));
    expect(byEntity["TF407/google_storage_bucket_acl.acl"]).toContain("`role_entity[1]` is `READER:allUsers`");
    expect(byEntity["TF407/google_pubsub_topic_iam_policy.inline"]).toContain("binding 1 names `allUsers`");
    expect(byEntity["TF407/google_bigquery_dataset.shared"]).toContain("`access[0].special_group` is `allAuthenticatedUsers`");
  });

  test("plan: a known public member in a partly unknown list settles the answer", async () => {
    const v = await checkPlan(planOf("TF407"), planFixture("TF407", "fail"));
    expect(v.warnings[1]!.message).toContain("`members[1]` is `allAuthenticatedUsers`");
  });

  test("plan: dataset access unknown and unset in the configuration is the API's default access; set there, it is not determined", async () => {
    expect((await checkPlan(planOf("TF407"), planFixture("TF407", "pass"))).warnings).toEqual([]);
    const v = await checkPlan(planOf("TF407"), planFixture("TF407", "unknown"));
    expect(v.warnings.map((f) => f.resource)).toContain("google_bigquery_dataset.data");
  });
});

describe("TF408 to TF412: what the corrected conditions leave out", () => {
  test("TF408 plan: a key created in the same plan, referenced in the configuration, is set though unknown", async () => {
    expect(await checkPlan(planOf("TF408"), planFixture("TF408", "pass"))).toEqual({ denials: [], warnings: [] });
  });

  test("TF409: a dedicated service account with cloud-platform passes, and so does cloud-platform.read-only on the default one", async () => {
    expect(checkOf("TF409").check(await loadFixture("TF409", "negative"))).toEqual([]);
  });

  test("TF409 plan: a service account created in the same plan, referenced in the configuration, is not the default one", async () => {
    expect(await checkPlan(planOf("TF409"), planFixture("TF409", "pass"))).toEqual({ denials: [], warnings: [] });
  });

  test("TF410: an unconditional enforce FALSE fails; under a condition, or in a dry-run spec, it does not", async () => {
    expect(checkOf("TF410").check(await loadFixture("TF410", "negative"))).toEqual([]);
    const [d] = checkOf("TF410").check(await loadFixture("TF410", "positive"));
    expect(d!.message).toContain("rule 1 of `spec`");
  });

  test("TF411: inheriting, resetting or a dry-run spec is a policy that does something", async () => {
    expect(checkOf("TF411").check(await loadFixture("TF411", "negative"))).toEqual([]);
  });
});
