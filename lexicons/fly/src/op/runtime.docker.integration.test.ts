/**
 * A whole `chant run <op> --on fly` on an emulated machine (#5717): the real
 * CLI, a real container with bash, git and Node, a real clone and install, and
 * the run record pushed to the repository.
 *
 * It needs a mudflaps that runs machines as containers, and chant packed from
 * this checkout, so it is skipped unless both are named:
 *
 *   docker volume create mudflaps-data
 *   docker run --rm --name mudflaps --group-add 0 -p 127.0.0.1:4280:4280 -v /var/run/docker.sock:/var/run/docker.sock \
 *     -v mudflaps-data:/var/lib/mudflaps -e MUDFLAPS_DATA_VOLUME=mudflaps-data <mudflaps image> \
 *     -backend docker -docker-platform linux/arm64 -docker-clean-on-exit
 *   (cd packages/core && npm run build && npm pack --ignore-scripts --pack-destination <packs>)   # and lexicons/otel, lexicons/fly
 *   CHANT_FLY_RUN_FLAPS=http://127.0.0.1:4280 CHANT_FLY_RUN_PACKS=<packs> CHANT_UNIT_TEST_BUDGET_MS=0 \
 *     npx vitest run --project unit lexicons/fly/src/op/runtime.docker.integration.test.ts
 *
 * The container reaches the repository on this host as `host.docker.internal`
 * (`CHANT_FLY_RUN_HOST` for a Docker that calls it something else). The machine
 * installs chant's dependencies from the npm registry.
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createPublicKey, verify, type JsonWebKey } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AWS_AUDIENCE, AZURE_AUDIENCE, gcpAudience, IDENTITY_DIR } from "./identity";

const FLAPS = process.env.CHANT_FLY_RUN_FLAPS;
const PACKS = process.env.CHANT_FLY_RUN_PACKS;
const HOST = process.env.CHANT_FLY_RUN_HOST ?? "host.docker.internal";
const IMAGE = process.env.CHANT_FLY_RUN_IMAGE ?? "node:22-bookworm";
const APP = `cr${process.pid}`;
const POOL_APP = `${APP}p`;

const exec = promisify(execFile);
const flaps = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${FLAPS}/v1/apps${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json().catch(() => undefined)) as unknown };
};

const op = (name: string, commands: string[]) => `import { Op, phase, shell } from "@intentius/chant/op";
export default Op({ name: "${name}", overview: "${name}", phases: [
${commands.map((c, i) => `  phase("P${i + 1}", [shell(${JSON.stringify(c)})]),`).join("\n")}
] });
`;

describe.skipIf(!FLAPS || !PACKS)("a run on an emulated machine", () => {
  let dir = "";
  let bare = "";
  let daemon: ChildProcess;
  const git = (...args: string[]) => exec("git", args, { cwd: dir }).then((r) => r.stdout.trim());

  /** The project's own chant, with each line it prints and when. */
  const chant = (args: string[], onLine?: (line: string, child: ChildProcess) => void) => new Promise<{ code: number | null; lines: { at: number; text: string }[]; text: string }>((done) => {
    const child = spawn(join(dir, "node_modules/.bin/chant"), args, { cwd: dir, env: { ...process.env, FLY_FLAPS_BASE_URL: FLAPS, FLY_API_TOKEN: "" } });
    const lines: { at: number; text: string }[] = [];
    const read = (chunk: Buffer) => {
      for (const text of chunk.toString().split("\n").filter(Boolean)) { lines.push({ at: Date.now(), text }); onLine?.(text, child); }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.on("close", (code) => done({ code, lines, text: lines.map((l) => l.text).join("\n") }));
  });

  const leftovers = async () => ({
    machines: ((await flaps("GET", `/${APP}/machines`)).body as { state: string }[]).filter((m) => m.state !== "destroying").length,
    volumes: ((await flaps("GET", `/${APP}/volumes`)).body as { state: string }[]).filter((v) => !/destroy/.test(v.state)).length,
  });

  beforeAll(async () => {
    const root = await mkdtemp(join(tmpdir(), "chant-fly-e2e-"));
    dir = join(root, "project");
    bare = join(root, "project.git");
    await exec("git", ["init", "--quiet", "--bare", "-b", "main", bare]);
    await mkdir(join(dir, "packs"), { recursive: true });
    const packs = await readdir(PACKS!);
    const dependencies: Record<string, string> = { tsx: "^4.0.0" };
    for (const [name, prefix] of [["@intentius/chant", /^intentius-chant-\d/], ["@intentius/chant-lexicon-otel", /^intentius-chant-lexicon-otel-/], ["@intentius/chant-lexicon-fly", /^intentius-chant-lexicon-fly-/]] as const) {
      const file = packs.find((f) => prefix.test(f));
      if (!file) throw new Error(`no pack of ${name} in ${PACKS}`);
      await copyFile(join(PACKS!, file), join(dir, "packs", file));
      dependencies[name] = `file:packs/${file}`;
    }
    const port = await new Promise<number>((done) => {
      const s = createServer().listen(0, () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); });
    });
    daemon = spawn("git", ["daemon", "--reuseaddr", "--export-all", "--enable=receive-pack", `--base-path=${root}`, `--port=${port}`, root], { stdio: "ignore" });
    const profile = { app: APP, image: IMAGE, repo: `git://${HOST}:${port}/project.git`, volume: { sizeGb: 1 }, env: { GREETING: "hello from the profile" } };
    const identity = {
      gcp: { provider: "projects/1/locations/global/workloadIdentityPools/p/providers/p" },
      azure: { clientId: "client", tenantId: "tenant" },
      aws: { roleArn: "arn:aws:iam::123456789012:role/ops" },
    };
    const { volume: _none, ...rest } = profile;
    const pooled = { ...rest, app: POOL_APP, pool: { size: 2 }, identity: { aws: identity.aws } };
    const files: Record<string, string> = {
      // Fails on a disk an earlier run wrote to, and under a name other than a pool's.
      "mark.op.ts": op("mark", [
        "test ! -e /root/chant-mark && test ! -e /tmp/chant-mark",
        "touch /root/chant-mark /tmp/chant-mark && test -e /root/chant-mark",
        `cut -d. -f2 ${IDENTITY_DIR}/aws-token | tr _- /+ | (base64 -d 2>/dev/null || true) | grep -Eq 'personal:${POOL_APP}:chant-pool-[0-9a-f]{8}-pool-[12]"'`,
      ]),
      "package.json": JSON.stringify({ name: "fly-run", private: true, type: "module", dependencies }, null, 2),
      ".gitignore": "node_modules\n",
      "chant.config.ts": `export default { lexicons: ["fly"], fly: { profiles: ${JSON.stringify({ local: profile, identity: { ...profile, identity }, pool: pooled })}, defaultProfile: "local" } };\n`,
      "hello.op.ts": op("hello", ["echo $GREETING; pwd; echo $TMPDIR", "sleep 6", "echo bye"]),
      "slow.op.ts": op("slow", ["echo started", "sleep 120"]),
      "whoami.op.ts": op("whoami", [`for f in aws gcp azure; do test -s ${IDENTITY_DIR}/$f-token; done; test "$AWS_WEB_IDENTITY_TOKEN_FILE" = ${IDENTITY_DIR}/aws-token; test -s "$GOOGLE_APPLICATION_CREDENTIALS"; test -s "$AZURE_FEDERATED_TOKEN_FILE"`, "sleep 8"]),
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
    expect((await flaps("POST", "", { app_name: APP, org_slug: "personal" })).status).toBe(201);
  }, 300_000);

  afterAll(async () => {
    await flaps("DELETE", `/${APP}?force=true`);
    daemon?.kill();
  });

  it("runs the op, streams its steps, records the run and leaves no machine or volume", async () => {
    const run = await chant(["run", "hello", "--on", "fly", "--progress-json"]);
    expect(run.code, run.text).toBe(0);
    const steps = run.lines.filter((l) => l.text.startsWith("{") && l.text.includes('"phase"') && l.text.includes('"fn"'));
    expect(steps.length, run.text).toBeGreaterThanOrEqual(3);
    // P1's step came back while P2 slept.
    expect(steps[2].at - steps[0].at).toBeGreaterThan(3_000);
    const record = (await exec("git", ["-C", bare, "log", "-p", "chant/lifecycle"])).stdout;
    expect(record).toContain('"op":"hello"');
    expect(await leftovers()).toEqual({ machines: 0, volumes: 0 });
    const status = await chant(["run", "status", "hello", "--on", "fly"]);
    expect(status.text).toMatch(/completed|ok/);
  }, 300_000);

  it("shows why a machine could not be prepared", async () => {
    await git("commit", "--quiet", "--allow-empty", "-m", "not pushed");
    const run = await chant(["run", "hello", "--on", "fly"]);
    await git("reset", "--quiet", "--hard", "origin/main");
    expect(run.code).not.toBe(0);
    expect(run.text).toContain("push it first");
    expect(await leftovers()).toEqual({ machines: 0, volumes: 0 });
  }, 300_000);

  it("refuses a second run of the op, and stops the first from another client", async () => {
    let second: ReturnType<typeof chant> | undefined;
    const first = await chant(["run", "slow", "--on", "fly", "--progress-json"], (line) => {
      if (!second && line.includes('"phase":"P1"')) {
        second = chant(["run", "slow", "--on", "fly"]).then(async (busy) => {
          await chant(["run", "cancel", "slow", "--on", "fly", "--force"]);
          return busy;
        });
      }
    });
    expect((await second)?.text).toContain("is running op");
    expect(first.code, first.text).not.toBe(0);
    // chant on the machine recorded the run as it was stopped, and pushed the record.
    expect((await chant(["run", "status", "slow", "--on", "fly"])).text).toMatch(/State\s+: cancelled/);
    expect(await leftovers()).toEqual({ machines: 0, volumes: 0 });
  }, 300_000);

  it("goes on without its client, and its machine is cleared by the next run", async () => {
    await chant(["run", "hello", "--on", "fly", "--progress-json"], (line, child) => {
      if (line.includes('"phase":"P1"')) child.kill("SIGKILL");
    });
    await expect.poll(async () => ((await flaps("GET", `/${APP}/machines`)).body as { state: string }[]).map((m) => m.state), { timeout: 60_000, interval: 1_000 }).toEqual(["stopped"]);
    expect((await chant(["run", "status", "hello", "--on", "fly"])).text).toMatch(/completed|ok/);
    expect((await chant(["run", "hello", "--on", "fly"])).code).toBe(0);
    expect(await leftovers()).toEqual({ machines: 0, volumes: 0 });
  }, 300_000);

  it("holds an OIDC token for each cloud, signed by the issuer", async () => {
    let tokens: Promise<string[]> | undefined;
    const run = await chant(["run", "whoami", "--on", "fly", "--profile", "identity", "--progress-json"], (line) => {
      if (tokens || !line.includes('"phase":"P1"')) return;
      tokens = (async () => {
        const [m] = (await flaps("GET", `/${APP}/machines`)).body as { id: string }[];
        const { stdout } = (await flaps("POST", `/${APP}/machines/${m.id}/exec`, {
          command: ["bash", "-c", `cd ${IDENTITY_DIR}; for f in aws gcp azure; do cat $f-token; echo; done`],
        })).body as { stdout: string };
        return stdout.trim().split("\n");
      })();
      tokens.catch(() => {});
    });
    expect(run.code, run.text).toBe(0);
    const { keys } = (await (await fetch(`${FLAPS}/_mudflaps/oidc/personal/.well-known/jwks`)).json()) as { keys: (JsonWebKey & { kid: string })[] };
    const claims = (await tokens)!.map((token) => {
      const [head, body, signature] = token.split(".");
      const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
      const key = createPublicKey({ key: keys.find((k) => k.kid === json(head).kid)!, format: "jwk" });
      expect(verify("RSA-SHA256", Buffer.from(`${head}.${body}`), key, Buffer.from(signature, "base64url"))).toBe(true);
      return json(body) as { aud: string; sub: string };
    });
    expect(claims.map((c) => c.aud)).toEqual([AWS_AUDIENCE, gcpAudience("projects/1/locations/global/workloadIdentityPools/p/providers/p"), AZURE_AUDIENCE]);
    // The machine's name is the same for every run of an op, so a trust policy can name it.
    for (const c of claims) expect(c.sub).toMatch(new RegExp(`^personal:${APP}:chant-whoami-[0-9a-f]{8}$`));
  }, 300_000);

  describe("of a pool", () => {
    interface Live { id: string; name: string; state: string; config: { image: string; env?: object; guest: { memory_mb: number }; metadata: Record<string, string> } }
    const pool = async () => ((await flaps("GET", `/${POOL_APP}/machines`)).body as Live[]).filter((m) => m.state !== "destroying");
    /** At rest, and nothing of a run on it. */
    const atRest = async () => {
      await expect.poll(async () => (await pool()).map((m) => m.state), { timeout: 60_000, interval: 500 }).not.toContain("replacing");
      const machines = await pool();
      for (const m of machines) {
        expect(m).toMatchObject({ state: expect.stringMatching(/^(stopped|created)$/), config: { metadata: { "chant/pool": expect.any(String) } } });
        expect(m.config.env).toBeUndefined();
        expect(Object.keys(m.config.metadata)).toEqual(["chant/pool"]);
      }
      return machines;
    };

    beforeAll(async () => {
      expect((await flaps("POST", "", { app_name: POOL_APP, org_slug: "personal" })).status).toBe(201);
    });
    afterAll(async () => {
      await flaps("DELETE", `/${POOL_APP}?force=true`);
    });

    /** What `chant/pool` machines rest on: without an update in between, a start alone resets the root disk. */
    it("starts a stopped machine with the root disk of its image", async () => {
      const script = "[ ! -e /root/mark ] || exit 9; touch /root/mark; [ -e /root/mark ] || exit 8";
      const made = (await flaps("POST", `/${POOL_APP}/machines`, { name: "reset", config: { image: IMAGE, restart: { policy: "no" }, init: { exec: ["bash", "-c", script] } } })).body as Live;
      const exits = async () => ((await flaps("GET", `/${POOL_APP}/machines/${made.id}/events?limit=50`)).body as { type: string; request?: { exit_event?: { exit_code: number } } }[])
        .filter((e) => e.type === "exit").map((e) => e.request?.exit_event?.exit_code);
      await expect.poll(exits, { timeout: 60_000, interval: 500 }).toEqual([0]);
      expect((await flaps("POST", `/${POOL_APP}/machines/${made.id}/start`)).status).toBe(200);
      await expect.poll(exits, { timeout: 60_000, interval: 500 }).toEqual([0, 0]);
      await flaps("DELETE", `/${POOL_APP}/machines/${made.id}?force=true`);
      await expect.poll(pool, { timeout: 60_000, interval: 500 }).toEqual([]);
    }, 300_000);

    it("runs twice on one machine, and the second run finds no file of the first", async () => {
      const first = await chant(["run", "mark", "--on", "fly", "--profile", "pool"]);
      expect(first.code, first.text).toBe(0);
      const [m, ...more] = await atRest();
      expect(more).toEqual([]);
      expect(m.name).toMatch(/^chant-pool-[0-9a-f]{8}-pool-1$/);
      const second = await chant(["run", "mark", "--on", "fly", "--profile", "pool"]);
      expect(second.code, second.text).toBe(0);
      expect((await atRest()).map((x) => x.id)).toEqual([m.id]);
    }, 300_000);

    it("gives two runs started at once a machine each, and refuses a second run of one op", async () => {
      const [a, b] = await Promise.all([chant(["run", "mark", "--on", "fly", "--profile", "pool"]), chant(["run", "hello", "--on", "fly", "--profile", "pool"])]);
      expect([a.code, b.code], a.text + b.text).toEqual([0, 0]);
      expect((await atRest()).map((m) => m.name.slice(-7)).sort()).toEqual(["-pool-1", "-pool-2"]);

      const both = await Promise.all([0, 1].map(() => chant(["run", "hello", "--on", "fly", "--profile", "pool"])));
      expect(both.map((r) => r.code).sort(), both.map((r) => r.text).join("\n--\n")).toEqual([0, 1]);
      expect(both.find((r) => r.code !== 0)!.text).toContain("is running op");
      expect(await atRest()).toHaveLength(2);
    }, 300_000);

    it("leaves the machine of a killed client to its run, and takes it back at the op's next run", async () => {
      let other: ReturnType<typeof chant> | undefined;
      let taken: string | undefined;
      await chant(["run", "hello", "--on", "fly", "--profile", "pool", "--progress-json"], (line, child) => {
        if (other || !line.includes('"phase":"P1"')) return;
        child.kill("SIGKILL");
        other = pool().then((all) => {
          taken = all.find((m) => m.state === "started")?.name;
          return chant(["run", "mark", "--on", "fly", "--profile", "pool"]);
        });
      });
      expect((await other)!.code, (await other)!.text).toBe(0);
      const left = (await pool()).find((m) => m.config.metadata["chant/run-op"] === "hello");
      expect(left?.name).toBe(taken);
      await expect.poll(async () => (await pool()).find((m) => m.id === left!.id)?.state, { timeout: 60_000, interval: 1_000 }).toBe("stopped");
      expect((await chant(["run", "status", "hello", "--on", "fly", "--profile", "pool"])).text).toMatch(/completed|ok/);
      expect((await chant(["run", "hello", "--on", "fly", "--profile", "pool"])).code).toBe(0);
      expect(await atRest()).toHaveLength(2);
    }, 300_000);

    it("cancels, and applies a new image and size to the machine it has", async () => {
      const before = (await atRest()).map((m) => m.id).sort();
      const config = join(dir, "chant.config.ts");
      const text = await readFile(config, "utf8");
      // `chant run cancel` asks the default profile.
      const pooledByDefault = text.replace('defaultProfile: "local"', 'defaultProfile: "pool"');
      await writeFile(config, pooledByDefault);
      let cancelling: ReturnType<typeof chant> | undefined;
      const slow = await chant(["run", "slow", "--on", "fly", "--progress-json"], (line) => {
        if (!cancelling && line.includes('"phase":"P1"')) cancelling = chant(["run", "cancel", "slow", "--on", "fly", "--force"]);
      });
      expect(slow.code, slow.text).not.toBe(0);
      expect((await cancelling)!.code).toBe(0);
      await atRest();

      const other = `docker.io/library/${IMAGE}`;
      await writeFile(config, pooledByDefault.replace('"pool":{', `"pool":{"size":{"memoryMb":3072},`).replaceAll(`"image":"${IMAGE}"`, `"image":"${other}"`));
      const run = await chant(["run", "mark", "--on", "fly", "--profile", "pool"]);
      await writeFile(config, text);
      expect(run.code, run.text).toBe(0);
      const after = await atRest();
      expect(after.map((m) => m.id).sort()).toEqual(before);
      expect(after.filter((m) => m.config.image === other && m.config.guest.memory_mb === 3072)).toHaveLength(1);
    }, 300_000);
  });
});
