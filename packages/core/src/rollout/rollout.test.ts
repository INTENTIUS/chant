/**
 * The rollout walk over an engine whose pin is one line of a file, on a bare
 * repository and a forge in memory whose merges are real.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { resolveProductWords } from "../ci-product-words";
import type { GateResolutionInput } from "../lifecycle/gate-ledger";
import type { GateLedgerPort } from "../op/gate";
import { appliedState, type CommitCheck, type RolloutForge, type SoakSkip, type WavePullRequest } from "./forge";
import { openRolloutCheckout, type RolloutCheckout } from "./project";
import { continueExit, continueRollouts, describeContinue, describeRollout, readRolloutMarker, rolloutExit, rolloutWaveBranch, runRollout, type PinEngine, type RolloutOptions, type RolloutProject } from "./walk";

const words = resolveProductWords({ product: "acme", stages: { apply: "up" } });
const tmp = () => mkdtempSync(join(tmpdir(), "chant-rollout-test-"));
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A checkout whose origin is a bare repository holding `files` on main. */
function seeded(files: Record<string, string>): { repo: string; bare: string } {
  const bare = tmp();
  git(bare, "init", "-q", "--bare", "-b", "main");
  const repo = tmp();
  git(repo, "clone", "-q", bare, ".");
  git(repo, "checkout", "-q", "-B", "main");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "seed");
  git(repo, "push", "-q", "origin", "main");
  return { repo, bare };
}

/** `net 1.2.0` in a root's `pins`; `net *` is a range, and `lock` is written by the relock. */
const PIN = /^net (\S+)$/gm;
const engine: PinEngine = {
  async find(dir, root) {
    const file = join(dir, root, "pins");
    return existsSync(file) ? [...readFileSync(file, "utf-8").matchAll(PIN)].map((m) => (/^\d/.test(m[1]!) ? { version: m[1]! } : { version: null, reason: `${m[1]} is a range` })) : [];
  },
  async edit(dir, root, move) {
    const text = readFileSync(join(dir, root, "pins"), "utf-8");
    return text.includes("frozen") ? { refused: "the file is frozen" } : { edits: new Map([[`${root}/pins`, text.replaceAll(`net ${move.from}`, `net ${move.to}`)]]) };
  },
  async relock(dir, root, move) {
    if (!existsSync(join(dir, root, "lock"))) return [];
    if (move.to === "9.9.9") throw new Error("no such version");
    writeFileSync(join(dir, root, "lock"), `net ${move.to}\n`);
    return [`${root}/lock`];
  },
  tip: (root, reason) => (/range/.test(reason) ? { rule: "one-version", message: `${root}: pin one version` } : undefined),
};

class MemoryForge implements RolloutForge {
  prs = new Map<string, WavePullRequest & { title: string }>();
  checks = new Map<string, CommitCheck[]>();
  skips: SoakSkip[] = [];
  constructor(readonly bare: string) {}
  defaultBranch = async () => "main";
  findPullRequest = async (branch: string) => this.prs.get(branch) ?? null;
  async createPullRequest(pr: { head: string; title: string; body: string }) {
    const url = `https://forge/pull/${this.prs.size + 1}`;
    this.prs.set(pr.head, { url, state: "open", body: pr.body, title: pr.title });
    return url;
  }
  commitChecks = async (sha: string) => this.checks.get(sha) ?? [];
  listPullRequests = async (prefix: string) => [...this.prs].filter(([b]) => b.startsWith(prefix)).reverse().map(([branch, p]) => ({ branch, url: p.url, title: p.title, state: p.state, body: p.body }));
  soakSkips = async () => this.skips;
  merge(branch: string, checks: CommitCheck[] = [], mergedAt = "2026-01-01T00:00:00Z") {
    const work = tmp();
    git(work, "clone", "-q", this.bare, ".");
    git(work, "merge", "-q", "--no-ff", "-m", "merge", `origin/${branch}`);
    git(work, "push", "-q", "origin", "HEAD:main");
    const sha = git(work, "rev-parse", "HEAD");
    this.prs.set(branch, { ...this.prs.get(branch)!, state: "merged", mergeCommit: sha, mergedAt });
    this.checks.set(sha, checks);
  }
  report(branch: string, ...checks: CommitCheck[]) {
    this.checks.set(this.prs.get(branch)!.mergeCommit!, checks);
  }
}

const open: RolloutCheckout[] = [];
afterEach(() => {
  for (const c of open.splice(0)) c.cleanup();
});

