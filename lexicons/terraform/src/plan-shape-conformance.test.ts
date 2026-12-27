/**
 * `terraformPlanShape` passes core's plan shape conformance (#4425, #5712).
 * The preview is a recorded plan made before its upstream applied; the other
 * four are the same plan with the change each scenario names.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { checkPlanShapeConformance } from "@intentius/chant/components";
import { terraformPlanShape } from "./plan-shape";

interface Change {
  address: string;
  type: string;
  change: { actions: string[]; before: unknown; after: unknown; after_unknown: unknown };
}
type Plan = { resource_changes: Change[] };

const plan = (): Plan => JSON.parse(readFileSync(join(import.meta.dirname, "__fixtures__", "change-set", "terraform.plan.json"), "utf-8")) as Plan;
const CONFIG = "terraform_data.config";

/** The member planned again once the upstream applied, with `edit` made to the plan. */
const real = (edit: (changes: Change[]) => Change[] = (c) => c) => {
  const doc = plan();
  return terraformPlanShape({ ...doc, resource_changes: edit(doc.resource_changes) }, "estate", { knownInputs: { "net.id": "vpc-1" } });
};

test("terraform plan shapes conform", async () => {
  expect(
    await checkPlanShapeConformance({
      lexicon: "terraform",
      preview: () => terraformPlanShape(plan(), "estate", { unknownInputs: ["net.id"] }),
      fresh: () => real(),
      added: () => real((c) => [...c, { address: "terraform_data.extra", type: "terraform_data", change: { actions: ["create"], before: null, after: { input: "x" }, after_unknown: {} } }]),
      missing: () => real((c) => c.filter((r) => r.address !== CONFIG)),
      replaced: () => real((c) => c.map((r) => (r.address === CONFIG ? { ...r, change: { ...r.change, actions: ["delete", "create"] } } : r))),
    }),
  ).toEqual([]);
});
