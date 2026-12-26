import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { createSpritesFake, type SpritesFake } from "./sprites-fake";
import { spriteCheckpoint, spriteCreate, spriteExec, spriteRestore, type SpritesHttp } from "./sprites";
import { spriteListDir, spriteReadFile, spriteRemove, spriteWriteFile } from "./sprite-fs";
import { spriteApplyNetworkPolicy } from "./sprite-config";
import { createFlyRunAgentCapability } from "../../components/run-agent";

// The Sprites activities against the fake as each version answers (#5721), and
// with each version named. `./sprites-2.integration.test.ts` runs the same
// calls against a spritzer binary.

const ENV = ["SPRITES_BASE_URL", "SPRITES_API_VERSION"] as const;
const saved = ENV.map((k) => process.env[k]);
let fake: SpritesFake;

const CASES = [
  { server: "Sprites 1", sprites2: false, version: undefined },
  { server: "Sprites 1", sprites2: false, version: "2026-12-01" },
  { server: "Sprites 2", sprites2: true, version: undefined },
  { server: "Sprites 2", sprites2: true, version: "2026-12-01" },
] as const;

describe.each(CASES)("$server, SPRITES_API_VERSION=$version", ({ sprites2, version }) => {
  const usesExec = sprites2 || version !== undefined;

  beforeEach(async () => {
    fake = await createSpritesFake({ sprites2 });
    process.env.SPRITES_BASE_URL = fake.url;
    if (version) process.env.SPRITES_API_VERSION = version;
    else delete process.env.SPRITES_API_VERSION;
    await spriteCreate({ name: "s" });
  });
  afterEach(async () => {
    ENV.forEach((k, i) => (saved[i] === undefined ? delete process.env[k] : (process.env[k] = saved[i])));
    await fake.close();
  });

  // Off Sprites 2 the fake's exec is the scripted interpreter, with no listing and no missing-file error.
  test.skipIf(!sprites2 && version !== undefined)("write, read, list and remove", async () => {
    await spriteWriteFile({ id: "s", path: "/w/in put", content: "héllo\n" });
    await spriteWriteFile({ id: "s", path: "/w/sub/x", content: "x" });
    expect((await spriteReadFile({ id: "s", path: "/w/in put" })).content).toBe("héllo\n");
    await expect(spriteReadFile({ id: "s", path: "/nope" })).rejects.toThrow(/^sprite s read \/nope: not found$/);
    const names = (await spriteListDir({ id: "s", path: "/w" })).map((e) => `${e.type}:${e.name}`);
    expect(names.sort()).toEqual(["dir:sub", "file:in put"]);
    await spriteRemove({ id: "s", path: "/w/in put" });
    await spriteRemove({ id: "s", path: "/w/in put" }); // already gone
    await spriteRemove({ id: "s", path: "/w/sub", recursive: true, asRoot: true });
    await expect(spriteReadFile({ id: "s", path: "/w/sub/x" })).rejects.toThrow(/not found/);
    expect(fake.requests.some((r) => r.method === "WS")).toBe(usesExec);
  });

  test("network policy converges on a 204 and on a 200", async () => {
    const rules = [{ domain: "example.com", action: "allow" as const }];
    expect((await spriteApplyNetworkPolicy({ id: "s", rules })).changed).toBe(true);
    expect((await spriteApplyNetworkPolicy({ id: "s", rules })).changed).toBe(false);
  });

  test("a run-agent turn completes, and a failed one rolls back; every call names the version", async () => {
    const capability = createFlyRunAgentCapability();
    const ctx = { env: "dev", component: "agent" };
    const run = (agent: string) => {
      const input = { agent, task: { prompt: "p" }, workspace: { spriteName: "s" } };
      return capability.run(ctx, input).then((output) => ({ input, output }));
    };
    const ok = await run("echo hi > /work/output");
    expect(ok.output.turn.status).toBe("completed");
    expect(ok.output.artifacts.files.map((f) => f.path)).toEqual(["/work/output"]);

    const bad = await run("./risky.sh");
    expect(bad.output.turn.status).toBe("failed");
    await capability.rollback!(ctx, bad.input, bad.output);
    expect((await spriteReadFile({ id: "s", path: "/work/output" })).content).toBe("hi");

    expect(new Set(fake.requests.map((r) => r.version))).toEqual(new Set([version ?? "2026-01-09"]));
    const asked = fake.requests.some((r) => r.path.endsWith("/fs/read"));
    expect(asked).toBe(version === undefined);
  });

  test.skipIf(!sprites2)("a turn that wrote no output has no artifact", async () => {
    const out = await createFlyRunAgentCapability().run(
      { env: "dev", component: "agent" },
      { agent: "true", task: { prompt: "p" }, workspace: { spriteName: "s" } },
    );
    expect(out.artifacts.files).toEqual([]);
  });
});

describe("failures inside a 200 stream or a socket", () => {
  const http: SpritesHttp = async () => ({ status: 200, text: '{"type":"error","code":"storage_busy","error":"retry shortly"}\n' });

  test("checkpoint and restore reject", async () => {
    await expect(spriteCheckpoint({ id: "s" }, undefined, http)).rejects.toThrow(/checkpoint failed: storage_busy: retry shortly/);
    await expect(spriteRestore({ id: "s", checkpoint: "v1" }, undefined, http)).rejects.toThrow(/restore to "v1" failed: storage_busy/);
  });

  test.each([
    ["the server's error", (ws: WebSocket) => ws.send('{"type":"error","error":"exec_stream_lost"}'), /without an exit code: exec_stream_lost/],
    ["a dropped socket", (ws: WebSocket) => ws.send(Buffer.from("\x01partial")), /without an exit code: socket closed/],
  ])("exec rejects on %s instead of reporting exit 0", async (_name, act, message) => {
    const server: Server = createServer();
    const wss = new WebSocketServer({ server });
    wss.on("connection", (ws) => {
      act(ws);
      ws.close();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await expect(spriteExec({ id: "s", cmd: "true", endpoint })).rejects.toThrow(message);
      await expect(
        spriteReadFile({ id: "s", path: "/x", endpoint }, undefined, async () => ({
          status: 409,
          text: '{"code":"unsupported_on_sprites_2"}',
        })),
      ).rejects.toThrow(message);
    } finally {
      wss.close();
      await new Promise((done) => server.close(done));
    }
  });
});
