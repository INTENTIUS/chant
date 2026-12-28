/**
 * The two halves of a generated plans pipeline: a job with no write token
 * plans the waves and writes files, and a job at the base commit records
 * them. The files come from the pull request's code, so the second half
 * takes them as data and refuses what does not fit the event it runs for.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composeChangeSet, type ChangeSetDocument, type ChangeSetMember } from "../change-set";
import type { HeadPlans } from "../lifecycle/wave-plans";
import { HEAD_PLANS_FILE, opWavesHeadPlansCommands, type OpWavesSpec } from "./op-waves";
import { keepOpWaveHeadPlans, writeOpWaveHeadPlansFiles, type OpWaveExec } from "./op-waves-run";

const HEAD = "c".repeat(40);
const digest = (n: string) => `sha256:${n.repeat(64)}`;
const doc = (planDigest: string): ChangeSetDocument =>
  composeChangeSet([{ member: { member: "shop-dev", lexicon: "pulumi", planner: "pulumi", status: "planned", planDigest, holes: [] } as ChangeSetMember, entries: [] }]);
const spec: OpWavesSpec = {
  name: "up",
  op: "up",
  planWave: ["tool", "plan-wave", "{runs}", "{plans}"],
  applyWave: ["tool", "apply-wave", "{runs}", "{plans}"],
  waves: [{ name: "dev", runs: [{ target: "shop-dev" }], approval: "pull-request" }],
  approvals: { pullRequest: { gate: "up" } },
};

async function planned(): Promise<{ dir: string; plans: HeadPlans; waveDoc: ChangeSetDocument }> {
  const cwd = mkdtempSync(join(tmpdir(), "chant-head-plans-"));
  const waveDoc = doc(digest("a"));
  const exec: OpWaveExec = (argv, at) => {
    writeFileSync(join(at, argv[3]!), JSON.stringify({ runs: [{ target: "shop-dev", planDigest: digest("a") }], changeSet: waveDoc }));
    return 0;
  };
  const dir = join(cwd, "head-plans");
  return { dir, waveDoc, plans: await writeOpWaveHeadPlansFiles({ spec, cwd, exec, head: HEAD, now: "2026-12-26T00:00:00Z" }, dir) };
}

async function keep(dir: string, over: { name?: string; head?: string } = {}) {
  const written: HeadPlans[] = [];
  const stored: ChangeSetDocument[] = [];
  const { warnings } = await keepOpWaveHeadPlans({ name: "up", dir, head: HEAD, write: async (p) => void written.push(p), storeChangeSet: async (d) => void stored.push(d), ...over });
  return { written, stored, warnings };
}

describe("a head's plans, from the job that plans to the job that records", () => {
  test("the files carry the record and its change sets, and the recording job writes both", async () => {
    const { dir, plans, waveDoc } = await planned();
    expect(plans.waves[0]).toMatchObject({ wave: 1, changeSet: waveDoc.digest });
    const { written, stored, warnings } = await keep(dir);
    expect(written).toEqual([plans]);
    expect(stored).toEqual([waveDoc]);
    expect(warnings).toEqual([]);
  });

  test("plans of another head or another spec are refused", async () => {
    const { dir } = await planned();
    await expect(keep(dir, { head: "d".repeat(40) })).rejects.toThrow(/the pull request's head is d{40}/);
    await expect(keep(dir, { name: "other" })).rejects.toThrow(/the plans are for "up", and this job records "other"/);
  });

  test("a job whose event names no head records nothing", async () => {
    const { dir } = await planned();
    const event = process.env.GITHUB_EVENT_PATH;
    const gitlab = process.env.GITLAB_CI;
    vi.stubEnv("GITHUB_EVENT_PATH", "");
    vi.stubEnv("GITLAB_CI", "");
    try {
      await expect(keepOpWaveHeadPlans({ name: "up", dir, write: async () => {} })).rejects.toThrow(/names no pull request head/);
    } finally {
      vi.unstubAllEnvs();
    }
    expect([process.env.GITHUB_EVENT_PATH, process.env.GITLAB_CI]).toEqual([event, gitlab]);
  });

  test("a change set whose content does not hash to its digest, or that no wave names, is not stored", async () => {
    const { dir, waveDoc } = await planned();
    const forged = { ...doc(digest("b")), digest: waveDoc.digest };
    writeFileSync(join(dir, "change-sets.json"), JSON.stringify([forged, doc(digest("e")), null, 7]));
    const { stored, warnings, written } = await keep(dir);
    expect(stored).toEqual([]);
    expect(written).toHaveLength(1);
    expect(warnings[0]).toMatch(/did not hand on/);
  });

  test("no file, or one that is no record, is an error that names it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chant-head-plans-"));
    await expect(keep(dir)).rejects.toThrow(/handed on no plans/);
    writeFileSync(join(dir, HEAD_PLANS_FILE), '{"version":2}');
    await expect(keep(dir)).rejects.toThrow(/is not a plans record/);
  });

  test("the recording command needs no spec file, which the base commit may not have", () => {
    const { plan, record } = opWavesHeadPlansCommands(spec, "waves.json", "npx --no-install plywood");
    expect(plan.join(" ")).toBe("npx --no-install plywood run wave --spec waves.json --record-plans --output .chant/op-waves/up/head-plans");
    expect(record.join(" ")).toBe("npx --no-install plywood run wave --op up --record-plans --from .chant/op-waves/up/head-plans");
  });
});

describe("the recording command against a repository", () => {
  let work: string;
  let out: string;
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf-8" }).trim();
  const was = process.cwd();
  beforeAll(async () => {
    const top = mkdtempSync(join(tmpdir(), "chant-head-plans-repo-"));
    out = (await planned()).dir;
    git(top, "init", "-q", "--bare", "remote.git");
    git(top, "clone", "-q", "remote.git", "work");
    work = join(top, "work");
    git(work, "config", "user.email", "ci@example.com");
    git(work, "config", "user.name", "ci");
    mkdirSync(join(work, "src"));
    writeFileSync(join(work, "src/a.txt"), "a\n");
    git(work, "add", "src/a.txt");
    git(work, "commit", "-q", "-m", "base");
    git(work, "push", "-q", "origin", "HEAD:main");
  });
  afterAll(() => process.chdir(was));

  test("`run wave --op up --record-plans --from <dir>` pushes the record and its change set to chant/lifecycle", async () => {
    const event = join(work, "..", "event.json");
    writeFileSync(event, JSON.stringify({ pull_request: { head: { sha: HEAD } } }));
    const { runRuntime } = await import("../wave-runtime");
    vi.stubEnv("GITHUB_EVENT_PATH", event);
    vi.stubEnv("GITLAB_CI", "");
    process.chdir(work);
    try {
      expect(await runRuntime(["run", "wave", "--op", "up", "--record-plans", "--from", out])).toBe(0);
      expect(await runRuntime(["run", "wave", "--record-plans", "--from", out])).toBe(1);
    } finally {
      process.chdir(was);
      vi.unstubAllEnvs();
    }
    const remote = join(work, "..", "remote.git");
    const files = git(remote, "ls-tree", "-r", "--name-only", "chant/lifecycle").split("\n");
    expect(files).toContain(`_wave-plans/up/${HEAD}.json`);
    expect(files.filter((f) => f.startsWith("_change-sets/"))).toHaveLength(1);
    expect(JSON.parse(git(remote, "show", `chant/lifecycle:_wave-plans/up/${HEAD}.json`))).toEqual(JSON.parse(readFileSync(join(out, HEAD_PLANS_FILE), "utf-8")));
  });

  test("the approval status job, at a base commit that has no spec yet, reads the head's spec with git", async () => {
    const base = git(work, "rev-parse", "HEAD");
    git(work, "checkout", "-q", "-b", "change");
    writeFileSync(join(work, "waves.json"), JSON.stringify(spec));
    git(work, "add", "waves.json");
    git(work, "commit", "-q", "-m", "waves");
    const head = git(work, "rev-parse", "HEAD");
    git(work, "checkout", "-q", "--detach", base);
    const posted: Array<{ url: string; body: { state?: string; context?: string } }> = [];
    vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
      posted.push({ url: String(url), body: JSON.parse(init?.body ?? "{}") as { state?: string } });
      return new Response("{}", { status: 201 });
    });
    for (const [k, v] of Object.entries({ GITLAB_CI: "", GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "acme/shop", GITHUB_TOKEN: "test-value", GITHUB_API_URL: "https://api.github.com", GITHUB_SERVER_URL: "https://github.com" })) vi.stubEnv(k, v);
    const { runRuntime } = await import("../wave-runtime");
    process.chdir(work);
    try {
      expect(await runRuntime(["run", "wave", "--spec", "waves.json", "--approval-status", "--pr", "7", "--head", head, "--base", base, "--forge", "github"])).toBe(0);
    } finally {
      process.chdir(was);
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
    // The base has no such wave, so no wave takes its approval from this pull request.
    expect(posted.filter((p) => p.url.endsWith(`/statuses/${head}`)).map((p) => p.body.state)).toEqual(["success"]);
  });
});
