/**
 * `pulumiPlanShape` passes core's plan shape conformance (#4425, #5712).
 * The preview is a recorded `pulumi preview --json` made before its upstream
 * applied; the other four are the same steps with the change each scenario
 * names.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { checkPlanShapeConformance } from "@intentius/chant/components";
import { pulumiPreviewPart, type PulumiStep } from "./change-set";
import { pulumiPlanShape, type PulumiPlanShapeOptions } from "./plan-shape";

const steps = (): PulumiStep[] =>
  (JSON.parse(readFileSync(join(import.meta.dirname, "testdata", "pulumi-preview", "preview.json"), "utf-8")) as { steps: PulumiStep[] }).steps;
const member = "corpus-aws-ts/floci";
const QUEUE = "urn:pulumi:floci::corpus-aws-ts::aws:sqs/queue:Queue::events";
const shape = (list: PulumiStep[], opts: PulumiPlanShapeOptions) => pulumiPlanShape(pulumiPreviewPart({ member, preview: { steps: list }, stack: "floci" }), member, opts);

/** The member previewed again once the upstream applied, with `edit` made to its steps. */
const real = (edit: (s: PulumiStep[]) => PulumiStep[] = (s) => s) => shape(edit(steps()), { knownInputs: { "net.vpcId": "vpc-1" } });

test("pulumi preview shapes conform", async () => {
  expect(
    await checkPlanShapeConformance({
      lexicon: "pulumi",
      preview: () => shape(steps(), { unknownInputs: ["net.vpcId"] }),
      fresh: () => real(),
      added: () => real((s) => [...s, { op: "create", urn: "urn:pulumi:floci::corpus-aws-ts::aws:s3/bucket:Bucket::extra", newState: { type: "aws:s3/bucket:Bucket", inputs: { bucket: "extra" } } }]),
      missing: () => real((s) => s.filter((x) => x.urn !== QUEUE)),
      replaced: () => real((s) => s.map((x) => (x.urn === QUEUE ? { ...x, op: "replace" } : x))),
    }),
  ).toEqual([]);
});
