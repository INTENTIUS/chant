import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { RULE_SETS, ruleSetIds } from "../lint/rule-sets";
import * as awsPlan from "../plan-rules/aws";
import * as azurePlan from "../plan-rules/azure";
import * as gcpPlan from "../plan-rules/gcp";
import * as checkovPlan from "../plan-rules/checkov";

/**
 * `docs/pages/rule-sets.mdx` states how many rules each opt-in set has, in the
 * Rules column of its first table. The count is typed, so this test reads it
 * back against the registry: the set's check ids and its plan module's
 * exports. A rule added to a set without the page changing fails here.
 */
const pkgDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const page = readFileSync(join(pkgDir, "docs", "pages", "rule-sets.mdx"), "utf-8");

const PLAN_MODULES: Record<(typeof RULE_SETS)[number], Record<string, unknown>> = { aws: awsPlan, azure: azurePlan, gcp: gcpPlan, checkov: checkovPlan };

/** The table's rows by set: `| \`aws\` | \`TF200\` to \`TF226\` | 27 | ... | \`...plan-rules/aws\` |`. */
function rows(): Map<string, { ids: string; count: number; module: string }> {
  const out = new Map<string, { ids: string; count: number; module: string }>();
  for (const line of page.split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    const set = /^`(\w+)`$/.exec(cells[1] ?? "")?.[1];
    if (!set || !/^\d+$/.test(cells[3] ?? "")) continue;
    out.set(set, { ids: cells[2], count: Number(cells[3]), module: cells[5] });
  }
  return out;
}

describe("rule-sets.mdx stays in sync with the rule sets", () => {
  const table = rows();
  const ids = ruleSetIds();

  test("the page has one row for each rule set", () => {
    expect([...table.keys()].sort()).toEqual([...RULE_SETS].sort());
  });

  for (const set of RULE_SETS) {
    test(`${set}: the stated count is the set's registered rules and its plan exports`, () => {
      const row = table.get(set);
      expect(row, `no row for ${set}`).toBeDefined();
      expect(row!.count, `the page says ${row!.count} ${set} rules; the registry has ${ids[set].length}`).toBe(ids[set].length);
      expect(Object.keys(PLAN_MODULES[set]).length, `${set} plan module exports`).toBe(ids[set].length);
      expect(row!.module).toBe(`\`@intentius/chant-lexicon-terraform/plan-rules/${set}\``);
    });
  }

  test("a TF set's id range is its first and last rule", () => {
    for (const set of RULE_SETS) {
      if (set === "checkov") continue;
      const sorted = [...ids[set]].sort();
      expect(table.get(set)!.ids).toBe(`\`${sorted[0]}\` to \`${sorted[sorted.length - 1]}\``);
    }
  });
});
