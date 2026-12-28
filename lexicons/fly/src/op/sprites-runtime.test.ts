/**
 * `chant run <op> --on sprites` over ./sprite-process-fake.ts: the Sprite is a
 * home directory and its commands are real processes. `chant` there is a
 * stand-in committed to the repository's `node_modules/.bin`.
 */

import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChantConfig } from "@intentius/chant/config";
import type { OpConfig, StepRecord } from "@intentius/chant/op";
import { memoryRunLedger } from "@intentius/chant/op/host/fake";
import { flyConfigSchema, resolveSpritesProfile, type SpritesProfile } from "../config";
import { flyPlugin } from "../plugin";
import { runSpriteCommand } from "./activities/sprites";
import { runKey } from "./run-sprite";
import { createSpriteProcessFake, type SpriteProcessFake } from "./sprite-process-fake";
import { createSpritesOpRuntime, spriteCloneDir, spritesRunTarget } from "./sprites-runtime";

const op = (name: string) => ({ name, overview: name, phases: [], labels: {} }) as unknown as OpConfig;
const DEPLOY = op("deploy");
const SECRET = "sekret-session-value";

/** `slow` runs until it is stopped or the test writes `~/go`. */
const FAKE_CHANT = `#!/usr/bin/env bash
echo '{"phase":"Apply","fn":"shellCmd","status":"ok","durationMs":5}'
echo "saw \${#AWS_SESSION_TOKEN} left \$(cat ~/left 2>/dev/null)" >&2
echo "\$2" >> ~/left
finish() { echo '{"version":1,"id":"'"\$CHANT_HOSTED_RUN_ID"'","op":"deploy","env":"local","started":"2026-12-01T10:00:00.000Z","ended":"2026-12-01T10:01:00.000Z","status":"'"\$1"'","labels":{},"outcomes":{},"phases":[]}'; }
case "\${MODE:-ok}" in
  ok) finish ok;;
  slow) trap 'finish fail; exit 1' TERM; sleep 300 & echo "\$!" > ~/child; echo ready >&2
    while [ ! -e ~/go ]; do sleep 0.05; done; finish ok;;
esac
`;

let root: string;
let fake: SpriteProcessFake;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "sprites-run-"));
  git(root, "init", "--quiet", "--bare", "infra.git");
  git(root, "clone", "--quiet", join(root, "infra.git"), "laptop");
  const laptop = join(root, "laptop");
  mkdirSync(join(laptop, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(laptop, "node_modules", ".bin", "chant"), FAKE_CHANT);
  chmodSync(join(laptop, "node_modules", ".bin", "chant"), 0o755);
  git(laptop, "add", "-f", "node_modules/.bin/chant");
  git(laptop, "commit", "--quiet", "-m", "project");
  git(laptop, "push", "--quiet", "origin", "HEAD:refs/heads/main");
  fake = await createSpriteProcessFake(join(root, "fake"));
});

afterEach(async () => {
  await fake.close();
  rmSync(root, { recursive: true, force: true });
});

/** A client: another one shares nothing with it but the Sprite and the ledger. */
function client(over: Partial<SpritesProfile> = {}, env: NodeJS.ProcessEnv = {}, ledger = memoryRunLedger()) {
  const stderr: string[] = [];
  const profile: SpritesProfile = { sprite: "ops", apiUrl: fake.url, repo: join(root, "infra.git"), ...over };
  const runtime = createSpritesOpRuntime({
    cwd: join(root, "laptop"),
    config: { fly: { sprites: { profiles: { p: profile }, defaultProfile: "p" } } } as ChantConfig,
    env: { PATH: process.env.PATH, SPRITES_API_TOKEN: "api-token", ...env },
    ledger,
    stderr: (c) => void stderr.push(c),
    outputDrainMs: 2_000,
    tuning: { pollMs: 50, patienceMs: 1_000, commandMs: 20_000, readWaits: 1 },
  });
  return { runtime, stderr, ledger };
}

