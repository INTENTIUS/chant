/**
 * The Sprites API over local processes, for tests of the sprites op runtime:
 * each Sprite is a home directory, and exec runs the command for real there.
 *
 * `./activities/sprites-fake.ts` answers exec with a small interpreter. The
 * runtime's subject is what a process on the Sprite does while no client
 * looks, so here a command's output, exit code, detached children, locks and
 * files are the operating system's. Only what the runtime calls is served, in
 * the shapes of the `2026-12-01` API:
 *
 * - create (409 `already_exists` for a name in use), read and delete;
 * - the exec WebSocket, with stdin; a command whose client went away is
 *   killed with its process group, as Fly does after 30 seconds;
 * - checkpoint, list and restore, which copy the home directory;
 * - the network policy. A Sprite's first rules restart it.
 *
 * A restore and a restart kill the processes the runtime left on the Sprite,
 * which it finds by the pids in `~/.chant-op`. `sprite-env` is a stand-in that
 * writes its arguments to a log, and `flock` is one over perl where the system
 * has none (macOS).
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { chmod, cp, mkdir, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { SPRITES_API_VERSION_HEADER } from "./activities/sprites-api-version";

interface FakeSprite {
  config: Record<string, unknown>;
  rules: unknown[];
  checkpoints: { id: string; comment: string; create_time: string; is_auto: boolean; dir: string }[];
}

export interface SpriteProcessFakeRequest {
  method: string;
  /** Path and query. */
  url: string;
  version: string | undefined;
  authorization: string | undefined;
}

export interface SpriteProcessFake {
  url: string;
  sprites: Map<string, FakeSprite>;
  requests: SpriteProcessFakeRequest[];
  /** The Sprite's home directory. */
  home(sprite: string): string;
  /** What `sprite-env` was called with, one line each. */
  leases(): string[];
  /** Make `sprite-env` fail, as on a Sprite that cannot take a lease. */
  refuseLeases(): Promise<void>;
  /** Stop every process of the Sprite, as a cold stop does. The disk stays. */
  restart(sprite: string): void;
  /** Restart every Sprite and stop serving. */
  close(): Promise<void>;
}

const FLOCK = `#!/usr/bin/perl
my ($n, $s, $w, $fd);
while (@ARGV) { my $a = shift; if ($a eq "-n") { $n = 1 } elsif ($a eq "-s") { $s = 1 } elsif ($a eq "-w") { $w = shift } else { $fd = $a } }
open(my $f, "<&=", $fd) or die "flock: $!";
my $end = time + ($w || 0);
while (1) { exit 0 if flock($f, ($s ? 1 : 2) | 4); exit 1 if $n || time >= $end; select(undef, undef, undef, 0.05); }
`;

