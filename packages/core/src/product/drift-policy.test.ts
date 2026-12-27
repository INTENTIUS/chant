import { describe, expect, test } from "vitest";
import { driftIssueFingerprint, driftRunFingerprint, keepDriftIssue, type DriftIssueRecord } from "../drift-issue";
import { productDefault } from "./defaults";
import { DRIFT_GRAIN_DEFAULT, driftNotice, driftOutcome, type DriftPolicy, type DriftRead } from "./drift-policy";

const rec = (member: string, address: string, status: DriftIssueRecord["status"]): DriftIssueRecord => ({ member, address, status });
const perTarget: DriftPolicy = { response: { issue: true, then: "nothing" }, grain: "target", statuses: ["drifted", "missing"], attribute: false };
const perRepo: DriftPolicy = { response: { issue: true, then: "pull-request" }, grain: "repository", statuses: ["drifted", "missing", "undeclared"], attribute: false };

const reads: DriftRead[] = [
  { target: "shop/prod", records: [rec("shop", "a", "drifted"), rec("shop", "b", "in-sync")] },
  { target: "shop/dev", records: [rec("shop", "a", "in-sync")] },
];

describe("driftOutcome", () => {
  test("a run that found drift exits 2, and its fingerprint is the notice's", () => {
    const o = driftOutcome(reads, perTarget);
    expect(o).toMatchObject({ status: "drift", exit: 2, drifted: ["shop/prod"], failed: [], then: "nothing" });
    expect(o.fingerprint).toBe(driftRunFingerprint([{ stack: "shop/prod", records: reads[0]!.records }]));
  });

  test("with no response and no grain named, drift is kept as an issue per target and asks for nothing more", () => {
    const { response: _, grain: _grain, ...rest } = perRepo;
    expect(driftOutcome(reads, rest)).toEqual(driftOutcome(reads, { ...rest, grain: "target", response: { issue: true, then: "nothing" } }));
    expect(DRIFT_GRAIN_DEFAULT).toBe(productDefault("stage.drift issue per", "terragucci"));
  });

  test("a clean run exits 0 and clears", () => {
    const o = driftOutcome([reads[1]!], { ...perRepo });
    expect(o).toMatchObject({ status: "done", exit: 0, then: "nothing" });
    expect(o.fingerprint).toBeUndefined();
    expect(o.issues.map((i) => i.action)).toEqual(["clear"]);
  });

  test("one issue per target", () => {
    const o = driftOutcome(reads, perTarget);
    expect(o.issues.map((i) => [i.target, i.action])).toEqual([["shop/prod", "keep"], ["shop/dev", "clear"]]);
    expect(o.issues[0]!.fingerprint).toBe(driftIssueFingerprint(reads[0]!.records));
    // A record keeps its own member here.
    expect(o.issues[0]!.input.records).toBe(reads[0]!.records);
  });

  test("one issue for the repository names each record's target", () => {
    const o = driftOutcome(reads, perRepo);
    expect(o.issues).toHaveLength(1);
    expect(o.issues[0]).toMatchObject({ action: "keep", drifted: ["shop/prod"] });
    expect(o.issues[0]!.target).toBeUndefined();
    expect(o.issues[0]!.input.records.map((r) => r.member)).toEqual(["shop/prod", "shop/prod", "shop/dev"]);
    expect(o.then).toBe("pull-request");
  });

  test("the statuses decide what drift is, everywhere", () => {
    const only = [{ target: "envs/dev", records: [rec("envs/dev", "x", "undeclared")] }];
    expect(driftOutcome(only, perTarget).exit).toBe(0);
    const o = driftOutcome(only, perRepo);
    expect(o.exit).toBe(2);
    expect(o.issues[0]!.input.statuses).toEqual(["drifted", "missing", "undeclared"]);
    expect(() => driftOutcome(only, { ...perRepo, statuses: [] })).toThrow(/at least one status/);
  });

  test("a failed read exits 1 over drift, and leaves its own issue alone", () => {
    const some = [...reads, { target: "shop/eu", records: [], failed: "timed out" }];
    const o = driftOutcome(some, perTarget);
    expect(o).toMatchObject({ status: "failed", exit: 1, drifted: ["shop/prod"], failed: [{ target: "shop/eu", why: "timed out" }] });
    expect(o.issues[2]).toMatchObject({ action: "leave", input: { unknown: "timed out" } });
    // The repository's issue still says what drifted.
    expect(driftOutcome(some, perRepo).issues[0]!.action).toBe("keep");
    expect(driftOutcome(some.slice(1), perRepo).issues[0]).toMatchObject({ action: "leave", input: { unknown: "shop/eu could not be read" } });
  });

  test("a resource that could not be read is a failed read only when nothing drifted", () => {
    const unread: DriftIssueRecord = { ...rec("m", "u", "not-observed"), unobserved: { reason: "not-reached", detail: "throttled" } } as DriftIssueRecord;
    expect(driftOutcome([{ target: "t", records: [unread] }], perTarget)).toMatchObject({ exit: 1, failed: [{ target: "t", why: expect.stringMatching(/1 resource could not be read.*u: throttled/) }] });
    expect(driftOutcome([{ target: "t", records: [unread, rec("m", "a", "missing")] }], perTarget).exit).toBe(2);
  });

  test("a response with no issue plans none, and still exits 2", () => {
    const o = driftOutcome(reads, { ...perTarget, response: { issue: false, then: "apply" } });
    expect(o).toMatchObject({ exit: 2, issues: [], then: "apply" });
  });

  test("attribution is asked for the drifted targets alone and lands in the notes", () => {
    const asked: string[][] = [];
    const o = driftOutcome(reads, { ...perTarget, attribute: (t) => (asked.push([...t]), ["Who:", ...t]) });
    expect(asked).toEqual([["shop/prod"]]);
    expect(o.issues[0]!.input.notes).toEqual(["Who:", "shop/prod"]);
    expect(o.issues[1]!.input.notes).toBeUndefined();
  });

  test("the plan and keepDriftIssue agree on each action", async () => {
    const some = [...reads, { target: "shop/eu", records: [], failed: "timed out" }];
    const calls: string[] = [];
    const forge = {
      trackIssue: async (_m: string, issue: unknown, match?: { closeOnClear?: boolean }) => {
        calls.push(issue ? "keep" : match?.closeOnClear ? "clear" : "leave");
        return { action: "none" as const };
      },
    };
    const o = driftOutcome(some, perTarget);
    for (const i of o.issues) await keepDriftIssue(forge as never, { words: { product: "p", title: () => "t" }, environment: i.target!, ...i.input });
    expect(calls).toEqual(o.issues.map((i) => i.action));
  });
});

