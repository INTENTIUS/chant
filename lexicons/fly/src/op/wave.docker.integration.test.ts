/**
 * examples/apply-on-a-machine run the way its tutorial runs it: a gated wave on
 * emulated machines, a fabricated approval refused on the machine (exit 3), an
 * approved apply in two shares, and a plan that moved after the approval (exit 4).
 *
 * Skipped unless a mudflaps with the Docker backend and packs of this checkout
 * are named; ./runtime.docker.integration.test.ts says how to make both.
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const FLAPS = process.env.CHANT_FLY_RUN_FLAPS;
const PACKS = process.env.CHANT_FLY_RUN_PACKS;
const HOST = process.env.CHANT_FLY_RUN_HOST ?? "host.docker.internal";
const APP = `cw${process.pid}`;
const EXAMPLE = resolve(import.meta.dirname, "../../../../examples/apply-on-a-machine");

const exec = promisify(execFile);

/** `text` with `from` replaced, or an error when the example no longer has it. */
function swap(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`${EXAMPLE} no longer has ${from}`);
  return text.replace(from, to);
}

describe.skipIf(!FLAPS || !PACKS)("the apply-on-a-machine example", () => {
  let dir = "";
  let daemon: ChildProcess;
  const git = (...args: string[]) => exec("git", args, { cwd: dir });
  const run = (file: string, args: string[]) => new Promise<{ code: number | null; text: string }>((done) => {
    const child = spawn(file, args, { cwd: dir, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FLY_API_TOKEN: "" } });
    let text = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => { text += b.toString(); });
    child.on("close", (code) => done({ code, text }));
  });
  const wave = (...args: string[]) => run(join(dir, "node_modules/.bin/chant"), ["run", "wave", "--spec", "waves.json", "--wave", "1", ...args]);
  const share = (k: number) => wave("--on", "fly", "--share", String(k));

  beforeAll(async () => {
    const root = await mkdtemp(join(tmpdir(), "chant-fly-wave-"));
    dir = join(root, "project");
    await cp(EXAMPLE, dir, { recursive: true });
    await exec("git", ["init", "--quiet", "--bare", "-b", "main", join(root, "project.git")]);
    const port = await new Promise<number>((done) => {
      const s = createServer().listen(0, () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); });
    });
    daemon = spawn("git", ["daemon", "--reuseaddr", "--export-all", "--enable=receive-pack", `--base-path=${root}`, `--port=${port}`, root], { stdio: "ignore" });

    await mkdir(join(dir, "packs"));
    const packs = await readdir(PACKS!);
    const manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8")) as { dependencies: Record<string, string> };
    for (const [name, prefix] of [["@intentius/chant", /^intentius-chant-\d/], ["@intentius/chant-lexicon-otel", /^intentius-chant-lexicon-otel-/], ["@intentius/chant-lexicon-fly", /^intentius-chant-lexicon-fly-/]] as const) {
      const file = packs.find((f) => prefix.test(f));
      if (!file) throw new Error(`no pack of ${name} in ${PACKS}`);
      await copyFile(join(PACKS!, file), join(dir, "packs", file));
      manifest.dependencies[name] = `file:packs/${file}`;
    }
    await writeFile(join(dir, "package.json"), JSON.stringify(manifest, null, 2));
    let config = await readFile(join(dir, "chant.config.ts"), "utf8");
    config = swap(config, '"machine-tutorial"', JSON.stringify(APP));
    config = swap(config, '"http://127.0.0.1:4280"', JSON.stringify(FLAPS));
    config = swap(config, '"git://git/project.git"', JSON.stringify(`git://${HOST}:${port}/project.git`));
    await writeFile(join(dir, "chant.config.ts"), config);

    await git("init", "--quiet", "-b", "main");
    await git("config", "user.name", "chant");
    await git("config", "user.email", "chant@localhost");
    await git("add", ".");
    await git("commit", "--quiet", "-m", "Add the example");
    await exec("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir });
    await git("add", "package-lock.json");
    await git("commit", "--quiet", "-m", "Lock the dependencies");
    await git("remote", "add", "origin", `git://127.0.0.1:${port}/project.git`);
    await git("push", "--quiet", "origin", "main", "main:state");
    const app = await fetch(`${FLAPS}/v1/apps`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app_name: APP, org_slug: "personal" }) });
    expect(app.status).toBe(201);
  }, 300_000);

  afterAll(async () => {
    await fetch(`${FLAPS}/v1/apps/${APP}?force=true`, { method: "DELETE" });
    daemon?.kill();
  });

  it("refuses a fabricated approval, applies an approved wave, and refuses a plan that moved", async () => {
    const waiting = await wave("--decide");
    expect(waiting.code, waiting.text).toBe(3);
    const digest = /--plan (jcs1-sha256:[0-9a-f]{64})/.exec(waiting.text)![1]!;

    const held = await share(1);
    expect(held.code, held.text).toBe(3);
    expect(held.text).toContain("is waiting on notes-wave-1; nothing applied");

    expect((await run("node", ["fabricate-approval.mjs"])).code).toBe(0);
    const forged = await share(1);
    expect(forged.code, forged.text).toBe(3);
    expect(forged.text).toContain("this machine applies nothing: no deciding job recorded a decision for wave 1");
    expect(forged.text).not.toContain("wrote out/");

    const approved = await run(join(dir, "node_modules/.bin/chant"), ["approve", "notes", "notes-wave-1", "--plan", digest]);
    expect(approved.code, approved.text).toBe(0);
    expect((await wave("--decide")).code).toBe(0);
    for (const [k, targets] of [[1, ["blue", "gold"]], [2, ["green", "red"]]] as const) {
      const applied = await share(k);
      expect(applied.code, applied.text).toBe(0);
      for (const t of targets) expect(applied.text).toContain(`${t}: wrote out/${t}.txt on `);
    }

    expect((await run("node", ["move-state.mjs"])).code).toBe(0);
    const moved = await share(1);
    expect(moved.code, moved.text).toBe(4);
    expect(moved.text).toContain("blue: its plan moved since wave 1 was decided, so the machine did not apply it");
    expect(moved.text).not.toContain("wrote out/");
  }, 300_000);
});