interface Repo {
  repo: string;
  forge: MemoryForge;
  project: Omit<RolloutProject, "dir" | "base" | "head" | "push">;
}
function estate(files: Record<string, string>, over: Partial<RolloutProject> = {}): Repo {
  const { repo, bare } = seeded(files);
  const forge = new MemoryForge(bare);
  return { repo, forge, project: { key: "p", forge, roots: Object.keys(files).filter((f) => f.endsWith("/pins")).map(dirname), canary: ["dev/*"], ...over } };
}
/** One run, from fresh checkouts as a job would have. */
async function run(repos: Repo | Repo[], options: Partial<RolloutOptions> = {}) {
  const projects = await Promise.all(
    [repos].flat().map(async ({ repo, forge, project }) => {
      const c = await openRolloutCheckout(repo, forge);
      open.push(c);
      return { ...project, dir: c.dir, base: c.base, head: c.head, push: c.push };
    }),
  );
  return runRollout({ kind: "package", name: "net", engine, projects, to: "1.3.0", mode: "apply", words, ...options });
}
const at = (n: number, to = "1.3.0") => rolloutWaveBranch("net", to, n, words);
const changed = (r: Repo, branch: string) => git(r.forge.bare, "diff", "--name-only", `main...${branch}`).split("\n");
const three = () =>
  estate(
    { "dev/app/pins": "net 1.2.0\n", "prod/net/pins": "net 1.2.0\n", "prod/net/lock": "net 1.2.0\n", "prod/app/pins": "net 1.2.0\n", "docs/readme": "x\n" },
    { dependsOn: new Map([["prod/app", new Set(["prod/net"])]]) },
  );
const UP: CommitCheck = { name: "acme/up", state: "success" };

