/**
 * A whole `chant run <op> --on sprites` on an emulated Sprite: the real CLI, a
 * real container with bash, git and Node, a real clone and install, and the
 * run record pushed to the repository.
 *
 * It needs Docker, a spritzer binary with the `-sprites-2` flag, and chant
 * packed from this checkout, so it is skipped unless all are named:
 *
 *   (cd packages/core && npm run build && npm pack --ignore-scripts --pack-destination <packs>)   # and lexicons/otel, lexicons/fly
 *   CHANT_SPRITZER_BIN=<spritzer> SPRITES_DOCKER=1 CHANT_FLY_RUN_PACKS=<packs> CHANT_UNIT_TEST_BUDGET_MS=0 \
 *     npx vitest run --project unit lexicons/fly/src/op/sprites-runtime.docker.integration.test.ts
 *
 * DOCKER_HOST is needed when the socket is not /var/run/docker.sock. The
 * container reaches the repository on this host as `host.docker.internal`
 * (`CHANT_FLY_RUN_HOST` for a Docker that calls it something else).
 *
 * spritzer's containers have no `sprite-env keep-awake` and no checkpoints. The
 * test puts a stand-in for the first in the Sprite. The second is tested in
 * ./sprites-runtime.test.ts.
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SPRITZER_CONTAINER_IMAGE } from "./activities/emulator-images";
import { runSpriteCommand } from "./activities/sprites";

const { CHANT_SPRITZER_BIN: BIN, SPRITES_DOCKER: DOCKER, CHANT_FLY_RUN_PACKS: PACKS } = process.env;
const HOST = process.env.CHANT_FLY_RUN_HOST ?? "host.docker.internal";
const SPRITE = `cr${process.pid}`;
const SECRET = "e2e-sekret-session";

const exec = promisify(execFile);
const freePort = () => new Promise<number>((done) => {
  const s = createServer().listen(0, () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); });
});

const op = (name: string, commands: string[]) => `import { Op, phase, shell } from "@intentius/chant/op";
export default Op({ name: "${name}", overview: "${name}", phases: [
${commands.map((c, i) => `  phase("P${i + 1}", [shell(${JSON.stringify(c)})]),`).join("\n")}
] });
`;

describe.skipIf(!BIN || !DOCKER || !PACKS)("a run on an emulated Sprite", () => {
  let dir = "";
  let bare = "";
  let api = "";
  const servers: ChildProcess[] = [];
  const git = (...args: string[]) => exec("git", args, { cwd: dir }).then((r) => r.stdout.trim());
  const onSprite = async (script: string) => {
    const r = await runSpriteCommand({ id: SPRITE, endpoint: api, argv: ["bash", "-lc", script], speaks: "2026-12-01" });
    return `${r.stdout}${r.stderr}`.trim();
  };

  const chant = (args: string[], onLine?: (line: string, child: ChildProcess) => void) => new Promise<{ code: number | null; text: string }>((done) => {
    const env = { ...process.env, SPRITES_BASE_URL: api, SPRITES_API_TOKEN: "", SPRITE_TOKEN: "", SESSION: SECRET };
    const child = spawn(join(dir, "node_modules/.bin/chant"), args, { cwd: dir, env });
    let text = "";
    const read = (chunk: Buffer) => {
      text += chunk.toString();
      for (const line of chunk.toString().split("\n").filter(Boolean)) onLine?.(line, child);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("close", (code) => done({ code, text }));
  });

  beforeAll(async () => {
    api = `http://127.0.0.1:${await freePort()}`;
    servers.push(spawn(BIN!, ["-addr", api.slice("http://".length), "-sprites-2"], {
      env: { ...process.env, SPRITZER_EXEC: "container", SPRITZER_RUNTIME: "docker", SPRITZER_AGENT_IMAGE: SPRITZER_CONTAINER_IMAGE },
      stdio: "ignore",
    }));
    for (let i = 0; !(await fetch(`${api}/_spritzer/health`).then((r) => r.ok, () => false)); i++) {
      if (i === 100) throw new Error(`spritzer did not come up on ${api}`);
      await new Promise((r) => setTimeout(r, 100));
    }

    const root = await mkdtemp(join(tmpdir(), "chant-sprites-e2e-"));
    dir = join(root, "project");
    bare = join(root, "project.git");
    await exec("git", ["init", "--quiet", "--bare", "-b", "main", bare]);
    await mkdir(join(dir, "packs"), { recursive: true });
    const dependencies: Record<string, string> = { tsx: "^4.0.0" };
    for (const file of await readdir(PACKS!)) {
      const name = /^intentius-(chant(?:-lexicon-(?:otel|fly))?)-\d/.exec(file)?.[1];
      if (!name) continue;
      await copyFile(join(PACKS!, file), join(dir, "packs", file));
      dependencies[`@intentius/${name}`] = `file:packs/${file}`;
    }
    const port = await freePort();
    servers.push(spawn("git", ["daemon", "--reuseaddr", "--export-all", "--enable=receive-pack", `--base-path=${root}`, `--port=${port}`, root], { stdio: "ignore" }));
    const profile = {
      sprite: SPRITE,
      repo: `git://${HOST}:${port}/project.git`,
      setup: "echo prepared >> ~/setups",
      env: { GREETING: "hello from the profile" },
      credentials: { env: { AWS_SESSION_TOKEN: { env: "SESSION" } } },
    };
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "sprites-run", private: true, type: "module", dependencies }, null, 2),
      ".gitignore": "node_modules\n",
      "chant.config.ts": `export default { lexicons: ["fly"], fly: { sprites: { profiles: ${JSON.stringify({ local: profile })}, defaultProfile: "local" } } };\n`,
      "hello.op.ts": op("hello", ["test \"$GREETING\" = 'hello from the profile'; test -n \"$AWS_SESSION_TOKEN\"; echo ran >> ~/ran", "sleep 6", "echo bye"]),
      "slow.op.ts": op("slow", ["echo started", "sleep 120"]),
    };
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
    await exec("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir });
    await git("init", "--quiet", "-b", "main");
    await git("config", "user.name", "chant");
    await git("config", "user.email", "chant@localhost");
    await git("remote", "add", "origin", bare);
    await git("add", ".");
    await git("commit", "--quiet", "-m", "project");
    await git("push", "--quiet", "origin", "main");

    const made = await fetch(`${api}/v1/sprites`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: SPRITE }) });
    expect(made.status, await made.text()).toBe(201);
    await onSprite("printf '#!/bin/sh\\necho \"$*\" >> /tmp/leases\\n' > /usr/local/bin/sprite-env; chmod +x /usr/local/bin/sprite-env");
  }, 300_000);

  afterAll(async () => {
    if (api) await fetch(`${api}/v1/sprites/${SPRITE}`, { method: "DELETE" }).catch(() => {});
    for (const server of servers) server.kill();
  }, 60_000);

  it("runs the op, streams its steps, records the run and keeps the disk", async () => {
    const at: number[] = [];
    const run = await chant(["run", "hello", "--on", "sprites", "--progress-json"], (line) => { if (line.startsWith("{") && line.includes('"fn"')) at.push(Date.now()); });
    expect(run.code, run.text).toBe(0);
    // P1's step came back while P2 slept.
    expect(at[2] - at[0]).toBeGreaterThan(3_000);
    expect((await exec("git", ["-C", bare, "log", "-p", "chant/lifecycle"])).stdout).toContain('"op":"hello"');
    expect(await onSprite("ls ~/chant-op; cat ~/setups; cat /tmp/leases; ls ~/.chant-op/runs")).toMatch(/^project-[0-9a-f]{8}\nprepared\nkeep-awake --for 15m\nkeep-awake --for 30s$/);
    expect(await onSprite(`grep -rl ${SECRET.slice(0, 7)}"${SECRET.slice(7)}" ~ /tmp /var/tmp || echo none`)).toBe("none");
  }, 300_000);

  it("refuses a second run of any op, and stops the first from another client", async () => {
    let others: Promise<string[]> | undefined;
    const first = await chant(["run", "slow", "--on", "sprites", "--progress-json"], (line) => {
      if (others || !line.includes('"phase":"P1"')) return;
      others = (async () => {
        const same = await chant(["run", "slow", "--on", "sprites"]);
        const other = await chant(["run", "hello", "--on", "sprites"]);
        await chant(["run", "cancel", "slow", "--on", "sprites", "--force"]);
        return [same.text, other.text];
      })();
    });
    const [same, other] = (await others)!;
    expect(same).toContain("is running op");
    expect(other).toContain(`Sprite ${SPRITE} is running op "slow"`);
    expect(first.code, first.text).not.toBe(0);
    expect((await chant(["run", "status", "slow", "--on", "sprites"])).text).toMatch(/State\s+: cancelled/);
    // Neither the op's own nor the supervisor's.
    expect(await onSprite("pgrep -x sleep || echo none")).toBe("none");
  }, 300_000);

  it("goes on without its client, and another one reads its end", async () => {
    await chant(["run", "hello", "--on", "sprites", "--progress-json"], (line, child) => {
      if (line.includes('"phase":"P1"')) child.kill("SIGKILL");
    });
    expect((await chant(["run", "status", "hello", "--on", "sprites"])).text).toContain("running");
    await expect.poll(() => onSprite("cat ~/.chant-op/runs/*/exit"), { timeout: 60_000, interval: 1_000 }).toBe("0");
    expect((await chant(["run", "status", "hello", "--on", "sprites"])).text).toMatch(/completed|ok/);
    expect((await chant(["run", "hello", "--on", "sprites"])).code).toBe(0);
    expect(await onSprite("cat ~/ran; cat ~/setups; ls ~/.chant-op/runs")).toBe("ran\nran\nran\nprepared");
  }, 300_000);
});