const slow = { env: { MODE: "slow" } };
const home = (...path: string[]) => join(fake.home("ops"), ...path);
const go = () => writeFileSync(home("go"), "");
async function until(done: () => boolean | Promise<boolean>): Promise<void> {
  const end = Date.now() + 4_000;
  while (!(await done())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const ready = () => until(() => existsSync(home("child")) && readFileSync(home("child"), "utf8").trim() !== "");

/** Every file below `dir` that holds `text`. */
function holding(dir: string, text: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name))
    .filter((f) => readFileSync(f).includes(text));
}

describe("a run", () => {
  it("makes the Sprite, streams the steps, and keeps the Sprite and its disk", async () => {
    const { runtime, stderr, ledger } = client({ image: "ghcr.io/acme/ops:1", size: { cpus: 2, memoryGb: 4 } });
    const steps: StepRecord[] = [];
    const handle = await runtime.start(DEPLOY, { progress: (s) => void steps.push(s) });
    expect(await handle.result(), stderr.join("")).toMatchObject({ runId: handle.runId, state: "completed" });
    expect(steps).toMatchObject([{ phase: "Apply", fn: "shellCmd" }]);
    expect(ledger.records.map((r) => r.id)).toEqual([handle.runId]);
    expect(fake.sprites.get("ops")?.config).toEqual({ auto_idle: "warm", image_url: "ghcr.io/acme/ops:1", max_cpus: 2, max_ram_gb: 4 });
    expect(readdirSync(home(".chant-op", "runs"))).toEqual([]);
  }, 15_000);

  it("finds the disk as the last one left it", async () => {
    await (await client().runtime.start(DEPLOY, {})).result();
    const second = client();
    await (await second.runtime.start(DEPLOY, {})).result();
    expect(second.stderr.join("")).toContain("left deploy");
    expect(fake.requests.filter((r) => r.method === "POST" && r.url === "/v1/sprites")).toHaveLength(1);
  }, 15_000);

  it("speaks the Sprites 2 API in every request, and holds a lease", async () => {
    await (await client().runtime.start(DEPLOY, {})).result();
    expect(new Set(fake.requests.map((r) => r.version))).toEqual(new Set(["2026-12-01"]));
    expect(new Set(fake.requests.map((r) => r.authorization))).toEqual(new Set(["Bearer api-token"]));
    expect(fake.leases()).toEqual(["keep-awake --for 15m", "keep-awake --for 30s"]);
  });

  it("starts nothing on a Sprite that cannot be kept awake", async () => {
    await fake.refuseLeases();
    await expect(client().runtime.start(DEPLOY, {})).rejects.toThrow(/needs a Sprites 2 Sprite.*until an admin turns on Sprites 2.*delete this Sprite.*unknown command keep-awake/s);
    expect(existsSync(home("left"))).toBe(false);
  });
});

describe("a client that went away", () => {
  it("leaves the run going, and another one reads its state and its end", async () => {
    const handle = await client(slow).runtime.start(DEPLOY, {});
    await ready();
    // The exec that started it has ended: nothing but the Sprite holds the run.
    const other = client(slow);
    expect(await other.runtime.status("deploy")).toMatchObject({ runId: handle.runId, state: "running" });
    go();
    const run = home(".chant-op", "runs", runKey(handle.runId));
    await until(() => !existsSync(run) || existsSync(join(run, "exit")));
    await handle.result();
  });

  it("finds a run whose Sprite restarted lost, and starts the next one", async () => {
    const first = client(slow);
    const handle = await first.runtime.start(DEPLOY, {});
    await ready();
    fake.restart("ops");
    expect(await handle.result()).toMatchObject({ state: "failed", failure: { code: "machine-lost" } });
    expect(await (await client().runtime.start(DEPLOY, {})).result()).toMatchObject({ state: "completed" });
  }, 15_000);
});