describe("the walk", () => {
  test("opens one pull request per wave, and the next only once the last merged and applied", async () => {
    const e = three();
    const dry = await run(e, { mode: "dry-run" });
    expect([dry.status, dry.from, rolloutExit(dry)]).toEqual(["would-open", "1.2.0", 0]);
    expect(dry.waves.map((w) => [w.canary, w.parts[0]!.roots])).toEqual([[true, ["dev/app"]], [false, ["prod/net"]], [false, ["prod/app"]]]);
    expect(e.forge.prs.size).toBe(0);
    expect(describeRollout(dry)).toContain("dry run: nothing was opened");

    expect((await run(e)).status).toBe("opened");
    expect(changed(e, at(1))).toEqual(["dev/app/pins"]);
    const pr = e.forge.prs.get(at(1))!;
    expect(pr.title).toBe("acme rollout: net 1.2.0 -> 1.3.0, wave 1 of 3");
    expect(readRolloutMarker(pr.body, words)).toEqual({ kind: "package", name: "net", from: "1.2.0", to: "1.3.0", wave: 1, waves: 3, roots: ["dev/app"] });

    let r = await run(e);
    expect([r.status, rolloutExit(r)]).toEqual(["waiting", 3]);
    e.forge.merge(at(1), [{ name: "acme / up (push)", state: "pending" }]);
    r = await run(e);
    expect([r.status, r.waves[0]!.parts[0]!.pending, e.forge.prs.size]).toEqual(["waiting", ["dev/app"], 1]);

    e.forge.report(at(1), UP);
    expect((await run(e)).status).toBe("opened");
    // The lock file goes with the pin.
    expect(changed(e, at(2))).toEqual(["prod/net/lock", "prod/net/pins"]);
    e.forge.merge(at(2), [UP]);
    await run(e);
    e.forge.merge(at(3), [UP]);
    r = await run(e);
    expect([r.status, rolloutExit(r)]).toEqual(["complete", 0]);
    expect(git(e.forge.bare, "show", "main:prod/app/pins")).toBe("net 1.3.0");
  });

  test("stops at a failed apply and at a closed pull request, and opens nothing after either", async () => {
    const e = three();
    await run(e);
    e.forge.merge(at(1), [{ name: "up/dev/app", state: "failure" }]);
    const r = await run(e);
    expect([r.status, rolloutExit(r), r.stop]).toEqual(["stopped", 1, "wave 1: dev/app in p failed to up after https://forge/pull/1 merged"]);
    expect(e.forge.prs.size).toBe(1);

    const c = three();
    await run(c);
    c.forge.prs.get(at(1))!.state = "closed";
    expect((await run(c)).stop).toBe("wave 1: https://forge/pull/1 was closed without merging");
  });

  test("lists a range, another version and a project that cannot roll out, and moves the rest", async () => {
    const e = estate({ "a/pins": "net 1.2.0\n", "b/pins": "net *\n", "c/pins": "net 1.0.0\n", "d/pins": "net 1.2.0\nnet 1.1.0\n", "e/pins": "other\n" });
    const gen = estate({ "z/pins": "net 1.2.0\n" }, { key: "gen", refused: "a generator writes its roots" });
    const r = await run([e, gen], { from: "1.2.0" });
    expect(r.roots.map((s) => [s.project, s.root, s.state])).toEqual([["p", "a", "from"], ["p", "b", "refused"], ["p", "c", "elsewhere"], ["p", "d", "refused"], ["gen", ".", "refused"]]);
    expect(r.tips).toEqual([{ project: "p", root: "b", rule: "one-version", message: "b: pin one version" }]);
    expect(e.forge.prs.get(at(1))!.body).toContain("- `c`: it is pinned at 1.0.0");
    await expect(run(e)).rejects.toThrow("net is at 1.0.0, 1.1.0, 1.2.0 across the roots; name the version that moves");
  });

  test("a repository whose one root is . gets its tip, and a project refused whole gets none", async () => {
    const e = estate({ pins: "net *\n" });
    const gen = estate({ "z/pins": "net 1.2.0\n" }, { key: "gen", refused: "a range is written by its generator" });
    const r = await run([{ ...e, project: { ...e.project, roots: ["."] } }, gen], { from: "1.2.0" });
    expect(r.roots.map((s) => [s.project, s.root, s.state])).toEqual([["p", ".", "refused"], ["gen", ".", "refused"]]);
    expect(r.tips).toEqual([{ project: "p", root: ".", rule: "one-version", message: ".: pin one version" }]);
  });

  test("a root whose edit or lock file fails stops the wave with nothing pushed", async () => {
    const e = estate({ "a/pins": "net 1.2.0\nfrozen\n" });
    expect((await run(e)).stop).toBe("wave 1: a in p cannot move: the file is frozen");
    const l = estate({ "a/pins": "net 1.2.0\n", "a/lock": "net 1.2.0\n" });
    expect((await run(l, { to: "9.9.9" })).stop).toBe("wave 1: a in p cannot move: no such version");
    expect([e.forge.prs.size, l.forge.prs.size]).toEqual([0, 0]);
    expect(git(l.forge.bare, "branch", "--list")).toBe("* main");
  });

  test("a root on a yanked version moves from it, right after the canaries", async () => {
    const e = estate(
      { "dev/a/pins": "net 1.2.0\n", "prod/b/pins": "net 1.2.0\n", "prod/c/pins": "net 1.1.0\n" },
      { dependsOn: new Map([["prod/b", new Set(["dev/a"])]]) },
    );
    const yanked = new Map([["1.1.0", "leaks"]]);
    const r = await run(e, { yanked, mode: "dry-run" });
    expect([r.from, r.waves.map((w) => w.parts[0]!.roots)]).toEqual(["1.2.0", [["dev/a"], ["prod/c"], ["prod/b"]]]);
    await run(e, { yanked });
    e.forge.merge(at(1), [UP]);
    await run(e, { yanked });
    expect(git(e.forge.bare, "show", `${at(2)}:prod/c/pins`)).toBe("net 1.3.0");
    expect(e.forge.prs.get(at(2))!.body).toContain("- `prod/c` (from 1.1.0, which is yanked)");
  });

  test("puts every project's canaries in wave 1, then one project after another", async () => {
    const a = estate({ "dev/x/pins": "net 1.2.0\n", "prod/x/pins": "net 1.2.0\n" }, { key: "a" });
    const b = estate({ "dev/y/pins": "net 1.2.0\n", "prod/y/pins": "net 1.2.0\n" }, { key: "b" });
    const r = await run([a, b]);
    expect(r.waves.map((w) => w.parts.map((p) => `${p.project}:${p.roots}`))).toEqual([["a:dev/x", "b:dev/y"], ["a:prod/x"], ["b:prod/y"]]);
    expect([a.forge.prs.size, b.forge.prs.size]).toEqual([1, 1]);
  });
});

