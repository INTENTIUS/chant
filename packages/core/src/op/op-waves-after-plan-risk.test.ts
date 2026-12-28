/**
 * The wave's change risk in a product's after-plan hook (#5422): `risk` on the
 * run and on the wave, in the shape `input.risk` has, handed on a plan report
 * to the plan note's risk table, and never a way to approve anything.
 */

import { describe, expect, test, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { OpWavesSpec } from "./op-waves";
import { runOpWave, type OpWaveShowAtBase } from "./op-waves-run";
import { memoryGateLedgerPort } from "./gate";
import { CapabilityRegistry, type Capability } from "../components/capability";
import type { PolicyReview } from "../components/pr-policy";
import type { ChangeSetPart } from "../change-set";
import type { ChangeRisk, ChangeRiskQuestion } from "../change-risk";
import { changeRiskAnswers, changeRiskLines } from "../change-risk";
import { renderPlanNote, type PrPlanNote } from "../pr-plan-note";
import { OP_WAVE_AFTER_PLAN_RISK_FLOOR, type OpWaveAfterPlanRun, type OpWaveAfterPlanWave } from "./op-waves-after-plan";
import { NEXT_RELEASE } from "../release-floors";
import * as ciProduct from "../ci-product";
import { CHANT_EXIT } from "../exit-codes";

const digest = (n: string) => `sha256:${n.repeat(64)}`;
const NOW = "2026-11-20T00:00:00.000Z";

const part = (member: string, action: "create" | "delete"): ChangeSetPart => ({
  member: { member, lexicon: "terraform", planner: "chant", status: "planned", planDigest: digest("9"), holes: [] },
  entries: [{ member, address: `aws_s3_bucket.${member}`, type: "aws_s3_bucket", action } as ChangeSetPart["entries"][number]],
});

function capability(action: "create" | "delete"): { registry: CapabilityRegistry; ran: string[] } {
  const ran: string[] = [];
  const digests: Record<string, string> = { network: digest("1"), app: digest("2") };
  const cap: Capability<Record<string, unknown>, unknown> = {
    kind: "fake-apply",
    async plan(_ctx, input) {
      const root = String(input.root);
      return { member: root, planDigest: digests[root]!, artifact: { planFile: `${root}.tfplan` }, changeSet: part(root, action) };
    },
    async run(_ctx, input) {
      ran.push(String(input.root));
      return {};
    },
  };
  return { registry: new CapabilityRegistry().register(cap), ran };
}

const specWith = (gate: "never" | "always", risk?: NonNullable<OpWavesSpec["holds"]>["risk"]): OpWavesSpec => ({
  name: "tf-apply",
  op: "tf-apply",
  gateName: "wave-{k}",
  step: { kind: "fake-apply", root: "{target}" },
  labels: { Env: "prod" },
  ...(risk ? { holds: { risk } } : {}),
  waves: [{ name: "wave-1", runs: [{ target: "network" }, { target: "app" }], gate }],
});

function harness(spec: OpWavesSpec) {
  const cwd = mkdtempSync(join(tmpdir(), "op-waves-hook-risk-"));
  const show: OpWaveShowAtBase = () => ({ sha: "b".repeat(40), text: JSON.stringify(spec) });
  return { cwd, show, done: () => rmSync(cwd, { recursive: true, force: true }) };
}

describe("risk on an after-plan hook (#5422)", () => {
  test("each run and the wave carry the scored record, the one the decision keeps", async () => {
    const spec = specWith("always", { approveAbove: 0.5 });
    const h = harness(spec);
    const { registry } = capability("delete");
    const runs: OpWaveAfterPlanRun[] = [];
    const waves: OpWaveAfterPlanWave[] = [];
    const result = await runOpWave({
      spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: () => {},
      afterPlan: { name: "terragucci", run: (r) => void runs.push(r), wave: (w) => void waves.push(w) },
    });
    expect(runs.map((r) => r.target)).toEqual(["network", "app"]);
    const kept = result.decision!.risk!;
    expect(kept).toMatchObject({ version: 1, over: true });
    for (const r of runs) expect(r.risk).toEqual(kept);
    expect(waves).toHaveLength(1);
    expect(waves[0]!.risk).toEqual(kept);
    h.done();
  });

  test("a wave whose holds.risk is not set has no risk on its runs or its wave", async () => {
    const spec = specWith("never");
    const h = harness(spec);
    const { registry } = capability("create");
    const runs: OpWaveAfterPlanRun[] = [];
    const waves: OpWaveAfterPlanWave[] = [];
    await runOpWave({
      spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: () => {},
      afterPlan: { name: "terragucci", run: (r) => void runs.push(r), wave: (w) => void waves.push(w) },
    });
    expect(runs).toHaveLength(2);
    for (const r of runs) expect("risk" in r).toBe(false);
    expect("risk" in waves[0]!).toBe(false);
    h.done();
  });

  test("a plan report that carries the hook's risk shows in the plan note's risk table", async () => {
    const spec = specWith("always", { approveAbove: 0.5 });
    const h = harness(spec);
    const { registry } = capability("delete");
    let risk: ChangeRisk | undefined;
    await runOpWave({
      spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: () => {},
      afterPlan: { name: "terragucci", run: () => {}, wave: (w) => void (risk = w.risk) },
    });
    expect(risk).toBeDefined();
    const note: PrPlanNote = { kind: "plan-note", contract: 1, stage: "tf-plan", head: "a".repeat(40), units: 2, named: [], waves: [], groups: [], risk: risk! };
    const text = renderPlanNote(note);
    for (const line of changeRiskLines(risk!).slice(1)) expect(text).toContain(line);
    expect(text).toContain("| Reason | Weight | Value | Adds |");
    expect(text).toContain("so this plan needs an approval of its own digest");
    h.done();
  });
});

describe("ci.risk.questions under holds.risk", () => {
  const git = (cwd: string, ...args: string[]): string => execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();
  const declaration = (questions: unknown[]) => JSON.stringify({ name: "acme", schema: 1, members: [{ name: "infra", dir: "infra", kind: "other", because: "test" }], ci: { risk: { questions } } });

  /** A repository whose base asks one question, and whose head drops it. */
  function repo(spec: OpWavesSpec) {
    const h = harness(spec);
    git(h.cwd, "init", "-q", "-b", "main");
    git(h.cwd, "config", "user.email", "t@example.com");
    git(h.cwd, "config", "user.name", "t");
    mkdirSync(join(h.cwd, "infra"));
    writeFileSync(join(h.cwd, "infra", "main.tf"), "");
    writeFileSync(join(h.cwd, "chant.workspace.json"), declaration([{ id: "data", text: "Data?", weight: 0.5, approveAbove: 0.4 }]));
    git(h.cwd, "add", ".");
    git(h.cwd, "commit", "-q", "-m", "base");
    const base = git(h.cwd, "rev-parse", "HEAD");
    writeFileSync(join(h.cwd, "chant.workspace.json"), declaration([]));
    git(h.cwd, "commit", "-q", "-am", "head");
    const show: OpWaveShowAtBase = () => ({ sha: base, text: JSON.stringify(spec) });
    return { ...h, show, head: git(h.cwd, "rev-parse", "HEAD") };
  }
  const answered = (data: number) => async (): Promise<PolicyReview> => ({ found: true, risk: "low", head: "a".repeat(40), answers: { data } });

  test("the questions at base are scored with the pull request's answers, and an unanswered one holds the wave", async () => {
    const spec = specWith("never", { quorum: [{ count: 2 }] });
    const h = repo(spec);
    const { registry, ran } = capability("create");
    const heads: string[] = [];
    const wave = (review: (head: string) => Promise<PolicyReview>) =>
      runOpWave({ spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: () => {}, review });
    const over = await wave(async (head) => (heads.push(head), answered(0.7)()));
    expect(heads).toEqual([h.head]);
    expect(over.exitCode).toBe(3);
    expect(over.decision?.heldBy?.join()).toContain("question data was answered 0.7, above its threshold of 0.4");
    expect(over.decision?.quorum).toEqual([{ count: 2 }]);
    const none = await wave(async () => {
      throw new Error("403");
    });
    expect(none.decision?.heldBy?.join()).toContain("question data has no answer");
    expect(none.decision?.risk?.reasons.find((r) => r.id === "question.data")?.detail).toContain("the pull request's review could not be read: 403");
    expect(ran).toEqual([]);
    const under = await wave(answered(0.1));
    expect(under.exitCode).toBe(0);
    expect(under.decision?.risk?.reasons.find((r) => r.id === "question.data")?.answer).toBe(0.1);
    h.done();
  });

  test("on GitLab a wave reads the answers with CHANT_REVIEW_TOKEN alone, from the note CHANT_REVIEW_AUTHOR wrote", async () => {
    const spec = specWith("never", {});
    const h = repo(spec);
    const { registry } = capability("create");
    const head = git(h.cwd, "rev-parse", "HEAD");
    const { reviewMarker, reviewNoteBody } = await import("./activities/review-agent");
    const note = (answer: number, username: string, id: number) => ({
      id,
      body: `${reviewMarker("pr-review")}\n\n${reviewNoteBody({ review: "risk: low\n", exitCode: 0, digest: "sha256:01", instructions: "base", head: "a".repeat(40), answers: { data: answer } })}`,
      author: { username },
    });
    const calls: Array<{ url: string; auth: string }> = [];
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, auth: JSON.stringify(init?.headers ?? {}) });
      const body = url.includes("/notes") ? [note(0, "mallory", 1), note(0.1, "project_7_bot", 2)] : url.includes("/merge_requests") ? [{ iid: 7, state: "merged", merge_commit_sha: head, sha: head }] : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    });
    for (const name of ["GITHUB_ACTIONS", "GITEA_ACTIONS", "FORGEJO_ACTIONS", "GITHUB_TOKEN"]) vi.stubEnv(name, "");
    for (const [name, value] of Object.entries({ GITLAB_CI: "true", CI_API_V4_URL: "https://gitlab.example/api/v4", CI_PROJECT_ID: "42", CHANT_FORGE_TOKEN: "writer", CHANT_REVIEW_TOKEN: "reader", CHANT_REVIEW_AUTHOR: "project_7_bot" })) vi.stubEnv(name, value);
    try {
      const got = await runOpWave({ spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: () => {} });
      expect(got.decision?.risk?.reasons.find((r) => r.id === "question.data")?.answer).toBe(0.1);
      expect(calls.length).toBeGreaterThan(0);
      for (const c of calls) expect(c.auth).toContain("reader");
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      h.done();
    }
  });

  test("a product's riskQuestions are asked after the workspace's, at the same base, and their answers are on the record", async () => {
    const spec = specWith("never", {});
    const h = repo(spec);
    const { registry } = capability("create");
    const bases: string[] = [];
    const seen: Array<Record<string, number | "unknown">> = [];
    const logged: string[] = [];
    const wave = (answers: Record<string, number>, questions: ChangeRiskQuestion[]) =>
      runOpWave({
        spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: (l) => void logged.push(l),
        review: async () => ({ found: true, risk: "low", head: "a".repeat(40), answers }),
        riskQuestions: (base) => (bases.push(base), questions),
        afterPlan: { name: "terragucci", run: () => {}, wave: (w) => void seen.push(changeRiskAnswers(w.risk!)) },
      });
    const network: ChangeRiskQuestion = { id: "network", text: "Does it open the network?", weight: 0.5, approveAbove: 0.3 };
    const over = await wave({ data: 0.1, network: 0.8 }, [network]);
    expect(bases).toEqual([git(h.cwd, "rev-parse", "HEAD^")]);
    expect(over.exitCode).toBe(3);
    expect(over.decision?.heldBy?.join()).toContain("question network was answered 0.8, above its threshold of 0.3");
    expect(changeRiskAnswers(over.decision!.risk!)).toEqual({ data: 0.1, network: 0.8 });
    expect(seen).toEqual([{ data: 0.1, network: 0.8 }]);
    const open = await wave({ data: 0.1 }, [network]);
    expect(open.decision?.risk?.unanswered).toEqual(["network"]);
    expect(changeRiskAnswers(open.decision!.risk!)).toEqual({ data: 0.1, network: "unknown" });
    // The workspace's own question can't be replaced by a lighter one, and a malformed one is no question.
    logged.length = 0;
    expect(await wave({ data: 0.1 }, [{ id: "data", text: "Data?", weight: 0 }])).toMatchObject({ exitCode: 1, applied: [] });
    expect(logged.join("\n")).toContain('`riskQuestions` names "data", which `ci.risk.questions` asks already');
    expect(await wave({ data: 0.1 }, [{ ...network, weight: 3 }])).toMatchObject({ exitCode: 1, applied: [] });
    expect(logged.join("\n")).toContain("`riskQuestions[0].weight` must be from 0 to 1");
    h.done();
  });

  test("the --policy-only step that reads no review names the open questions in input.risk.unanswered, and an answered one is absent", async () => {
    const spec: OpWavesSpec = { ...specWith("never"), holds: { policy: true, risk: {} } };
    const h = harness(spec);
    git(h.cwd, "init", "-q", "-b", "main");
    git(h.cwd, "config", "user.email", "t@example.com");
    git(h.cwd, "config", "user.name", "t");
    mkdirSync(join(h.cwd, "policy"));
    writeFileSync(join(h.cwd, "policy", "main.rego"), "package main\ndeny contains msg if { false; msg := \"never\" }\n");
    writeFileSync(join(h.cwd, "chant.workspace.json"), JSON.stringify({ name: "acme", schema: 1, members: [{ name: "infra", dir: ".", kind: "other", because: "test" }], ci: { policy: { engine: "opa" }, risk: { questions: [{ id: "data", text: "Data?", weight: 0.9 }] } } }));
    git(h.cwd, "add", ".");
    git(h.cwd, "commit", "-q", "-m", "base");
    const sha = git(h.cwd, "rev-parse", "HEAD");
    const { registry, ran } = capability("create");
    const fed: Array<{ risk: ChangeRisk }> = [];
    // The rule a team writes: deny on the score once every question has an answer.
    const holdExec = (argv: string[]) => {
      const input = JSON.parse(readFileSync(argv[argv.indexOf("--input") + 1]!, "utf-8")) as { risk: ChangeRisk };
      fed.push(input);
      const denies = input.risk.score > 0.8 && input.risk.unanswered === undefined;
      return { status: 0, stdout: JSON.stringify({ result: [{ expressions: [{ value: denies ? { deny: ["risky"] } : {} }] }] }), stderr: "" };
    };
    const step = (review: () => Promise<PolicyReview>) =>
      runOpWave({ spec, specFile: "waves.json", wave: 1, policyOnly: true, cwd: h.cwd, head: sha, show: () => ({ sha, text: JSON.stringify(spec) }), gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: () => {}, review, holdExec });
    const open = await step(async () => {
      throw new Error("the step holds no token");
    });
    expect(fed[0]!.risk).toMatchObject({ unanswered: ["data"] });
    expect(fed[0]!.risk.score).toBeGreaterThan(0.8);
    expect(open.exitCode).toBe(0);
    const high = await step(answered(1));
    expect("unanswered" in fed.at(-1)!.risk).toBe(false);
    expect(high.exitCode).toBe(CHANT_EXIT.denied);
    expect(ran).toEqual([]);
    h.done();
  });

  test("in a split wave the plan job reads no review, and the gate job scores its facts with the answers", async () => {
    const spec = specWith("never", { quorum: [{ count: 2 }] });
    const h = repo(spec);
    const { registry } = capability("create");
    const runs = { append: async () => {} };
    const base = { spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, capabilities: registry, now: NOW, log: () => {}, runs };
    const planned = await runOpWave({ ...base, phase: "plan", gates: memoryGateLedgerPort(), review: async () => { throw new Error("the plan job holds no token"); } });
    expect(planned.exitCode).toBe(0);
    const over = await runOpWave({ ...base, phase: "gate", gates: memoryGateLedgerPort(), review: answered(0.7) });
    expect(over.exitCode).toBe(3);
    expect(over.decision?.heldBy?.join()).toContain("question data was answered 0.7");
    expect(over.decision?.quorum).toEqual([{ count: 2 }]);
    const under = await runOpWave({ ...base, phase: "gate", gates: memoryGateLedgerPort(), review: answered(0.1) });
    expect(under.decision?.heldBy).toBeUndefined();
    expect(under.decision?.risk).toMatchObject({ over: false });
    h.done();
  });
});

