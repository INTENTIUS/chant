import { describe, test, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { SPRITZER_CONTAINER_IMAGE } from "./emulator-images";
import { SPRITES_CONTRACT, normalizeEndpoint } from "./sprites-contract";
import { spriteCreate, spriteDelete } from "./sprites";
import { spriteListDir, spriteReadFile, spriteRemove, spriteWriteFile } from "./sprite-fs";
import { spriteApplyNetworkPolicy } from "./sprite-config";
import { createFlyRunAgentCapability } from "../../components/run-agent";

// The Sprites calls against a spritzer binary answering as each version does
// (#5721). Test-only: `CHANT_SPRITZER_BIN` is the path of a spritzer binary
// that has the `-sprites-2` flag; the pinned images do not have it, so without
// the variable this file is skipped.
//
//   CHANT_SPRITZER_BIN=/path/to/spritzer npx vitest run lexicons/fly/src/op/activities/sprites-2.integration.test.ts
//
// The container half needs Docker and SPRITES_DOCKER=1, and DOCKER_HOST when the
// socket is not /var/run/docker.sock. It runs real commands,
// so it is where the listing and the missing-file error are shown; checkpoints
// do not exist in that mode, so run-agent runs in the interpreter half. The
// pinned container image supplies the agent inside each sprite.

const BIN = process.env.CHANT_SPRITZER_BIN;
const DOCKER = Boolean(process.env.SPRITES_DOCKER);

const CASES = [
  { server: "Sprites 1", flags: [] as string[], version: undefined, port: 4301 },
  { server: "Sprites 2", flags: ["-sprites-2"], version: undefined, port: 4302 },
  { server: "Sprites 2", flags: ["-sprites-2"], version: "2026-12-01", port: 4303 },
];

/** Start the binary for a describe block, with the env the activities read. */
function useSpritzer(c: (typeof CASES)[number], port: number, env: Record<string, string> = {}): () => string {
  const endpoint = `http://127.0.0.1:${port}`;
  const saved = { SPRITES_BASE_URL: process.env.SPRITES_BASE_URL, SPRITES_API_VERSION: process.env.SPRITES_API_VERSION };
  const set = (k: keyof typeof saved, v: string | undefined): void => {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  };
  let proc: ChildProcess;
  beforeAll(async () => {
    proc = spawn(BIN!, ["-addr", `127.0.0.1:${port}`, ...c.flags], { env: { ...process.env, ...env }, stdio: "ignore" });
    set("SPRITES_BASE_URL", endpoint);
    set("SPRITES_API_VERSION", c.version);
    await new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < 100; i++) {
      // A server already on the port would answer the health check in its place.
      if (proc.exitCode !== null) throw new Error(`spritzer exited ${proc.exitCode}; is port ${port} in use?`);
      if (await fetch(`${endpoint}/_spritzer/health`).then((r) => r.ok, () => false)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`spritzer did not come up on ${endpoint}`);
  }, 30_000);
  afterAll(() => {
    set("SPRITES_BASE_URL", saved.SPRITES_BASE_URL);
    set("SPRITES_API_VERSION", saved.SPRITES_API_VERSION);
    proc?.kill();
  });
  return () => endpoint;
}

describe.skipIf(!BIN).each(CASES)("spritzer as $server, SPRITES_API_VERSION=$version", (c) => {
  const endpoint = useSpritzer(c, c.port);
  const sprites2 = c.flags.length > 0;

  test("answers as the version it stands for, and serves the calls the contract expects of it", async () => {
    const health = (await (await fetch(`${endpoint()}/_spritzer/health`)).json()) as { sprites_api?: string; implemented: string[] };
    expect(health.sprites_api).toBe(sprites2 ? "2026-12-01" : undefined);
    const served = new Set(
      health.implemented.map((e) => {
        const [method, path] = e.replace(/\s*\(.*\)\s*$/, "").trim().split(" ");
        return normalizeEndpoint(method, path);
      }),
    );
    for (const e of SPRITES_CONTRACT) {
      expect(served.has(normalizeEndpoint(e.method, e.path)), `${e.method} ${e.path}`).toBe(!sprites2 || e.sprites2 !== "exec");
    }
  });

  test("a run-agent turn: create, checkpoint, stage, exec, collect, destroy", async () => {
    const out = await createFlyRunAgentCapability().run(
      { env: "dev", component: "agent" },
      { agent: "cat /work/prompt > /work/output", task: { prompt: "the prompt" }, workspace: {} },
    );
    expect(out.turn.status).toBe("completed");
    expect(out.checkpointId).toBe("v1");
    expect(out.artifacts.files.map((f) => f.path)).toEqual(["/work/output"]);
    expect((await fetch(`${endpoint()}/v1/sprites/${out.spriteId}`)).status).toBe(404);
  });

  test("a failed turn rolls back to the checkpoint", async () => {
    const capability = createFlyRunAgentCapability();
    const ctx = { env: "dev", component: "agent" };
    await spriteCreate({ name: "warm" });
    await spriteWriteFile({ id: "warm", path: "/work/output", content: "before" });
    const input = { agent: "./risky.sh", task: { prompt: "p" }, workspace: { spriteName: "warm" } };
    const out = await capability.run(ctx, input);
    expect(out.turn.status).toBe("failed");
    expect((await spriteReadFile({ id: "warm", path: "/work/output" })).content).toBe("partial-corrupt");
    await capability.rollback!(ctx, input, out);
    expect((await spriteReadFile({ id: "warm", path: "/work/output" })).content).toBe("before");
  });

  test("remove, and network policy", async () => {
    await spriteCreate({ name: "p" });
    await spriteWriteFile({ id: "p", path: "/x", content: "x" });
    await spriteRemove({ id: "p", path: "/x" });
    const state = (await (await fetch(`${endpoint()}/v1/sprites/p`)).json()) as { fs: Record<string, string> };
    expect(state.fs).toEqual({});
    const rules = [{ domain: "example.com", action: "allow" as const }];
    expect((await spriteApplyNetworkPolicy({ id: "p", rules })).changed).toBe(true);
    expect((await spriteApplyNetworkPolicy({ id: "p", rules })).changed).toBe(false);
  });

  test.skipIf(!sprites2)("the interpreter has no listing command, and the listing says so", async () => {
    await expect(spriteListDir({ id: "p", path: "/" })).rejects.toThrow(/not a listing/);
  });
});

describe.skipIf(!BIN || !DOCKER).each(CASES)("spritzer containers as $server, SPRITES_API_VERSION=$version", (c) => {
  const id = `chant-5721-${c.port}`;
  useSpritzer(c, c.port + 10, {
    SPRITZER_EXEC: "container",
    SPRITZER_RUNTIME: "docker",
    SPRITZER_AGENT_IMAGE: SPRITZER_CONTAINER_IMAGE,
  });
  beforeAll(async () => {
    await spriteCreate({ name: id });
  }, 300_000);
  afterAll(async () => {
    await spriteDelete({ id }).catch(() => {});
  }, 60_000);

  test("write, read, list and remove with real commands", async () => {
    const big = "é line\n".repeat(200_000);
    await spriteWriteFile({ id, path: "/work/a b", content: "héllo\n", mkdir: true });
    await spriteWriteFile({ id, path: "/work/.dot", content: "", mkdir: true });
    await spriteWriteFile({ id, path: "/work/sub/big", content: big, mkdir: true });
    expect((await spriteReadFile({ id, path: "/work/a b" })).content).toBe("héllo\n");
    expect((await spriteReadFile({ id, path: "/work/.dot" })).content).toBe("");
    expect((await spriteReadFile({ id, path: "/work/sub/big" })).content).toBe(big);
    // spritzer's fs/read ignores workingDir, so only the exec path can show it.
    if (c.flags.length > 0) {
      expect((await spriteReadFile({ id, path: "a b", workingDir: "/work" })).content).toBe("héllo\n");
    }
    await expect(spriteReadFile({ id, path: "/work/nope" })).rejects.toThrow(new RegExp(`^sprite ${id} read /work/nope: not found$`));

    const list = (await spriteListDir({ id, path: "/work" })).sort((a, b) => (a.name < b.name ? -1 : 1));
    expect(list.map((e) => `${e.type}:${e.name}`)).toEqual(["file:.dot", "file:a b", "dir:sub"]);
    expect(list[1].size).toBe(7);
    // spritzer's own fs/list answers [] for a directory that does not exist.
    if (c.flags.length > 0) await expect(spriteListDir({ id, path: "/work/nope" })).rejects.toThrow(/list \/work\/nope failed/);

    await expect(spriteRemove({ id, path: "/work/sub" })).rejects.toThrow(/remove \/work\/sub failed/);
    await spriteRemove({ id, path: "/work/sub", recursive: true, asRoot: true });
    await spriteRemove({ id, path: "/work/a b" });
    await spriteRemove({ id, path: "/work/a b" });
    expect((await spriteListDir({ id, path: "/work" })).map((e) => e.name)).toEqual([".dot"]);
  }, 60_000);
});
