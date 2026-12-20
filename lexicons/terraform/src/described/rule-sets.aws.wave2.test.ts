/**
 * The second wave of the aws rule set (#5679): rules whose Terraform checks
 * are written by hand or built from a Terraform-only description
 * (`./aws.ts`), registered through `../lint/set-rules-aws.ts`. Each rule's
 * source check over its `.tf` fixtures, its plan policy over its plan
 * fixtures, and the registration a set rule needs (opt-in check, catalog
 * entry crediting the chant rule it ports, plan export, presets).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { checkPlan } from "@intentius/chant/plan-policy/testing";
import { isPlanPolicy, type PlanPolicy } from "@intentius/chant/plan-policy";
import type { PostSynthCheck, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { loadFixture } from "../lint/post-synth/fixtures/load";
import { blocksToEntities } from "../hcl/parse";
import { postSynthChecks } from "../lint/post-synth";
import { ruleSetIds, setRules, terraformRuleSetCatalog } from "../lint/rule-sets";
import { terraformPlugin } from "../plugin";
import * as awsPlan from "../plan-rules/aws";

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
    id: "TF210",
    positive: ["error TF210/aws_s3_account_public_access_block.account", "error TF210/aws_s3_bucket_public_access_block.partial"],
    notDetermined: ["info TF210/aws_s3_bucket_public_access_block.var"],
    fail: ["aws_s3_bucket_public_access_block.partial"],
    unknown: ["aws_s3_bucket_public_access_block.var"],
  },
  {
    id: "TF211",
    positive: ["error TF211/aws_s3_bucket.open", "error TF211/aws_s3_bucket.weak"],
    notDetermined: ["info TF211/aws_s3_bucket.passed", "info TF211/aws_s3_bucket.var"],
    fail: ["aws_s3_bucket.open"],
    unknown: ["aws_s3_bucket.var"],
  },
  { id: "TF212", positive: ["error TF212/aws_ecs_task_definition.app"], notDetermined: ["info TF212/aws_ecs_task_definition.flag", "info TF212/aws_ecs_task_definition.local"], fail: ["aws_ecs_task_definition.app"], unknown: ["aws_ecs_task_definition.app"] },
  {
    id: "TF213",
    positive: ["error TF213/aws_security_group.web", "error TF213/aws_security_group_rule.all", "error TF213/aws_vpc_security_group_ingress_rule.redis"],
    notDetermined: ["info TF213/aws_vpc_security_group_ingress_rule.search"],
    fail: ["aws_security_group.web"],
    unknown: ["aws_vpc_security_group_ingress_rule.search"],
  },
  { id: "TF214", positive: ["error TF214/aws_cognito_user_pool_client.implicit"], notDetermined: ["info TF214/aws_cognito_user_pool_client.var"], fail: ["aws_cognito_user_pool_client.implicit"], unknown: ["aws_cognito_user_pool_client.var"] },
  { id: "TF215", positive: ["warning TF215/aws_ecs_task_definition.app", "warning TF215/aws_ecs_task_definition.app"], notDetermined: ["info TF215/aws_ecs_task_definition.var"], fail: ["aws_ecs_task_definition.app"], unknown: ["aws_ecs_task_definition.var"] },
  { id: "TF216", positive: ["warning TF216/aws_cloudfront_distribution.open"], notDetermined: ["info TF216/aws_cloudfront_distribution.var"], fail: ["aws_cloudfront_distribution.open"], unknown: ["aws_cloudfront_distribution.guarded"] },
  { id: "TF217", positive: ["warning TF217/aws_cognito_user_pool.optional", "warning TF217/aws_cognito_user_pool.unset"], notDetermined: ["info TF217/aws_cognito_user_pool.var"], fail: ["aws_cognito_user_pool.unset"], unknown: ["aws_cognito_user_pool.var"] },
  {
    id: "TF218",
    positive: ["warning TF218/aws_alb_listener.alias", "warning TF218/aws_lb_listener.plain"],
    notDetermined: ["info TF218/aws_lb_listener.omitted", "info TF218/aws_lb_listener.var"],
    fail: ["aws_lb_listener.plain"],
    unknown: ["aws_lb_listener.omitted"],
  },
  { id: "TF219", positive: ["warning TF219/aws_alb.off", "warning TF219/aws_lb.bucket_only", "warning TF219/aws_lb.plain"], notDetermined: ["info TF219/aws_lb.var"], fail: ["aws_lb.plain"], unknown: ["aws_lb.var"] },
  { id: "TF220", positive: ["warning TF220/aws_ecs_task_definition.app"], notDetermined: ["info TF220/aws_ecs_task_definition.templated"], fail: ["aws_ecs_task_definition.app"], unknown: ["aws_ecs_task_definition.templated"] },
  { id: "TF221", positive: ["warning TF221/aws_cloudwatch_log_group.unset", "warning TF221/aws_cloudwatch_log_group.zero"], notDetermined: ["info TF221/aws_cloudwatch_log_group.var"], fail: ["aws_cloudwatch_log_group.unset"], unknown: ["aws_cloudwatch_log_group.var"] },
  { id: "TF222", positive: ["error TF222/aws_cloudtrail.org", "error TF222/aws_cloudtrail.paused"], notDetermined: ["info TF222/aws_cloudtrail.var"], fail: ["aws_cloudtrail.paused"], unknown: ["aws_cloudtrail.var"] },
  { id: "TF223", positive: ["warning TF223/aws_db_instance.unset", "warning TF223/aws_rds_cluster.off"], notDetermined: ["info TF223/aws_db_instance.var"], fail: ["aws_db_instance.unset"], unknown: ["aws_db_instance.var"] },
  { id: "TF224", positive: ["error TF224/aws_organizations_policy.deny_leave"], notDetermined: ["info TF224/aws_organizations_policy.deny_leave"], fail: ["aws_organizations_policy.deny_leave"], unknown: ["aws_organizations_policy.deny_leave"] },
  { id: "TF225", positive: ["error TF225/aws_db_instance.off"], notDetermined: ["info TF225/aws_db_instance.var"], fail: ["aws_db_instance.off"], unknown: ["aws_db_instance.var"] },
  { id: "TF226", positive: ["error TF226/aws_lambda_function.old"], notDetermined: ["info TF226/aws_lambda_function.var"], fail: ["aws_lambda_function.old"], unknown: ["aws_lambda_function.var"] },
];

const checkOf = (id: string): PostSynthCheck => {
  const c = postSynthChecks.find((x) => x.id === id);
  if (!c) throw new Error(`no post-synth check ${id} in the barrel`);
  return c;
};
const ruleOf = (id: string) => {
  const r = setRules.find((x) => x.id === id);
  if (!r) throw new Error(`no set rule ${id} in set-rules-aws.ts`);
  return r;
};
const planOf = (id: string): PlanPolicy => (awsPlan as Record<string, unknown>)[id] as PlanPolicy;
const verdicts = (d: PostSynthDiagnostic[]) => d.map((x) => `${x.severity} ${x.entity}`).sort();
const load = (id: string, name: string) => loadFixture(id, name);
/** A context over one inline `.tf` source, rooted at `T`. */
async function inline(source: string) {
  const entities = await blocksToEntities([{ name: "main.tf", source }], "T");
  return { outputs: new Map(), entities, buildResult: { outputs: new Map(), entities, warnings: [], errors: [], sourceFileCount: 1 } };
}