describe("driftNotice", () => {
  const found = driftOutcome(reads, perTarget);
  const failed = driftOutcome([{ target: "x", records: [], failed: "no" }], perTarget);

  test("names what drifted, with the run's fingerprint", () => {
    expect(driftNotice(found, { kept: [], repeats: "suppress", when: "drift" })).toEqual({ send: true, input: { changed: ["shop/prod"], fingerprint: found.fingerprint } });
  });

  test("a repeat is suppressed only when asked and every issue was unchanged", () => {
    const same = [{ action: "unchanged" }];
    expect(driftNotice(found, { kept: same, repeats: "suppress", when: "drift" })).toMatchObject({ send: false, reason: "repeat", fingerprint: found.fingerprint });
    expect(driftNotice(found, { kept: same, repeats: "send", when: "drift" }).send).toBe(true);
    expect(driftNotice(found, { kept: [{ action: "updated" }], repeats: "suppress", when: "drift" }).send).toBe(true);
    // One of two issues could not be kept, so the finding is not known to be a repeat.
    const two = driftOutcome([reads[0]!, { ...reads[0]!, target: "shop/eu" }], perTarget);
    expect(driftNotice(two, { kept: same, repeats: "suppress", when: "drift" }).send).toBe(true);
  });

  test("a failed read with no drift sends only under drift-or-failed", () => {
    expect(driftNotice(failed, { kept: [], repeats: "send", when: "drift" })).toEqual({ send: false, reason: "no-drift" });
    expect(driftNotice(failed, { kept: [], repeats: "send", when: "drift-or-failed" })).toEqual({ send: true, input: { changed: [], failed: ["x"] } });
  });
});