describe("the soak", () => {
  const soak = { duration: "24h", checks: [{ kind: "drift" as const, onFail: "hold" as const }], overrides: [{ members: ["quick*"], duration: "0", checks: [] }] };
  async function applied() {
    const e = three();
    await run(e, { soak });
    e.forge.merge(at(1), [UP], "2026-01-01T00:00:00Z");
    return e;
  }
  const now = (iso: string) => () => Date.parse(iso);

  test("holds the next wave for its duration and its checks", async () => {
    const e = await applied();
    expect(e.forge.prs.get(at(1))!.body).toContain("Wave 2 opens once this wave has soaked for 24h after it merges, and no open drift issue names its roots. A person with write access can skip the soak by commenting `/acme skip-soak` on this pull request.");
    const early = await run(e, { soak, now: now("2026-01-01T12:00:00Z") });
    expect([early.status, rolloutExit(early), early.waves[0]!.soak!.due]).toEqual(["soaking", 3, "2026-01-02T00:00:00.000Z"]);
    const drifted = Object.assign(e.forge, { openDriftIssue: async () => ({ url: "u", body: "`dev/app` drifted" }) });
    expect((await run(e, { soak, now: now("2026-01-02T12:00:00Z") })).waves[0]!.soak!.waitingFor[0]).toMatch(/^p: /);
    drifted.openDriftIssue = async () => ({ url: "u", body: "`prod/app` drifted" });
    expect((await run(e, { soak, now: now("2026-01-02T12:00:00Z") })).status).toBe("opened");
  });

  test("an override names the package by any of its spellings", async () => {
    const e = await applied();
    expect((await run(e, { soak, aliases: ["quick-net"], now: now("2026-01-01T00:01:00Z"), mode: "dry-run" })).status).toBe("would-open");
  });

  test("a person's skip is recorded once, and never by a dry run", async () => {
    const e = await applied();
    e.forge.skips = [{ by: "ana", url: "https://forge/pull/1" }];
    const written: GateResolutionInput[] = [];
    const gates = {
      read: async () => ({ resolutions: written.map((w) => ({ version: 1, kind: "resolution", ...w })), pending: [] }),
      appendPending: async () => {
        throw new Error("nothing is pending");
      },
      appendResolution: async (input: GateResolutionInput) => {
        written.push(input);
        return { record: {}, pushed: true };
      },
      readApplied: async () => written.map((w) => ({ gate: w.gate, planDigest: w.planDigest, environment: w.environment })),
    } as unknown as GateLedgerPort;
    const opts = { soak, gates, now: now("2026-01-01T00:01:00Z") };
    const dry = await run(e, { ...opts, mode: "dry-run" });
    expect([dry.status, dry.waves[0]!.soak!.state, written.length]).toEqual(["would-open", "skipped", 0]);
    const r = await run(e, opts);
    expect([r.status, r.waves[0]!.soak!.skippedBy]).toEqual(["opened", { by: "ana", url: "https://forge/pull/1" }]);
    expect(written).toMatchObject([{ op: "acme-rollout", gate: "package-net-wave-1-soak", resolvedBy: "ana", note: "/acme skip-soak" }]);
  });
});

describe("continuing", () => {
  test("runs the rollouts whose newest wave merged, with what they carried", async () => {
    const e = three();
    const go = (list = [e.forge]) => continueRollouts(list, (m) => run(e, { name: m.name, to: m.to, from: m.from!, only: m.scope!, carry: m.carry! }), words);
    expect(describeContinue(await go())).toBe("no rollout in flight");
    await run(e, { only: ["dev/app", "prod/net"], carry: { via: "--> x" } });
    expect((await go()).map((r) => [r.action, r.waves])).toEqual([["waiting", 2]]);
    e.forge.merge(at(1), [UP]);
    const ran = await go();
    expect([ran[0]!.action, ran[0]!.result?.status, continueExit(ran)]).toEqual(["ran", "opened", 0]);
    expect(readRolloutMarker(e.forge.prs.get(at(2))!.body, words)).toMatchObject({ scope: ["dev/app", "prod/net"], carry: { via: "--> x" } });
    e.forge.merge(at(2), [UP]);
    expect((await go())[0]!.action).toBe("done");
  });

  test("a closed wave stays stopped, a run that throws is failed, and a body with no marker is left alone", async () => {
    const e = three();
    await run(e);
    const fail = () => Promise.reject(new Error("no parser"));
    e.forge.merge(at(1), [UP]);
    const failed = await continueRollouts([e.forge], fail, words);
    expect([failed[0]!.action, failed[0]!.reason, continueExit(failed)]).toEqual(["failed", "no parser", 1]);
    e.forge.prs.get(at(1))!.state = "closed";
    expect((await continueRollouts([e.forge], fail, words))[0]!.action).toBe("stopped");
    e.forge.prs.get(at(1))!.body = "text";
    expect(await continueRollouts([e.forge], fail, words)).toEqual([]);
  });
});

test("appliedState reads the root's own check, then the product's status, then every apply job", () => {
  const state = (...c: [string, CommitCheck["state"]][]) => appliedState(c.map(([name, s]) => ({ name, state: s })), "a", words);
  expect(state(["up/a", "failure"], ["acme/up", "success"])).toBe("failure");
  expect(state(["acme/up", "success"], ["acme / up-wave-2 (push)", "pending"])).toBe("success");
  expect(state(["acme / up-wave-1 (push)", "success"], ["acme / up-wave-2 (push)", "pending"])).toBe("pending");
  expect(state(["up-wave-1", "success"], ["up-wave-2", "success"], ["setup", "failure"])).toBe("success");
  expect(state()).toBe("pending");
});
