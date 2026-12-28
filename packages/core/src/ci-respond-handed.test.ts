/**
 * A refused plan's summary across three jobs: the apply hands the refusal on
 * and runs no model, the model's job reads it as data and holds the key, and
 * the note job writes the note and the ledger record.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { postHandedSummary, readHandedSummary, readRefusedWave, runHandedSummary } from "./ci-respond-handed";
import { REFUSED_SUMMARY_DIR, REFUSED_WAVE_DIR_ENV, REFUSED_WAVE_RECORD } from "./ci-respond-summary-env";
import { respondMarker, type RefusedDiff } from "./ci-respond";
import { respondPrApply } from "./ci-respond-run";
import { refusedLedgerLines } from "./components/refused-wave-jobs";
import type { OpRunRecordInput } from "./op/runtime";
import type { PrReport } from "./pr-loop";

const temp = () => mkdtempSync(join(tmpdir(), "chant-refused-"));
const DIFF: RefusedDiff = {
  label: "pull request 12",
  reason: "moved",
  approved: "jcs1-sha256:aaa",
  current: "jcs1-sha256:bbb",
  members: [{ member: "app", approved: "jcs1-sha256:p1", current: "jcs1-sha256:p2", changes: [{ address: "aws_s3_bucket.logs", was: "update", now: "replace", attributes: ["bucket"] }] }],
};
const ANSWER = JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "The bucket is replaced now.", total_cost_usd: 0.01 });

function forgeOf() {
  const posted: { pr: number; marker: string; body: string }[] = [];
  return {
    posted,
    forge: {
      async upsertComment(pr: number, marker: string, body: string) {
        posted.push({ pr, marker, body });
        return { action: "created" as const, id: 1 };
      },
      async trackIssue() {
        return { action: "opened" as const, number: 1 };
      },
    },
  };
}

describe("the apply's side", () => {
  test("with the hand-over directory set it posts the diff, writes the refusal and runs no model", async () => {
    const dir = join(temp(), "refused");
    const { forge, posted } = forgeOf();
    const set = (digest: string, planDigest: string, action: string) => ({ digest, members: [{ member: "app", lexicon: "terraform", planner: "terraform", status: "planned", planDigest }], entries: [{ member: "app", address: "aws_s3_bucket.logs", action, attributes: [] }] });
    const report = { stage: "apply", status: "refused", refusal: "plan-changed", op: "pr-12", env: "prod", pr: 12, digest: "jcs1-sha256:bbb", approval: { status: "changed", approved: "jcs1-sha256:aaa" }, changeSet: set("jcs1-sha256:bbb", "jcs1-sha256:p2", "replace") } as unknown as PrReport;
    let ran = 0;
    await respondPrApply(forge, report, undefined, {
      read: async () => set("jcs1-sha256:aaa", "jcs1-sha256:p1", "update") as never,
      env: { CHANT_RESPOND: "wave-refused=summary" },
      summary: { env: { [REFUSED_WAVE_DIR_ENV]: dir, ANTHROPIC_API_KEY: "sk" }, run: async () => ({ stdout: String(++ran), exitCode: 0 }) },
    });
    expect(ran).toBe(0);
    expect(posted[0]!.body).not.toContain("summary was skipped");
    expect(readRefusedWave(readFileSync(join(dir, REFUSED_WAVE_RECORD), "utf8"))!.members[0]!.member).toBe("app");

    // The note job writes over the same note.
    const out = temp();
    writeFileSync(join(out, "summary.json"), JSON.stringify({ status: "summarized", summary: "s", reason: "r" }));
    const second = forgeOf();
    await postHandedSummary(second.forge, { pr: 12, env: "prod", dir, out });
    expect(second.posted[0]!.marker).toBe(posted[0]!.marker);
  });
});

describe("the refusal read back", () => {
  test("keeps what is a refusal and drops the rest", () => {
    expect(readRefusedWave(JSON.stringify(DIFF))).toEqual(DIFF);
    expect(readRefusedWave("not json")).toBeUndefined();
    expect(readRefusedWave(JSON.stringify({ ...DIFF, reason: "held" }))).toBeUndefined();
    expect(readRefusedWave(JSON.stringify({ ...DIFF, members: [{ member: 3 }] }))).toBeUndefined();
    expect(readRefusedWave(JSON.stringify({ ...DIFF, label: "a\n<!-- x -->" }))!.label).toBe("a <!-- x -->");
  });

  test("a model answer that is none is refused, and odd usage is dropped", () => {
    expect(readHandedSummary(JSON.stringify({ status: "summarized", summary: "  " }))).toBeUndefined();
    const ran = { started: "2026-01-01T00:00:00Z", ended: "2026-01-01T00:00:01Z", promptDigest: `sha256:${"a".repeat(64)}`, usage: { usd: -4, model: "m" } };
    expect(readHandedSummary(JSON.stringify({ status: "skipped", reason: "r", ran }))!.ran!.usage).toEqual({ model: "m" });
    expect(readHandedSummary(JSON.stringify({ status: "skipped", reason: "r", ran: { ...ran, promptDigest: "x" } }))!.ran).toBeUndefined();
  });
});

describe("the model's job and the note job", () => {
  const handed = () => {
    const dir = temp();
    writeFileSync(join(dir, REFUSED_WAVE_RECORD), JSON.stringify(DIFF));
    return dir;
  };

  test("the command gets the key alone, and the note carries the summary and the run's record", async () => {
    const dir = handed();
    const out = join(temp(), REFUSED_SUMMARY_DIR);
    const envs: Record<string, string>[] = [];
    const answer = await runHandedSummary(
      { dir, out, settings: { keyEnv: "MODEL_KEY" } },
      { env: { PATH: "/bin", MODEL_KEY: "sk", GITHUB_TOKEN: "t" }, run: async (_c, _i, env) => (envs.push(env), { stdout: ANSWER, exitCode: 0 }), log: () => {} },
    );
    expect(answer).toMatchObject({ status: "summarized", ran: { usage: { usd: 0.01 } } });
    expect(envs[0]!.MODEL_KEY).toBe("sk");
    expect(envs[0]!.GITHUB_TOKEN).toBeUndefined();

    const { forge, posted } = forgeOf();
    const records: OpRunRecordInput[] = [];
    const done = await postHandedSummary(forge, { pr: 12, env: "prod", member: "api", dir, out }, { vars: {}, record: async (r) => void records.push(r) });
    expect(done).toMatchObject({ posted: true, recorded: true });
    expect(posted[0]!.marker).toBe(respondMarker("wave-refused", "pr-12-api:prod:api"));
    expect(posted[0]!.body).toContain("The bucket is replaced now.");
    expect(posted[0]!.body).toContain("aws_s3_bucket.logs");
    expect(records[0]).toMatchObject({ op: "chant-refused-wave", env: "local", status: "ok" });
  });

  test("a model's job that handed nothing on leaves the diff, and no refusal posts nothing", async () => {
    const { forge, posted } = forgeOf();
    await postHandedSummary(forge, { pr: 12, env: "prod", dir: handed(), out: temp() });
    expect(posted[0]!.body).toContain("The summary was skipped: the model's job handed on no answer.");
    expect(await postHandedSummary(forge, { pr: 12, env: "prod", dir: temp(), out: temp() })).toMatchObject({ posted: false, recorded: false });
    expect(posted).toHaveLength(1);
  });

  test("a daily limit is counted from the ledger the job fetched, and a remote that cannot be read stops the job", async () => {
    const remote = temp();
    const git = (...a: string[]) => execFileSync("git", ["-C", remote, "-c", "user.name=t", "-c", "user.email=t@localhost", ...a], { encoding: "utf8" }).trim();
    git("init", "-q");
    const ledger = join(temp(), "ledger");
    const fetchIt = (url: string) => execFileSync("sh", ["-eu", "-c", refusedLedgerLines(url, "u:p").join("\n")], { env: { ...process.env, CHANT_REFUSED_LEDGER: ledger }, stdio: "pipe" });
    const settings = { maxRuns: 1 };
    const deps = { env: { PATH: "/bin", ANTHROPIC_API_KEY: "sk" }, run: async () => ({ stdout: ANSWER, exitCode: 0 }), log: () => {} };
    fetchIt(remote);
    // No ledger branch yet: nothing ran today.
    expect(await runHandedSummary({ dir: handed(), out: temp(), settings, ledger }, deps)).toMatchObject({ status: "summarized" });

    const now = new Date().toISOString();
    const line = JSON.stringify({ version: 1, op: "chant-refused-wave", env: "local", started: now, ended: now, status: "ok", phases: [] });
    const blob = execFileSync("git", ["-C", remote, "hash-object", "-w", "--stdin"], { input: `${line}\n`, encoding: "utf8" }).trim();
    const tree = (input: string) => execFileSync("git", ["-C", remote, "mktree"], { input, encoding: "utf8" }).trim();
    const inner = tree(`100644 blob ${blob}\truns__chant-refused-wave.jsonl\n`);
    const top = tree(`040000 tree ${inner}\tlocal\n`);
    git("update-ref", "refs/heads/chant/lifecycle", git("commit-tree", top, "-m", "ledger"));
    fetchIt(remote);
    expect(await runHandedSummary({ dir: handed(), out: temp(), settings, ledger }, deps)).toMatchObject({ status: "skipped", reason: expect.stringContaining("limit is 1") });
    // Without the ledger a limit cannot be counted, so no model runs.
    expect(await runHandedSummary({ dir: handed(), out: temp(), settings }, deps)).toMatchObject({ status: "skipped", reason: expect.stringContaining("could not be read") });
    expect(() => fetchIt(join(remote, "missing"))).toThrow(/limits cannot be counted/);
    expect(existsSync(ledger)).toBe(true);
  });
});