describe.each(RULES)("$id over .tf source", (row) => {
  test("positive.tf: the findings at the rule's level", async () => {
    const d = checkOf(row.id).check(await load(row.id, "positive"));
    expect(verdicts(d)).toEqual(row.positive);
    for (const x of d) {
      expect(x).toMatchObject({ checkId: row.id, lexicon: "terraform", severity: ruleOf(row.id).level });
      expect(x.message).toMatch(/^"[a-z0-9_]+\.[\w-]+" /);
    }
  });

  test("negative.tf: silent", async () => {
    expect(checkOf(row.id).check(await load(row.id, "negative"))).toEqual([]);
  });

  test("not-determined.tf: info only, each message starting Not determined", async () => {
    const d = checkOf(row.id).check(await load(row.id, "not-determined"));
    expect(verdicts(d)).toEqual(row.notDetermined);
    for (const x of d) expect(x.message).toMatch(new RegExp(`^Not determined: "[^"]+" .+\\. ${row.id} (does not evaluate|reads only)`));
  });
});

describe.each(RULES)("$id over a plan", (row) => {
  const level = () => (ruleOf(row.id).level === "error" ? "denials" : "warnings");
  const other = () => (ruleOf(row.id).level === "error" ? "warnings" : "denials");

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
    for (const f of v[level()]) expect(f.message).toMatch(new RegExp(`^Not determined at plan time: ${f.resource.replace(/[.[\]]/g, "\\$&")}: .*known only after apply`));
  });
});

