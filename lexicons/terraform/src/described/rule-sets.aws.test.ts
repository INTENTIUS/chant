/**
 * The aws rule set rules TF202-TF210 (#5679), moved from WAW022, WAW027,
 * WAW039, WAW041, WAW045, WAW050, WAW053, WAW064 and WAW018: each rule's source face
 * over its `.tf` fixtures and its plan face over its plan fixtures. The
 * registration checks (check, catalog entry, plan export, presets) are in
 * `rule-sets.test.ts`, which iterates every set rule.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { checkPlan } from "@intentius/chant/plan-policy/testing";
import type { PlanPolicy } from "@intentius/chant/plan-policy";
import type { PostSynthCheck, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { loadFixture } from "../lint/post-synth/fixtures/load";
import { blocksToEntities } from "../hcl/parse";
import { postSynthChecks } from "../lint/post-synth";
import { describedRules } from "../lint/rule-sets";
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
  { id: "TF202", positive: ["warning TF202/aws_lambda_function.detached", "warning TF202/aws_lambda_function.plain"], notDetermined: ["info TF202/aws_lambda_function.var"], fail: ["aws_lambda_function.plain"], unknown: ["aws_lambda_function.var"] },
  { id: "TF203", positive: ["warning TF203/aws_dynamodb_table.off", "warning TF203/aws_dynamodb_table.unset"], notDetermined: ["info TF203/aws_dynamodb_table.var"], fail: ["aws_dynamodb_table.unset"], unknown: ["aws_dynamodb_table.var"] },
  { id: "TF204", positive: ["error TF204/aws_rds_cluster.off"], notDetermined: ["info TF204/aws_rds_cluster.var"], fail: ["aws_rds_cluster.off"], unknown: ["aws_rds_cluster.var"] },
  { id: "TF205", positive: ["error TF205/aws_db_proxy.off", "error TF205/aws_db_proxy.unset"], notDetermined: ["info TF205/aws_db_proxy.var"], fail: ["aws_db_proxy.off"], unknown: ["aws_db_proxy.var"] },
  {
    id: "TF206",
    positive: ["error TF206/aws_alb_listener.alias", "error TF206/aws_lb_listener.old", "error TF206/aws_lb_listener.unset"],
    notDetermined: ["info TF206/aws_lb_listener.policy", "info TF206/aws_lb_listener.proto"],
    fail: ["aws_lb_listener.old"],
    unknown: ["aws_lb_listener.policy"],
  },
  { id: "TF207", positive: ["error TF207/aws_cognito_user_pool.off", "error TF207/aws_cognito_user_pool.plain"], notDetermined: ["info TF207/aws_cognito_user_pool.var"], fail: ["aws_cognito_user_pool.plain"], unknown: ["aws_cognito_user_pool.var"] },
  {
    id: "TF208",
    positive: ["error TF208/aws_ecr_repository.off", "error TF208/aws_ecr_repository.plain"],
    notDetermined: ["info TF208/aws_ecr_repository.filtered", "info TF208/aws_ecr_repository.var"],
    fail: ["aws_ecr_repository.plain"],
    unknown: ["aws_ecr_repository.var", "aws_ecr_repository.filtered"],
  },
  // Built from the description that also builds WAW018 (#5692).
  {
    id: "TF210",
    positive: ["error TF210/aws_s3_account_public_access_block.account", "error TF210/aws_s3_bucket_public_access_block.partial"],
    notDetermined: ["info TF210/aws_s3_bucket_public_access_block.var"],
    fail: ["aws_s3_bucket_public_access_block.partial"],
    unknown: ["aws_s3_bucket_public_access_block.var"],
  },
  { id: "TF209", positive: ["warning TF209/aws_ec2_transit_gateway_route.drop"], notDetermined: ["info TF209/aws_ec2_transit_gateway_route.var"], fail: ["aws_ec2_transit_gateway_route.drop"], unknown: ["aws_ec2_transit_gateway_route.var"] },
];

const checkOf = (id: string): PostSynthCheck => {
  const c = postSynthChecks.find((x) => x.id === id);
  if (!c) throw new Error(`no post-synth check ${id} in the barrel`);
  return c;
};
const faceOf = (id: string) => describedRules.map((d) => d.faces.terraform).find((f) => f?.id === id)!;
const planOf = (id: string): PlanPolicy => (awsPlan as Record<string, unknown>)[id] as PlanPolicy;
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

// #5692: as WAW053 does, TF208 accepts registry scanning that covers every repository on the repository's Region.
describe("TF208 and registry scanning", () => {
  async function inline(source: string) {
    const entities = await blocksToEntities([{ name: "main.tf", source }], "T");
    return { outputs: new Map(), entities, buildResult: { outputs: new Map(), entities, warnings: [], errors: [], sourceFileCount: 1 } };
  }
  const registry = (attrs: string, filter = '"*"') => `
resource "aws_ecr_registry_scanning_configuration" "r" {
  scan_type = "BASIC"
${attrs}
  rule {
    scan_frequency = "SCAN_ON_PUSH"
    repository_filter {
      filter      = ${filter}
      filter_type = "WILDCARD"
    }
  }
}
`;
  const run = async (source: string) => checkOf("TF208").check(await inline(source)).map((d) => `${d.severity} ${d.message}`);

  test("a configuration on another provider or Region does not cover the repository", async () => {
    const repo = 'resource "aws_ecr_repository" "x" {\n  name = "x"\n}\n';
    expect(await run(registry('  provider = aws.west') + repo)).toHaveLength(1);
    expect(await run(registry('  region = "eu-west-1"') + repo)).toHaveLength(1);
    expect(await run(registry('  region = "eu-west-1"') + 'resource "aws_ecr_repository" "x" {\n  name   = "x"\n  region = "eu-west-1"\n}\n')).toEqual([]);
  });

  test("a Region from a variable leaves a covering configuration not determined; a narrow one still fails", async () => {
    const repo = 'resource "aws_ecr_repository" "x" {\n  name = "x"\n}\n';
    const [covering] = await run(registry("  region = var.region") + repo);
    expect(covering).toMatch(/^info Not determined: "aws_ecr_repository\.x" /);
    const narrow = await run(registry("  region = var.region", '"prod-*"') + repo);
    expect(narrow).toHaveLength(1);
    expect(narrow[0]).toMatch(/^error "aws_ecr_repository\.x" does not set/);
  });

  test("a filter from a variable is not determined, and names the configuration", async () => {
    const [d] = await run(registry("", "var.filter") + 'resource "aws_ecr_repository" "x" {\n  name = "x"\n}\n');
    expect(d).toBe(
      'info Not determined: "aws_ecr_repository.x" in aws_ecr_registry_scanning_configuration.r, `filter` is an expression (var.filter). TF208 does not evaluate expressions, so it cannot tell whether this repository\'s images are scanned on push.',
    );
  });

  test("over a plan: a filter known only after apply denies, named; one on another Region does not cover", async () => {
    const unknown = await checkPlan(planOf("TF208"), planFixture("TF208", "unknown"));
    expect(unknown.denials.map((f) => f.message)).toContain(
      "Not determined at plan time: aws_ecr_repository.filtered: in aws_ecr_registry_scanning_configuration.from_var, `rule[0].repository_filter[0].filter` is known only after apply, so TF208 cannot tell whether the repository's images are scanned on push. Make the value known at plan time.",
    );
    const fail = await checkPlan(planOf("TF208"), planFixture("TF208", "fail"));
    expect(fail.denials).toHaveLength(1);
    expect(fail.denials[0]!.message).toMatch(/^aws_ecr_repository\.plain plans a repository without/);
  });
});
