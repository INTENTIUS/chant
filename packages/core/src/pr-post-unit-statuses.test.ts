/** `pr-post --unit-statuses` (#5709): a status per unit beside the plan's one, from either result document. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { TERRAGUCCI, TERRAGUCCI_NOTE } from "./__fixtures__/product-words";
import { withProductWords } from "./ci-product-words";
import type { ForgeStatus, PrForge } from "./pr-forge";
import { planNoteHandoff, PR_PLAN_NOTE_FILE, type PrPlanNote, type PrPlanUnitState } from "./pr-plan-note";
import type { PrReport } from "./pr-loop";
import { postPlanReport, PR_PLAN_REPORT_FILE, UNIT_STATUS_LIMIT } from "./pr-post";

const NOTE = JSON.parse(readFileSync(join(import.meta.dirname, "__fixtures__", "pr-loop", "terragucci-plan.note.json"), "utf-8")) as PrPlanNote;
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function post(unitStates: PrPlanUnitState[] | undefined, extra: object = {}) {
  const dir = mkdtempSync(join(tmpdir(), "chant-unit-status-"));
  dirs.push(dir);
  writeFileSync(join(dir, PR_PLAN_NOTE_FILE), JSON.stringify(planNoteHandoff(NOTE, { pr: 7, env: "default", state: "success", description: "ok", ...(unitStates ? { unitStates } : {}) })));
  const statuses: ForgeStatus[] = [];
  const forge = {
    kind: "github",
    host: "github.com",
    setStatus: async (_sha: string, s: ForgeStatus) => void statuses.push(s),
    upsertNote: async () => "1",
    findComment: async () => undefined,
  } as unknown as PrForge;
  const r = await withProductWords(TERRAGUCCI, () => postPlanReport({ forge, dir, pr: 7, head: NOTE.head, env: "default", result: "success", noteWords: TERRAGUCCI_NOTE, unitStatuses: true, ...extra }));
  return { r, statuses: statuses.map((s) => [s.context, s.state, s.description]) };
}

describe("a plan note hand-off's unit states", () => {
  const units: PrPlanUnitState[] = [{ unit: "live/app", state: "success", description: "2 to create" }, { unit: "live/db", state: "failure", description: "failed to plan" }];

  test("each unit has a status under the plan's own", async () => {
    expect((await post(units)).statuses).toEqual([
      ["terragucci/plan", "success", "ok"],
      ["terragucci/plan:live/app", "success", "2 to create"],
      ["terragucci/plan:live/db", "failure", "failed to plan"],
    ]);
  });

  test("off, or with no unit states, the plan's one status stands alone", async () => {
    expect((await post(units, { unitStatuses: false })).statuses).toHaveLength(1);
    expect((await post(undefined)).statuses).toHaveLength(1);
  });

  test("a plan job that failed passes no unit", async () => {
    expect((await post(units, { result: "failure" })).statuses.map((s) => s[1])).toEqual(["failure", "failure", "failure"]);
  });

  test("the names are the change's: one that is not plain is left out, and the count is bounded", async () => {
    const odd = await post([{ unit: "a b\nc", state: "success", description: "" }]);
    expect(odd.statuses).toHaveLength(1);
    expect(odd.r.warnings.join()).toContain("a name no status can carry");
    const many = await post(Array.from({ length: UNIT_STATUS_LIMIT + 5 }, (_, i) => ({ unit: `u${i}`, state: "success" as const, description: "" })));
    expect(many.statuses).toHaveLength(UNIT_STATUS_LIMIT + 1);
  });

  test("a unit state that is none of the three refuses the hand-off", async () => {
    const { r } = await post([{ unit: "a", state: "merged" as never, description: "" }]);
    expect(r).toMatchObject({ state: "failure", refused: expect.stringContaining("unitStates") });
  });
});

describe("a plan report's members", () => {
  test("each member has a status from its counts, and one that failed to plan fails", async () => {
    const report = JSON.parse(readFileSync(join(import.meta.dirname, "__fixtures__", "pr-loop", "pr-plan.golden.json"), "utf-8")) as PrReport;
    const [first] = report.members;
    const members = [{ ...first!, member: "shop-dev", status: "planned" as const, counts: { create: 1, update: 0, replace: 0, delete: 2 } }, { ...first!, member: "shop-prod", status: "plan-failed" as const, error: "no credentials" }];
    const dir = mkdtempSync(join(tmpdir(), "chant-unit-status-"));
    dirs.push(dir);
    writeFileSync(join(dir, PR_PLAN_REPORT_FILE), JSON.stringify({ ...report, members }));
    const statuses: ForgeStatus[] = [];
    const forge = { kind: "github", host: "github.com", setStatus: async (_sha: string, s: ForgeStatus) => void statuses.push(s), upsertNote: async () => "1", findComment: async () => undefined } as unknown as PrForge;
    const { refused } = await postPlanReport({ forge, dir, pr: report.pr!, head: report.head, env: report.env, result: "success", unitStatuses: true });
    expect(refused).toBeUndefined();
    expect(statuses.slice(1).map((s) => [s.context, s.state, s.description])).toEqual([
      ["chant/plan:shop-dev", "success", "1 to create, 2 to delete"],
      ["chant/plan:shop-prod", "failure", "failed to plan: no credentials"],
    ]);
  });
});