describe("messages name what the rule found", () => {
  test("TF210 names the settings that are off, omitted ones included", async () => {
    const d = checkOf("TF210").check(await load("TF210", "positive"));
    const partial = d.find((x) => x.entity?.endsWith(".partial"))!;
    expect(partial.message).toContain("`block_public_policy`, `ignore_public_acls`, `restrict_public_buckets` off");
    expect(partial.message).not.toContain("`block_public_acls`,");
  });

  test("TF215 names each volume", async () => {
    const d = checkOf("TF215").check(await load("TF215", "positive"));
    expect(d.map((x) => x.message.match(/volume "(\w+)"/)?.[1]).sort()).toEqual(["data", "logs"]);
  });

  test("TF222 tells a paused trail from a one-Region organization trail", async () => {
    const d = checkOf("TF222").check(await load("TF222", "positive"));
    expect(d.find((x) => x.entity?.endsWith(".paused"))!.message).toContain("`enable_logging = false`, so it records nothing");
    expect(d.find((x) => x.entity?.endsWith(".org"))!.message).toContain("misses activity in every other Region");
  });
});

describe("set rules outside a description's set (set-rules-aws.ts)", () => {
  const aws = setRules.filter((r) => r.set === "aws");
  const ids = aws.map((r) => r.id);

  test("the table above covers every aws set rule listed there", () => {
    for (const id of ids) expect(RULES.map((r) => r.id)).toContain(id);
  });

  test.each(aws.map((r) => [r.id, r] as const))("%s: an opt-in check in its set, with the entry's description", (id, r) => {
    const c = checkOf(id);
    expect(c.description).toBe(r.description);
    expect(c.auditOptIn).toBe(true);
    expect(c.ruleSet).toBe(r.set);
  });

  test.each(aws.map((r) => [r.id, r] as const))("%s: a plan policy exported under its id from plan-rules/<set>", (id) => {
    const p = planOf(id);
    expect(isPlanPolicy(p)).toBe(true);
    expect(p.name).toBe(id);
  });

  test.each(aws.map((r) => [r.id, r] as const))("%s: a catalog entry crediting the rule it ports", (id, r) => {
    const m = terraformRuleSetCatalog[id]!;
    expect(m).toMatchObject({ id, tier: r.catalog.tier, category: r.catalog.category, title: r.catalog.title, yamlBased: false });
    expect((m.lineage ?? []).filter((l) => l.tool === "chant").map((l) => l.rule)).toEqual(r.ports);
    expect(terraformPlugin.auditCatalog?.()[id]).toEqual(m);
  });

  test("each is in its set, and in neither recommended nor all", () => {
    const presets = terraformPlugin.lintPresets!();
    const sets = ruleSetIds();
    for (const r of aws) {
      expect(sets[r.set]).toContain(r.id);
      expect(presets[r.set]).toContain(r.id);
      expect(presets.recommended).not.toContain(r.id);
      expect(presets.all).not.toContain(r.id);
    }
  });

  test("no id is both a set rule here and a described set rule", () => {
    const all = Object.values(ruleSetIds()).flat();
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("TF211 reads the statement, not only its presence", () => {
  const bucketWith = (statement: string) => `
resource "aws_s3_bucket" "b" {
  bucket = "orders"
}

resource "aws_s3_bucket_policy" "b" {
  bucket = aws_s3_bucket.b.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [${statement}]
  })
}
`;

  test("a TLS deny for one principal only is not TLS-only", async () => {
    const d = checkOf("TF211").check(await inline(bucketWith(`{ Effect = "Deny", Principal = { AWS = "arn:aws:iam::123456789012:root" }, Action = "s3:*", Resource = "*", Condition = { Bool = { "aws:SecureTransport" = "false" } } }`)));
    expect(verdicts(d)).toEqual(["error T/aws_s3_bucket.b"]);
    expect(d[0]!.message).toContain("has a bucket policy with no statement that denies requests without TLS");
  });

  test("a condition value from a variable is not determined", async () => {
    const d = checkOf("TF211").check(await inline(bucketWith(`{ Effect = "Deny", Principal = "*", Action = "s3:*", Resource = "*", Condition = { Bool = { "aws:SecureTransport" = var.flag } } }`)));
    expect(verdicts(d)).toEqual(["info T/aws_s3_bucket.b"]);
    expect(d[0]!.message).toContain("aws:SecureTransport is");
  });

  test("a policy in the root whose bucket cannot be resolved makes an unmatched bucket not determined", async () => {
    const d = checkOf("TF211").check(await inline(`
resource "aws_s3_bucket" "b" {
  bucket = "orders"
}

resource "aws_s3_bucket_policy" "other" {
  bucket = var.bucket
  policy = "{}"
}
`));
    expect(verdicts(d)).toEqual(["info T/aws_s3_bucket.b"]);
    expect(d[0]!.message).toContain("`aws_s3_bucket_policy.other` may name it");
  });

  test("plan: a policy whose bucket is known only after apply and named by no reference leaves every bucket not determined", async () => {
    const plan = {
      format_version: "1.2",
      planned_values: {},
      resource_changes: [
        { address: "aws_s3_bucket.b", mode: "managed", type: "aws_s3_bucket", name: "b", change: { actions: ["create"], before: null, after: { bucket: "orders" }, after_unknown: { policy: true } } },
        { address: "aws_s3_bucket_policy.other", mode: "managed", type: "aws_s3_bucket_policy", name: "other", change: { actions: ["create"], before: null, after: { policy: "{}" }, after_unknown: { bucket: true } } },
      ],
    };
    const v = await checkPlan(planOf("TF211"), plan);
    expect(v.denials.map((f) => f.message)).toEqual([expect.stringMatching(/^Not determined at plan time: aws_s3_bucket\.b: `aws_s3_bucket_policy\.other` may name it/)]);
  });
});

describe("TF212 and TF220 name the container", () => {
  test("TF212", async () => {
    const [d] = checkOf("TF212").check(await load("TF212", "positive"));
    expect(d!.message).toContain('container "agent" sets `privileged = true`');
  });

  test("TF220", async () => {
    const [d] = checkOf("TF220").check(await load("TF220", "positive"));
    expect(d!.message).toContain('container "sidecar" has no `logConfiguration`');
  });
});

describe("TF213 exempts exactly port 80 or 443", () => {
  test("the message names what is open; the 443 rule beside it is silent", async () => {
    const d = checkOf("TF213").check(await load("TF213", "positive"));
    expect(d.map((x) => x.message.replace(/ Only TCP.*/, ""))).toEqual([
      '"aws_security_group.web" ingress rule 2 allows ingress from 0.0.0.0/0 on tcp port 8080.',
      '"aws_security_group_rule.all" allows ingress from 0.0.0.0/0 on every port (protocol -1).',
      '"aws_vpc_security_group_ingress_rule.redis" allows ingress from ::/0 on tcp port 6379.',
    ]);
  });

  test("a range that holds 443 is not exempt", async () => {
    const d = checkOf("TF213").check(
      await inline(`
resource "aws_security_group_rule" "range" {
  type              = "ingress"
  security_group_id = "sg-0a1b2c3d4e5f60718"
  from_port         = 80
  to_port           = 443
  protocol          = "tcp"
  cidr_blocks       = ["0.0.0.0/0"]
}
`),
    );
    expect(d.map((x) => x.message)).toEqual([expect.stringContaining("on tcp ports 80-443")]);
  });

  test("plan: a known private CIDR settles a rule whose ports are unknown", async () => {
    const plan = {
      format_version: "1.2",
      planned_values: {},
      resource_changes: [
        { address: "aws_vpc_security_group_ingress_rule.p", mode: "managed", type: "aws_vpc_security_group_ingress_rule", name: "p", change: { actions: ["create"], before: null, after: { ip_protocol: "tcp", cidr_ipv4: "10.0.0.0/8" }, after_unknown: { from_port: true, to_port: true } } },
      ],
    };
    expect(await checkPlan(planOf("TF213"), plan)).toEqual({ denials: [], warnings: [] });
  });
});

describe("TF225 over a plan reads the configuration for an unset retention", () => {
  test("with no configuration section, an unset retention known only after apply is not determined", async () => {
    const doc = planFixture("TF225", "pass") as Record<string, unknown>;
    const { configuration: _drop, ...bare } = doc;
    const v = await checkPlan(planOf("TF225"), bare);
    expect(v.denials.map((f) => f.message)).toEqual([expect.stringMatching(/^Not determined at plan time: aws_db_instance\.unset: `backup_retention_period` is known only after apply/)]);
  });
});
