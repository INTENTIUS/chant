/** The promotion file's reader, the binding of a wave's decision to it, and how a promotion ended from the files its jobs left, each in a directory of its own as GitHub downloads artifacts. */

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { OpWavesSpec } from "../op/op-waves";
import { writeWaveOutcomeFile, type WaveMemberStatus } from "../wave-blocked";
import { parsePromotionFile, promotionDecisionProblem, promotionEnd, type PromotionFile } from "./promotion-file";

const D = (c: string) => `sha256:${c.repeat(64)}`;
const promotion: PromotionFile = {
  version: 1,
  pipeline: "shop",
  stage: "prod",
  base: "a".repeat(40),
  release: { digest: D("1"), commit: "b".repeat(40), label: "v1" },
  approval: { approvedBy: "alice", approvedAt: "2026-12-01T00:00:00.000Z" },
  waves: [{ wave: 1, name: "eu", digest: D("e") }, { wave: 2, name: "us", digest: D("f") }],
  checkout: { move: true },
};
const text = JSON.stringify(promotion);
const { id } = parsePromotionFile(text, "promotion.json");
const spec = { name: "shop-prod" } as OpWavesSpec;

test("a file that names no release, no commit or digests without an approval is refused", () => {
  const bad = (over: object, why: RegExp) => expect(() => parsePromotionFile(JSON.stringify({ ...promotion, ...over }), "p.json")).toThrow(why);
  expect(() => parsePromotionFile("{", "p.json")).toThrow(/p\.json is not a promotion file: it is not JSON/);
  bad({ version: 2 }, /not version 1/);
  bad({ base: "main" }, /base is not a commit/);
  bad({ release: { digest: D("1") } }, /no release with its commit/);
  bad({ waves: [{ wave: 2, name: "us" }] }, /waves do not read/);
  bad({ approval: undefined }, /do not go together/);
});

test("an apply is refused under another promotion's decision, and at a digest the approval did not name", () => {
  const decision = (over: object) => ({ digest: D("e"), members: [], status: "approved" as const, promotionId: id, ...over });
  expect(promotionDecisionProblem(promotion, id, 1, decision({}))).toBeUndefined();
  expect(promotionDecisionProblem(promotion, id, 1, decision({ promotionId: undefined }))).toContain("was decided for no promotion");
  expect(promotionDecisionProblem(promotion, id, 1, decision({ promotionId: D("9") }))).toContain("was decided for another promotion");
  expect(promotionDecisionProblem(promotion, id, 1, decision({ digest: D("9") }))).toContain("was approved with wave 1 at");
});

describe("how it ended", () => {
  type Job = { wave: number; share?: number; members: Record<string, WaveMemberStatus> };
  const ended = (jobs: Job[],decisions: Array<Record<string, unknown>> = [{ status: "approved" }, { status: "approved" }]) => {
    const cwd = mkdtempSync(join(tmpdir(), "chant-promotion-end-"));
    const dir = join(cwd, ".chant/op-waves/shop-prod");
    for (const [i, job] of jobs.entries()) {
      const own = join(dir, "outcomes", `job-${i}`);
      mkdirSync(own, { recursive: true });
      writeWaveOutcomeFile(own, job.wave, job.share !== undefined ? { share: job.share } : {}, Object.fromEntries(Object.entries(job.members).map(([m, status]) => [m, { status }])), `2026-12-01T00:00:0${i}.000Z`);
    }
    mkdirSync(dir, { recursive: true });
    decisions.forEach((d, i) => writeFileSync(join(dir, `wave-${i + 1}.json`), JSON.stringify({ digest: D("e"), members: [{}], promotionId: id, ...d })));
    const got = promotionEnd(spec, promotion, id, cwd);
    return [got.exitCode, got.wave, got.failed];
  };
  const eu: Job[] = [{ wave: 1, members: { a: "decided", b: "decided" } }, { wave: 1, share: 1, members: { a: "applied" } }, { wave: 1, share: 2, members: { b: "applied" } }];

  test("every wave applied, with the shares' outcomes over the decision's", () => {
    expect(ended([...eu, { wave: 2, share: 1, members: { c: "applied" } }])).toEqual([0, undefined, []]);
  });
  test("a wave that waits", () => {
    expect(ended([...eu, { wave: 2, members: { c: "waiting" } }], [{ status: "approved" }, { status: "waiting" }])).toEqual([3, 2, []]);
  });
  test("a wave whose plans moved, at the decision or on the machine", () => {
    expect(ended(eu, [{ status: "approved" }, { status: "refused", refused: { reason: "moved" } }])).toEqual([4, 2, []]);
    expect(ended([{ wave: 1, share: 1, members: { a: "not-applied" } }])).toEqual([4, 1, []]);
  });
  test("a failed run, one whose applying job never reported, and a wave that never ran", () => {
    expect(ended([{ wave: 1, share: 1, members: { a: "failed" } }])).toEqual([1, 1, ["a"]]);
    expect(ended(eu.slice(0, 2))).toEqual([1, 1, ["b"]]);
    expect(ended(eu)).toEqual([1, 2, []]);
  });
  test("a decision for another promotion", () => {
    expect(ended(eu, [{ status: "approved", promotionId: D("9") }])).toEqual([1, 1, []]);
  });
});