describe("one run at a time", () => {
  it("refuses the same op and another op, and names the run in the way", async () => {
    const handle = await client(slow).runtime.start(DEPLOY, {});
    await ready();
    await expect(client().runtime.start(DEPLOY, {})).rejects.toThrow("is running op");
    await expect(client().runtime.start(op("migrate"), {})).rejects.toThrow(new RegExp(`Sprite ops is running op "deploy".*run ${handle.runId}`));
    go();
    expect(await handle.result()).toMatchObject({ state: "completed" });
  }, 15_000);

  it("cancels from another client, and ends what the op left running", async () => {
    const handle = await client(slow).runtime.start(DEPLOY, {});
    await ready();
    const child = Number(readFileSync(home("child"), "utf8"));
    expect(alive(child)).toBe(true);
    await client().runtime.cancel("deploy", { force: true });
    // As on every machine runtime: chant recorded the stopped run, and the record's status stands.
    expect(await handle.result()).toMatchObject({ state: "failed", runId: handle.runId });
    await until(() => !alive(child));
  }, 15_000);
});

describe("a command's stdin", () => {
  it("arrives whole when it is longer than a frame", async () => {
    await (await client().runtime.start(DEPLOY, {})).result();
    const stdin = "é0123456789".repeat(5_000);
    const result = await runSpriteCommand({ id: "ops", endpoint: fake.url, token: "t", argv: ["cat"], stdin });
    expect(result.stdout === stdin).toBe(true);
  });
});

describe("state between runs", () => {
  const clean = { state: { checkpoint: "clean" }, setup: "echo tool > ~/tool" } satisfies Partial<SpritesProfile>;

  it("goes back to the checkpoint made after the setup", async () => {
    await (await client(clean).runtime.start(DEPLOY, {})).result();
    expect(fake.sprites.get("ops")?.checkpoints.map((c) => c.comment)).toEqual(["clean"]);
    expect(readFileSync(home("left"), "utf8")).toBe("deploy\n");
    const second = client(clean);
    expect(await (await second.runtime.start(DEPLOY, {})).result()).toMatchObject({ state: "completed" });
    expect(second.stderr.join("")).not.toContain("left deploy");
    expect(second.stderr.join("")).not.toContain("running the profile setup");
    expect(readFileSync(home("tool"), "utf8")).toBe("tool\n");
  }, 15_000);

  it("restores nothing under a run that is going", async () => {
    await (await client(clean).runtime.start(DEPLOY, {})).result();
    const handle = await client({ ...clean, ...slow }).runtime.start(DEPLOY, {});
    await ready();
    const restores = () => fake.requests.filter((r) => r.url.endsWith("/restore")).length;
    const before = restores();
    await expect(client(clean).runtime.start(op("migrate"), {})).rejects.toThrow('is running op "deploy"');
    expect(restores()).toBe(before);
    go();
    expect(await handle.result()).toMatchObject({ state: "completed" });
  }, 15_000);

  it("refuses a used Sprite without the checkpoint", async () => {
    await (await client().runtime.start(DEPLOY, {})).result();
    await expect(client(clean).runtime.start(DEPLOY, {})).rejects.toThrow('has no checkpoint with the comment "clean"');
  }, 15_000);
});

describe("the setup", () => {
  it("runs once for each text, without the credentials", async () => {
    const env = { TOKEN: SECRET };
    const over = { setup: 'echo "setup:${AWS_SESSION_TOKEN:-none}" >> ~/setups', credentials: { env: { AWS_SESSION_TOKEN: { env: "TOKEN" } } } } satisfies Partial<SpritesProfile>;
    await (await client(over, env).runtime.start(DEPLOY, {})).result();
    await (await client(over, env).runtime.start(DEPLOY, {})).result();
    expect(readFileSync(home("setups"), "utf8")).toBe("setup:none\n");
  }, 15_000);

  it("that fails is a failed preparation", async () => {
    const status = await (await client({ setup: "exit 3" }).runtime.start(DEPLOY, {})).result();
    expect(status).toMatchObject({ state: "failed", failure: { code: "setup-failed" } });
  });
});

describe("the network policy", () => {
  it("is set before the run when it differs, and not again", async () => {
    const networkPolicy: SpritesProfile["networkPolicy"] = [{ include: "source-hosting" }, { domain: "api.example.com", action: "allow", methods: ["GET"] }];
    await (await client({ networkPolicy }).runtime.start(DEPLOY, {})).result();
    expect(fake.sprites.get("ops")?.rules).toEqual(networkPolicy);
    await (await client({ networkPolicy }).runtime.start(DEPLOY, {})).result();
    expect(fake.requests.filter((r) => r.method === "POST" && r.url.endsWith("/policy/network"))).toHaveLength(1);
  }, 15_000);
});