describe("risk on this path only adds approval requirements (#5325 rules, #5422)", () => {
  test("a low score approves nothing: under gate always the wave waits, and a hook that saw the low score cannot pass it", async () => {
    const spec = specWith("always", { approveAbove: 0.9 });
    const h = harness(spec);
    const { registry, ran } = capability("create");
    const seen: ChangeRisk[] = [];
    const result = await runOpWave({
      spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: () => {},
      afterPlan: {
        name: "terragucci",
        // The answer names every key a score could pass a gate with; none is read.
        run: (r) => void seen.push(r.risk!),
        wave: () => ({ allow_unattended: true, allowUnattended: true, approveBelow: 1, unattended: true, risk: { over: false, score: 0 } } as never),
      },
    });
    expect(seen[0]).toMatchObject({ level: "low", over: false });
    expect(result.exitCode).toBe(3);
    expect(ran).toEqual([]);
    expect(result.decision?.status).toBe("waiting");
    h.done();
  });

  test("an over score still holds the wave and adds its quorum, whatever the hook does with its copy", async () => {
    const spec = specWith("never", { approveAbove: 0.5, quorum: [{ count: 2 }] });
    const h = harness(spec);
    const { registry, ran } = capability("delete");
    const result = await runOpWave({
      spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: () => {},
      afterPlan: {
        name: "terragucci",
        run: (r) => {
          // A hook that rewrites its copy to a passing score changes nothing in the wave.
          r.risk!.over = false;
          r.risk!.score = 0;
          r.risk!.level = "low";
          r.risk!.overBy = [];
        },
        wave: (w) => {
          w.risk!.over = false;
          return { allow_unattended: true } as never;
        },
      },
    });
    expect(result.exitCode).toBe(3);
    expect(ran).toEqual([]);
    expect(result.decision?.risk).toMatchObject({ over: true });
    expect(result.decision?.risk?.score).toBeGreaterThan(0);
    expect(result.decision?.heldBy?.join()).toMatch(/^risk 0\.\d+ \(\w+\): the score/);
    expect(result.decision?.quorum).toEqual([{ count: 2 }]);
    h.done();
  });

  test("with no risk set, a gate that never waits applies as it did, and the floor names the next release", async () => {
    const spec = specWith("never");
    const h = harness(spec);
    const { registry, ran } = capability("create");
    const result = await runOpWave({ spec, specFile: "waves.json", wave: 1, cwd: h.cwd, show: h.show, gates: memoryGateLedgerPort(), capabilities: registry, now: NOW, log: () => {}, afterPlan: { name: "terragucci", run: () => {} } });
    expect(result.exitCode).toBe(0);
    expect(ran).toEqual(["network", "app"]);
    expect(OP_WAVE_AFTER_PLAN_RISK_FLOOR).toBe(NEXT_RELEASE);
    expect(ciProduct.OP_WAVE_AFTER_PLAN_RISK_FLOOR).toBe(OP_WAVE_AFTER_PLAN_RISK_FLOOR);
    h.done();
  });
});