const SPRITE_ENV = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_SPRITE_ROOT/leases"
if [ -e "$FAKE_SPRITE_ROOT/no-leases" ]; then echo "unknown command keep-awake" >&2; exit 2; fi
`;

/** Serve Sprites whose files are under `root`, a directory of the test's. */
export async function createSpriteProcessFake(root: string): Promise<SpriteProcessFake> {
  const sprites = new Map<string, FakeSprite>();
  const requests: SpriteProcessFakeRequest[] = [];
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  const tools: Record<string, string> = { "sprite-env": SPRITE_ENV };
  if (spawnSync("sh", ["-c", "command -v flock"]).status !== 0) tools.flock = FLOCK;
  for (const [name, text] of Object.entries(tools)) {
    await writeFile(join(bin, name), text);
    await chmod(join(bin, name), 0o755);
  }
  const PATH = `${bin}:${process.env.PATH}`;
  const home = (id: string) => join(root, "sprites", id);
  let moved = 0;

  const restart = (id: string): void => {
    const state = join(home(id), ".chant-op");
    const runs = existsSync(join(state, "runs")) ? readdirSync(join(state, "runs")).map((r) => join(state, "runs", r, "pid")) : [];
    for (const file of [...runs, join(state, "holder")]) {
      const pid = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
      if (pid <= 1) continue;
      try { process.kill(-pid, "SIGKILL"); } catch { /* it has ended */ }
    }
  };

  const track = (req: IncomingMessage) => {
    const version = req.headers[SPRITES_API_VERSION_HEADER.toLowerCase()];
    requests.push({ method: req.method ?? "GET", url: req.url ?? "", version: Array.isArray(version) ? version[0] : version, authorization: req.headers.authorization });
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    track(req);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = (chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}) as Record<string, unknown>;
    const send = (status: number, value: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
    const stream = (...events: { type: string; data: string }[]) => { res.writeHead(200, { "content-type": "application/x-ndjson" }); res.end(events.map((e) => `${JSON.stringify(e)}\n`).join("")); };
    const [path, method] = [(req.url ?? "").split("?")[0], req.method];

    if (method === "POST" && path === "/v1/sprites") {
      const id = String(body.name);
      if (sprites.has(id)) return send(409, { error: "name in use", code: "already_exists" });
      await mkdir(home(id), { recursive: true });
      // A login shell may set PATH anew.
      await writeFile(join(home(id), ".bash_profile"), `export PATH='${PATH}'\n`);
      sprites.set(id, { config: (body.config ?? {}) as Record<string, unknown>, rules: [], checkpoints: [] });
      return send(201, { id, name: id });
    }
    const m = /^\/v1\/sprites\/([^/]+)(\/.*)?$/.exec(path);
    const id = m ? decodeURIComponent(m[1]) : "";
    const sprite = sprites.get(id);
    if (!m || !sprite) return send(404, { error: "not found" });
    const under = m[2] ?? "";
    if (method === "GET" && under === "") return send(200, { name: id, status: "running", config: sprite.config });
    if (method === "DELETE" && under === "") { restart(id); sprites.delete(id); return send(200, {}); }
    if (under === "/policy/network") {
      if (method === "POST") {
        if (sprite.rules.length === 0) restart(id);
        sprite.rules = body.rules as unknown[];
      }
      return send(200, { rules: sprite.rules });
    }
    if (method === "POST" && under === "/checkpoint") {
      const cp = { id: `v${sprite.checkpoints.length + 1}`, comment: String(body.comment ?? ""), create_time: new Date().toISOString(), is_auto: false, dir: join(root, "checkpoints", id, `v${sprite.checkpoints.length + 1}`) };
      await cp_(home(id), cp.dir);
      sprite.checkpoints.push(cp);
      return stream({ type: "info", data: `  ID: ${cp.id}` });
    }
    if (method === "GET" && under === "/checkpoints") return send(200, sprite.checkpoints.map(({ dir: _dir, ...cp }) => cp));
    const restored = /^\/checkpoints\/([^/]+)\/restore$/.exec(under);
    const cp = restored ? sprite.checkpoints.find((c) => c.id === restored[1]) : undefined;
    if (method === "POST" && cp) {
      restart(id);
      await mkdir(join(root, "replaced"), { recursive: true });
      await rename(home(id), join(root, "replaced", String(++moved)));
      await cp_(cp.dir, home(id));
      return stream({ type: "complete", data: `Checkpoint ${cp.id} restored` });
    }
    return send(404, { error: "not found" });
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((err) => { res.writeHead(500); res.end(JSON.stringify({ error: String(err) })); });
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    track(req);
    const url = new URL(req.url ?? "/", "http://fake");
    const id = decodeURIComponent(/^\/v1\/sprites\/([^/]+)\/exec$/.exec(url.pathname)?.[1] ?? "");
    if (!sprites.has(id)) { socket.end("HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n"); return; }
    wss.handleUpgrade(req, socket, head, (ws) => exec(ws, id, url));
  });

  const exec = (ws: WebSocket, id: string, url: URL): void => {
    const argv = url.searchParams.getAll("cmd");
    const extra = Object.fromEntries(url.searchParams.getAll("env").map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]));
    const child = spawn(argv[0], argv.slice(1), {
      cwd: home(id),
      detached: true,
      env: { PATH, HOME: home(id), FAKE_SPRITE_ROOT: root, GIT_CONFIG_NOSYSTEM: "1", ...extra },
    });
    const frame = (stream: number, data: Buffer) => { if (ws.readyState === ws.OPEN) ws.send(Buffer.concat([Buffer.of(stream), data])); };
    ws.send(JSON.stringify({ type: "session_info", session_id: "s1", tty: false }));
    child.stdout.on("data", (d: Buffer) => frame(1, d));
    child.stderr.on("data", (d: Buffer) => frame(2, d));
    // The command may end before it has read all its input.
    child.stdin.on("error", () => {});
    ws.on("message", (data: Buffer) => {
      if (data[0] === 0) child.stdin.write(data.subarray(1));
      else if (data[0] === 4) child.stdin.end();
    });
    let ended = false;
    // `close` waits for the output too: a detached process that kept it open would hang the exec here, as on a Sprite.
    child.on("close", (code) => { ended = true; frame(3, Buffer.of(code ?? 255)); ws.close(); });
    ws.on("close", () => {
      if (ended || child.pid === undefined) return;
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* it has ended */ }
    });
  };

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`,
    sprites,
    requests,
    home,
    leases: () => (existsSync(join(root, "leases")) ? readFileSync(join(root, "leases"), "utf8").trim().split("\n") : []),
    refuseLeases: () => writeFile(join(root, "no-leases"), ""),
    restart,
    close: async () => {
      for (const id of sprites.keys()) restart(id);
      wss.close();
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

/** Copy a home directory, links and modes included. */
const cp_ = (from: string, to: string): Promise<void> => cp(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