describe("credentials", () => {
  const print = (...lines: string[]) => ({ credentials: { command: [process.execPath, "-e", `console.log(${JSON.stringify(lines.join("\n"))})`] } });

  it("are in the environment of no process, the supervisor's included, while the setup and the install run", async () => {
    // An install script that looks at every process above it, and at the descriptors it was given.
    const look = `for p in $$ $PPID $(cat ~/.chant-op/runs/*/pid); do ps eww -p "$p" 2>/dev/null; tr '\\0' '\\n' < /proc/$p/environ 2>/dev/null; done; cat <&9 2>/dev/null; true`;
    const laptop = join(root, "laptop");
    writeFileSync(join(laptop, "look.sh"), look);
    writeFileSync(join(laptop, "package-lock.json"), JSON.stringify({ name: "p", lockfileVersion: 3, requires: true, packages: { "": { name: "p", hasInstallScript: true } } }));
    // `npm ci` empties node_modules, so the project's chant comes back with the install.
    writeFileSync(join(laptop, "chant.sh"), FAKE_CHANT);
    writeFileSync(join(laptop, "package.json"), JSON.stringify({ name: "p", private: true, scripts: { postinstall: "bash look.sh > ~/install-saw; mkdir -p node_modules/.bin; cp chant.sh node_modules/.bin/chant; chmod 755 node_modules/.bin/chant" } }));
    git(laptop, "add", "look.sh", "chant.sh", "package.json", "package-lock.json");
    git(laptop, "commit", "--quiet", "-m", "install script");
    git(laptop, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const { runtime, stderr } = client({ ...print(`AWS_SESSION_TOKEN=${SECRET}`), setup: `set +e; { ${look}; } > ~/setup-saw` }, { CHANT_GIT_TOKEN: `${SECRET}-git` });
    expect(await (await runtime.start(DEPLOY, {})).result(), stderr.join("")).toMatchObject({ state: "completed" });
    // The run itself has them.
    expect(stderr.join("")).toContain(`saw ${SECRET.length}`);
    for (const file of ["install-saw", "setup-saw"]) {
      expect(readFileSync(home(file), "utf8"), file).not.toBe("");
      expect(readFileSync(home(file), "utf8"), file).not.toContain(SECRET);
    }
  }, 30_000);

  it("of the profile's that could write to the repository stay off a run of an unmerged commit", async () => {
    const seen: string[] = [];
    const host = spritesRunTarget({ sprite: "ops", apiUrl: fake.url, ...print("GITHUB_TOKEN=forge", "CHANT_GIT_TOKEN=write", "AWS_SESSION_TOKEN=cloud") }, { PATH: process.env.PATH, SPRITES_API_TOKEN: "t" }, { pollMs: 50, readWaits: 1 }).host;
    const script = 'if [ -n "${CHANT_HELD_FD:-}" ]; then eval "$(cat <&9)"; fi; echo "forge=${GITHUB_TOKEN:-none} write=${CHANT_GIT_TOKEN:-none} cloud=${AWS_SESSION_TOKEN:-none}"';
    const run = { repo: "https://github.com/acme/infra.git", op: "deploy", startedAt: "2026-12-01T10:00:00.000Z" };
    for (const change of [undefined, true] as const) {
      const machine = await host.start({ run: { ...run, runId: `r-${String(change)}` }, name: "n", command: ["bash", "-c", script], env: {}, secretEnv: {}, ...(change ? { change } : {}) });
      let out = "";
      await host.output!(machine, { write: (c) => { out += c; }, signal: new AbortController().signal });
      await host.wait(machine);
      seen.push(out.trim());
    }
    expect(seen).toEqual(["forge=forge write=write cloud=cloud", "forge=none write=none cloud=cloud"]);
  }, 15_000);

  it("reach the run and are in no file, URL or output", async () => {
    const over = { ...slow, ...print("AWS_ACCESS_KEY_ID=ASIAEXAMPLE", `AWS_SECRET_ACCESS_KEY=${SECRET}-key`, `AWS_SESSION_TOKEN=${SECRET}`) };
    const { runtime, stderr } = client(over, { CHANT_GIT_TOKEN: `${SECRET}-git` });
    const handle = await runtime.start(DEPLOY, {});
    await ready();
    expect(holding(join(root, "fake"), SECRET)).toEqual([]);
    go();
    await handle.result();
    expect(stderr.join("")).toContain(`saw ${SECRET.length}`);
    expect(holding(join(root, "fake"), SECRET)).toEqual([]);
    expect(fake.requests.filter((r) => decodeURIComponent(r.url).includes(SECRET))).toEqual([]);
    expect(stderr.join("")).not.toContain(SECRET);
  }, 15_000);

  it("that do not expire, have expired or are missing start nothing", async () => {
    const start = (over: Partial<SpritesProfile>) => client(over).runtime.start(DEPLOY, {});
    await expect(start(print("AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE"))).rejects.toThrow("AWS_ACCESS_KEY_ID holds an AWS access key, which does not expire");
    const bare = await start(print(`AWS_SECRET_ACCESS_KEY=${SECRET}`)).catch((e: Error) => e.message);
    expect(bare).toContain("without a session token");
    expect(bare).not.toContain(SECRET);
    await expect(start(print("AWS_SESSION_TOKEN=x", "AWS_CREDENTIAL_EXPIRATION=2020-01-01T00:00:00Z"))).rejects.toThrow("expired at 2020-01-01");
    await expect(start(print("nothing here"))).rejects.toThrow("printed no NAME=value line");
    await expect(start({ credentials: { env: { X: { env: "NOPE" } } } })).rejects.toThrow("reads NOPE, which is not set");
    await expect(start({ env: { ARM_CLIENT_SECRET: "x" } })).rejects.toThrow("an Azure client secret");
    expect(fake.sprites.size).toBe(0);
  });
});

describe("the profile", () => {
  const profile: SpritesProfile = { sprite: "ops" };
  const valid = (over: object) => flyConfigSchema.safeParse({ sprites: { profiles: { a: { ...profile, ...over } } } }).success;

  it("is on the plugin, validated, and never falls back to another", () => {
    expect(flyPlugin.opRuntimes?.map((r) => r.name)).toEqual(["sprites"]);
    expect(valid({ state: "disk" }) && valid({ state: { checkpoint: "clean" } }) && valid({ networkPolicy: [{ address: "10.0.0.0/8", protocol: "tcp", port: 5432 }] })).toBe(true);
    for (const bad of [{ sprite: "a--b" }, { sprite: "-a" }, { apiToken: "literal" }, { state: "fork" }, { networkPolicy: [{ include: "everything" }] }, { credentials: { env: { X: "literal" } } }]) {
      expect(valid(bad), JSON.stringify(bad)).toBe(false);
    }
    const fly = { sprites: { profiles: { a: profile }, defaultProfile: "a" } };
    expect(resolveSpritesProfile({ fly })).toBe(profile);
    expect(() => resolveSpritesProfile({ fly }, "b")).toThrow('no profile "b"');
    expect(() => resolveSpritesProfile({})).toThrow("Declare fly.sprites.profiles");
  });

  it("needs a token for the real API and none for an emulator", () => {
    expect(() => spritesRunTarget(profile, {})).toThrow("SPRITES_API_TOKEN is not set");
    expect(() => spritesRunTarget(profile, { SPRITES_BASE_URL: "http://127.0.0.1:4290" })).not.toThrow();
    expect(() => spritesRunTarget({ ...profile, apiToken: { env: "OPS" } }, { SPRITES_API_TOKEN: "t" })).toThrow("OPS is not set");
  });

  it("gives each repository its own clone", () => {
    const [a, b] = ["https://github.com/acme/infra.git", "https://github.com/other/infra.git"].map(spriteCloneDir);
    expect(a).toMatch(/^chant-op\/infra-[0-9a-f]{8}$/);
    expect(a).not.toBe(b);
  });
});
