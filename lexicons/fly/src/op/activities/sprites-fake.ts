/**
 * In-process Sprites fake (#762, #766, S7) — a fake of the faithful Sprites API
 * surface for offline, Docker-free integration tests.
 *
 * It models the lifecycle state machine and checkpoint/restore semantics, not
 * real Firecracker VMs or real code execution (that fidelity is out of scope).
 * A sprite's filesystem is a `Record<string, string>`; `exec` runs a small
 * scripted interpreter that can write/modify an `fs` key so checkpoint/restore
 * is observable; `checkpoint` deep-copies `fs` under a version id; `restore`
 * replaces `fs` with that copy. Started in-process by a test and reached via
 * `SPRITES_BASE_URL`, so the same activities that hit real Sprites hit the fake.
 *
 * The wire surface matches the released `spritzer:0.3.1` image so the CI
 * fake-based test and the docker test exercise the same protocol:
 *  - `exec` over the control WebSocket with `[StreamID][payload]` binary framing;
 *  - `POST /checkpoint` (singular) returning NDJSON progress + a `complete` event;
 *  - `GET /checkpoints` returning a bare array of `{ id, comment, create_time, is_auto }`;
 *  - `POST /checkpoints/{id}/restore` returning NDJSON.
 * Checkpoint ids are server versions (`v1`, `v2`, ...).
 *
 * `createSpritesFake({ sprites2: true })` answers as Sprites 2 does (#5721):
 * the calls it dropped get a 409, or a 404 when the request names
 * `2026-12-01`; a versioned policy update answers 200 with the rules; and exec
 * opens with a `session_info` message and runs the file commands
 * `./sprite-fs.ts` sends. Services, tasks and the JSON `POST /exec` answer as
 * without the mode, so the fake proves nothing about those on Sprites 2.
 */

import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { SPRITES_2_API_VERSION, SPRITES_API_VERSION_HEADER } from "./sprites-api-version";
import { listArgv } from "./sprite-fs";

type SpriteStatus = "starting" | "running" | "paused" | "destroyed";

interface StoredCheckpoint {
  id: string;
  comment: string;
  create_time: string;
  is_auto: boolean;
  fs: Record<string, string>;
}

interface StoredService {
  name: string;
  cmd: string;
  args?: string[];
  env?: Record<string, string>;
  dir?: string;
  needs?: string[];
  http_port?: number;
  state: { name: string; pid: number; status: string; started_at?: string; error?: string };
  /** Synthetic log lines (#2711) — the fake runs no real process, so `logs` is a
   * scripted trail of lifecycle events, enough to exercise `spriteServiceLogs`. */
  logs: string[];
}

interface SpriteState {
  id: string;
  status: SpriteStatus;
  url: string;
  /** Filesystem model: path → contents. */
  fs: Record<string, string>;
  /** Checkpoints in creation order; each holds a full copy of `fs` at that time. */
  checkpoints: StoredCheckpoint[];
  /** Monotonic version counter for `v<N>` ids. */
  version: number;
  policy?: unknown;
  /** Outbound network policy (whole-object replace via /policy/network). */
  netPolicy: Array<{ domain: string; action: string }>;
  /** Background services keyed by name (create-or-update via PUT). */
  services: Record<string, StoredService>;
  /** Keep-alive tasks keyed by name; while any exists the sprite stays active. */
  tasks: Record<string, { name: string; expire?: number | string }>;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  /**
   * Fake-only timing hook (#2765): how long `runExec` should hold the frames
   * before sending them, set by the `sleep` form below. Lets a test prove
   * `spriteExec`'s `timeoutMs` fires without a slow real exec.
   */
  delayMs?: number;
}

/**
 * Run one command against a sprite's `fs`. Not a real shell: it recognizes a
 * small set of forms so a test (and the example `guarded-task` Op) can write a
 * key, then overwrite/fail it, and prove restore rewinds. Segments split on
 * `;` run in order; the exit code is the last segment's (shell `;` semantics).
 *
 * `opts.env`/`opts.dir` (#2765) are the `env`/`dir` exec options after they
 * cross the wire (`env` as `KEY=VALUE` strings, mirroring what the query
 * params carry) — `env` and `pwd` below echo them back so a test can prove
 * they reached the command. Real spritzer only wires `env`/`dir` through in
 * container exec mode (real processes); its interpreter mode — what
 * `fakeExec` otherwise mirrors — has no notion of either, so this pair of
 * forms is fake-only, proven separately from the container-mode docker test.
 */
export function fakeExec(
  sprite: SpriteState,
  cmd: string,
  opts: { env?: string[]; dir?: string } = {},
): ExecResult {
  let stdout = "";
  let stderr = "";
  let exitCode = 0;
  let delayMs: number | undefined;

  for (const raw of cmd.split(";")) {
    const seg = raw.trim();
    if (!seg) continue;

    let m: RegExpMatchArray | null;
    if ((m = seg.match(/^cat\s+(\S+)\s*>\s*(\S+)$/))) {
      // Copy a file: `cat SRC > DEST`. Lets an Op stage input with spriteWriteFile,
      // process it with exec, then read the result with spriteReadFile.
      sprite.fs[m[2]] = sprite.fs[m[1]] ?? "";
      exitCode = 0;
    } else if ((m = seg.match(/^echo\s+(.+?)\s*>\s*(\S+)$/))) {
      sprite.fs[m[2]] = unquote(m[1]);
      exitCode = 0;
    } else if ((m = seg.match(/^echo\s+(.+)$/))) {
      stdout += `${unquote(m[1])}\n`;
      exitCode = 0;
    } else if ((m = seg.match(/^cat\s+(\S+)$/))) {
      stdout += sprite.fs[m[1]] ?? "";
      exitCode = 0;
    } else if ((m = seg.match(/^rm\s+(?:-f\s+)?(\S+)$/))) {
      delete sprite.fs[m[1]];
      exitCode = 0;
    } else if (seg === "false") {
      exitCode = 1;
    } else if (seg === "true") {
      exitCode = 0;
    } else if (seg === "env") {
      // Prints the passed env, sorted `KEY=VALUE` lines, like the real command.
      stdout += [...(opts.env ?? [])].sort().map((kv) => `${kv}\n`).join("");
      exitCode = 0;
    } else if (seg === "pwd") {
      stdout += `${opts.dir ?? "/"}\n`;
      exitCode = 0;
    } else if ((m = seg.match(/^sleep\s+(\d+)$/))) {
      // Fake-only timing hook (#2765): the argument is milliseconds, not
      // seconds like the real command — just enough to hold the exec open
      // past a short `timeoutMs` without a slow test.
      exitCode = 0;
      delayMs = Number(m[1]);
    } else if (seg === "./risky.sh") {
      // A scripted failing job: mutates the workspace, then exits non-zero, so
      // the example guarded-task Op demonstrates checkpoint-as-compensation.
      sprite.fs["/work/output"] = "partial-corrupt";
      stderr += "risky.sh: failed\n";
      exitCode = 1;
    } else {
      // Unknown command → echo it back (a no-op success), never real execution.
      stdout += `${seg}\n`;
      exitCode = 0;
    }
  }

  return { stdout, stderr, exitCode, ...(delayMs !== undefined ? { delayMs } : {}) };
}

function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

/** A full copy of an `fs` map. Values are strings, so a shallow spread copies them. */
function copyFs(fs: Record<string, string>): Record<string, string> {
  return { ...fs };
}

// Stream ids for the non-PTY exec framing (mirror sprites.ts).
const STREAM_STDOUT = 1;
const STREAM_STDERR = 2;
const STREAM_EXIT = 3;

function frame(stream: number, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.of(stream), payload]);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (chunks.length === 0) return undefined;
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Read the request body as raw text (for the filesystem write endpoint). */
async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Immediate children of `dir` in a flat `path → contents` map: a key
 * `${dir}/name` is a file; `${dir}/name/...` contributes the dir `name` once.
 * Pure — the filesystem-list model for the fake.
 */
export function fakeListDir(fs: Record<string, string>, dir: string): Array<{ name: string; type: "file" | "dir"; size?: number }> {
  const prefix = dir.replace(/\/+$/, "") + "/";
  const files = new Map<string, number>();
  const dirs = new Set<string>();
  for (const [key, val] of Object.entries(fs)) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    if (!rest) continue;
    const slash = rest.indexOf("/");
    if (slash === -1) files.set(rest, val.length);
    else dirs.add(rest.slice(0, slash));
  }
  return [
    ...[...dirs].sort().map((name) => ({ name, type: "dir" as const })),
    ...[...files.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, size]) => ({ name, type: "file" as const, size })),
  ];
}

/** The calls Sprites 2 does not have, by method and the path under `/v1/sprites/{id}`. */
const REMOVED_ON_SPRITES_2: ReadonlyArray<{ method: string; path: RegExp; name: string }> = [
  { method: "GET", path: /^\/fs\/read$/, name: "/fs/read" },
  { method: "GET", path: /^\/fs\/list$/, name: "/fs/list" },
  { method: "DELETE", path: /^\/fs\/delete$/, name: "/fs/delete" },
  ...["rename", "copy", "chmod", "chown"].map((op) => ({
    method: "POST",
    path: new RegExp(`^/fs/${op}$`),
    name: `/fs/${op}`,
  })),
  ...["privileges", "resources"].flatMap((p) =>
    ["GET", "POST", "DELETE"].map((method) => ({ method, path: new RegExp(`^/policy/${p}$`), name: `/policy/${p}` })),
  ),
  { method: "POST", path: /^\/services\/[^/]+\/signal$/, name: "/services/signal" },
];

/**
 * The file commands `./sprite-fs.ts` runs on Sprites 2, answered as the real
 * programs do. `undefined` leaves the command to {@link fakeExec}.
 */
function fakeFileCommand(sprite: SpriteState, argv: string[]): ExecResult | undefined {
  const fail = (exitCode: number, stderr: string): ExecResult => ({ stdout: "", stderr, exitCode });
  const list = listArgv("");
  if (argv.length === list.length && list.slice(0, -1).every((a, i) => argv[i] === a)) {
    const dir = argv[argv.length - 1];
    const entries = fakeListDir(sprite.fs, dir);
    // The fake keeps no empty directories, so one with no entries does not exist.
    if (entries.length === 0) return fail(2, `sh: 1: cd: can't cd to ${dir}\n`);
    return { stdout: entries.map((e) => `${e.type}\t${e.size ?? ""}\t${e.name}\0`).join(""), stderr: "", exitCode: 0 };
  }
  if (argv[0] === "cat" && argv.length === 2) {
    const content = sprite.fs[argv[1]];
    if (content === undefined) return fail(1, `cat: ${argv[1]}: No such file or directory\n`);
    return { stdout: content, stderr: "", exitCode: 0 };
  }
  // As root the command is wrapped in `sh -c ... sh rm ...`.
  const rm = argv[0] === "sh" && argv[4] === "rm" ? argv.slice(4) : argv;
  if (rm[0] === "rm" && rm.length === 3 && (rm[1] === "-f" || rm[1] === "-rf")) {
    const target = rm[2].replace(/\/+$/, "");
    const inside = Object.keys(sprite.fs).filter((k) => k.startsWith(`${target}/`));
    if (rm[1] === "-f" && inside.length > 0) return fail(1, `rm: cannot remove '${rm[2]}': Is a directory\n`);
    for (const key of [target, ...inside]) delete sprite.fs[key];
    return { stdout: "", stderr: "", exitCode: 0 };
  }
  return undefined;
}

/** One request the fake served: `version` is the `Sprites-Api-Version` it named. */
export interface FakeSpritesRequest {
  /** The HTTP method, or `WS` for the exec WebSocket. */
  method: string;
  path: string;
  version: string | undefined;
}

export interface SpritesFake {
  url: string;
  /** Every request so far, in order. */
  requests: FakeSpritesRequest[];
  close(): Promise<void>;
}

/**
 * Start the in-process Sprites fake on an ephemeral port. Returns its base
 * `url` (feed it to `SPRITES_BASE_URL`) and a `close()`. `sprites2` answers as
 * Sprites 2 does; see the module doc for what that covers.
 */
export function createSpritesFake(opts: { sprites2?: boolean } = {}): Promise<SpritesFake> {
  const sprites = new Map<string, SpriteState>();
  const requests: FakeSpritesRequest[] = [];
  const backend = opts.sprites2 ? "sprites_2" : "sprites_1";
  const versionOf = (req: IncomingMessage): string | undefined => {
    const v = req.headers[SPRITES_API_VERSION_HEADER.toLowerCase()];
    return Array.isArray(v) ? v[0] : v;
  };

  const server: Server = createServer((req, res) => {
    void handle(req, res).catch((err) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    });
  });

  // The control WebSocket exec endpoint. noServer + a manual `upgrade` handler so
  // the same http server serves both the REST/NDJSON routes and the exec socket.
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const m = url.pathname.match(/^\/v1\/sprites\/([^/]+)\/exec\/?$/);
    if (!m) {
      socket.destroy();
      return;
    }
    const id = decodeURIComponent(m[1]);
    requests.push({ method: "WS", path: url.pathname, version: versionOf(req) });
    wss.handleUpgrade(req, socket, head, (ws) => runExec(ws, sprites.get(id), url));
  });

  function runExec(ws: WebSocket, sprite: SpriteState | undefined, url: URL): void {
    if (opts.sprites2) ws.send(JSON.stringify({ type: "session_info", session_id: "s1", tty: false }));
    if (!sprite || sprite.status === "destroyed") {
      ws.send(frame(STREAM_STDERR, Buffer.from(`no sprite\n`)));
      ws.send(frame(STREAM_EXIT, Buffer.of(127)));
      ws.close();
      return;
    }
    // argv arrives as repeated `cmd` params; reconstruct the script the small
    // interpreter understands (the tokens round-trip for the space-separated
    // command forms the example Ops use). `dir`/`env` (#2765) mirror
    // spriteExecWsUrl's encoding: `dir` a single param, `env` repeated
    // `KEY=VALUE` params.
    const argv = url.searchParams.getAll("cmd");
    const script = argv.join(" ");
    const dir = url.searchParams.get("dir") ?? undefined;
    const env = url.searchParams.getAll("env");
    const result = (opts.sprites2 ? fakeFileCommand(sprite, argv) : undefined) ?? fakeExec(sprite, script, { dir, env });
    const send = (): void => {
      // The client may already have aborted/timed out and closed its end;
      // sending on a closed socket would throw, so this is a plain no-op.
      if (ws.readyState !== ws.OPEN) return;
      if (result.stdout) ws.send(frame(STREAM_STDOUT, Buffer.from(result.stdout)));
      if (result.stderr) ws.send(frame(STREAM_STDERR, Buffer.from(result.stderr)));
      ws.send(frame(STREAM_EXIT, Buffer.of(result.exitCode & 0xff)));
      ws.close();
    };
    if (result.delayMs) setTimeout(send, result.delayMs);
    else send();
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const path = url.pathname;
    const host = req.headers.host ?? "localhost";
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body ?? {}));
    };
    // No-body reply (real Sprites' 204s carry no content and no body): #2719.
    const sendEmpty = (status: number): void => {
      res.writeHead(status);
      res.end();
    };
    // NDJSON progress stream: an `info` line then a terminal `complete` line.
    const sendNdjson = (status: number, events: Array<Record<string, unknown>>): void => {
      res.writeHead(status, { "content-type": "application/x-ndjson" });
      res.end(events.map((e) => JSON.stringify(e)).join("\n") + "\n");
    };

    const version = versionOf(req);
    requests.push({ method, path, version });
    const versioned = version === SPRITES_2_API_VERSION;

    if (opts.sprites2) {
      const under = path.match(/^\/v1\/sprites\/[^/]+(\/.+?)\/?$/)?.[1];
      const removed = REMOVED_ON_SPRITES_2.find((e) => e.method === method && under !== undefined && e.path.test(under));
      if (removed) {
        // services/signal answers 409 to a versioned call too.
        if (versioned && removed.name !== "/services/signal") return send(404, { error: `not found: ${method} ${path}` });
        return send(409, {
          error: `${method} ${removed.name} is not supported on Sprites 2`,
          code: "unsupported_on_sprites_2",
        });
      }
    }

    // POST /v1/sprites — create.
    if (method === "POST" && /^\/v1\/sprites\/?$/.test(path)) {
      const body = ((await readBody(req)) ?? {}) as { name?: string; policy?: unknown };
      const id = body.name;
      if (!id) return send(400, { error: "name is required" });
      const sprite: SpriteState = {
        id,
        status: "running",
        url: `http://${host}/s/${encodeURIComponent(id)}`,
        fs: {},
        checkpoints: [],
        version: 0,
        policy: body.policy,
        netPolicy: [],
        services: {},
        tasks: {},
      };
      sprites.set(id, sprite);
      return send(201, { id: sprite.id, url: sprite.url, backend });
    }

    // Keep-alive tasks: /v1/sprites/{id}/tasks[/{name}].
    const tm = path.match(/^\/v1\/sprites\/([^/]+)\/tasks(?:\/([^/]+))?\/?$/);
    if (tm) {
      const id = decodeURIComponent(tm[1]);
      const name = tm[2] ? decodeURIComponent(tm[2]) : undefined;
      const sprite = sprites.get(id);
      if (!sprite || sprite.status === "destroyed") return send(404, { error: `no sprite ${id}` });

      if (method === "GET" && !name) return send(200, Object.values(sprite.tasks));
      if (method === "POST" && !name) {
        const b = ((await readBody(req)) ?? {}) as { name?: string; expire?: number | string };
        if (!b.name) return send(400, { error: "name is required" });
        sprite.tasks[b.name] = { name: b.name, expire: b.expire };
        return send(201, { name: b.name, expires_at: "2026-01-01T00:00:00Z" });
      }
      if (method === "PUT" && name) {
        const b = ((await readBody(req)) ?? {}) as { expire?: number | string };
        const t = sprite.tasks[name];
        if (!t) return send(404, { error: `no task ${name}` });
        t.expire = b.expire ?? t.expire;
        return send(200, { name, expires_at: "2026-01-01T00:00:00Z" });
      }
      if (method === "DELETE" && name) {
        if (!(name in sprite.tasks)) return send(404, { error: `no task ${name}` });
        delete sprite.tasks[name];
        return send(204, {});
      }
      return send(404, { error: `not found: ${method} ${path}` });
    }

    // Network policy: GET/POST /v1/sprites/{id}/policy/network (whole-object replace).
    const pm = path.match(/^\/v1\/sprites\/([^/]+)\/policy\/network\/?$/);
    if (pm) {
      const id = decodeURIComponent(pm[1]);
      const sprite = sprites.get(id);
      if (!sprite || sprite.status === "destroyed") return send(404, { error: `no sprite ${id}` });
      if (method === "GET") return send(200, { rules: sprite.netPolicy });
      if (method === "POST") {
        const body = ((await readBody(req)) ?? {}) as { rules?: Array<{ domain: string; action: string }> };
        sprite.netPolicy = body.rules ?? [];
        if (opts.sprites2 && versioned) return send(200, { rules: sprite.netPolicy });
        // 204 with no body — matches every official SDK and wisp (#2719).
        return sendEmpty(204);
      }
      return send(404, { error: `not found: ${method} ${path}` });
    }

    // Services: /v1/sprites/{id}/services[/{svc}[/start|stop|restart|logs]].
    const svcm = path.match(/^\/v1\/sprites\/([^/]+)\/services(?:\/([^/]+)(\/start|\/stop|\/restart|\/logs)?)?\/?$/);
    if (svcm) {
      const id = decodeURIComponent(svcm[1]);
      const svc = svcm[2] ? decodeURIComponent(svcm[2]) : undefined;
      const action = svcm[3];
      const sprite = sprites.get(id);
      if (!sprite || sprite.status === "destroyed") return send(404, { error: `no sprite ${id}` });

      // GET /services — list.
      if (method === "GET" && !svc) return send(200, Object.values(sprite.services));

      // GET /services/{svc}/logs — the tail as NDJSON (#2711).
      if (method === "GET" && svc && action === "/logs") {
        const s = sprite.services[svc];
        if (!s) return send(404, { error: `no service ${svc}` });
        const n = Number(url.searchParams.get("lines"));
        const tail = Number.isFinite(n) && n > 0 ? s.logs.slice(-n) : s.logs;
        return sendNdjson(
          200,
          [...tail.map((data) => ({ type: "stdout", data })), { type: "complete", data: `${svc} log tail` }],
        );
      }

      if (svc && !action) {
        // GET /services/{svc}
        if (method === "GET") {
          const s = sprite.services[svc];
          return s ? send(200, s) : send(404, { error: `no service ${svc}` });
        }
        // PUT /services/{svc} — create-or-update, then start (#2711: real
        // Sprites/spritzer's PUT both defines and starts the service).
        if (method === "PUT") {
          const b = ((await readBody(req)) ?? {}) as Omit<StoredService, "name" | "state" | "logs">;
          const prev = sprite.services[svc];
          const started = new Date().toISOString();
          sprite.services[svc] = {
            name: svc,
            cmd: b.cmd,
            args: b.args,
            env: b.env,
            dir: b.dir,
            needs: b.needs,
            http_port: b.http_port,
            state: { name: svc, pid: 4321, status: "running", started_at: started },
            logs: [...(prev?.logs ?? []), `${svc} started (pid 4321)`],
          };
          return send(200, sprite.services[svc]);
        }
        // DELETE /services/{svc} — idempotent; a 404 means already gone (#2711).
        if (method === "DELETE") {
          if (!(svc in sprite.services)) return send(404, { error: `no service ${svc}` });
          delete sprite.services[svc];
          return send(200, {});
        }
      }

      // POST /services/{svc}/start|stop|restart — NDJSON, flips status.
      if (method === "POST" && svc && (action === "/start" || action === "/stop" || action === "/restart")) {
        const s = sprite.services[svc];
        if (!s) return send(404, { error: `no service ${svc}` });
        const stopped = action === "/stop";
        s.state = { name: svc, pid: stopped ? 0 : 4321, status: stopped ? "stopped" : "running", started_at: new Date().toISOString() };
        s.logs.push(`${svc} ${stopped ? "stopping" : "started"}`);
        return sendNdjson(200, [
          { type: stopped ? "stopping" : "started", data: `${svc} ${stopped ? "stopping" : "started"}` },
          { type: "complete", data: `${svc} ${action.slice(1)} complete` },
        ]);
      }
      return send(404, { error: `not found: ${method} ${path}` });
    }

    // The sprite URL proxy: /s/{id}[/...] (#2711). Real spritzer routes this to
    // whatever listens on the `http_port` service's port; the fake has no real
    // process, so it answers 200 when such a service is `running` and 503
    // ("nothing is answering", matching spritzer's real error) otherwise —
    // enough for `spriteUrl`'s wait-for-200 and the stop/start round trip.
    const sm = path.match(/^\/s\/([^/]+)(?:\/.*)?$/);
    if (sm) {
      const id = decodeURIComponent(sm[1]);
      const sprite = sprites.get(id);
      if (!sprite || sprite.status === "destroyed") return send(404, { error: `no sprite ${id}` });
      const serving = Object.values(sprite.services).find((s) => s.http_port !== undefined && s.state.status === "running");
      if (serving) return send(200, { ok: true, service: serving.name });
      res.writeHead(503, { "content-type": "application/json", "retry-after": "2" });
      res.end(JSON.stringify({ error: `sprite ${id}: nothing is answering on its url port` }));
      return;
    }

    // Filesystem API: /v1/sprites/{id}/fs/{read|write|list|delete}. read/write
    // move raw bytes; list/delete use query params + JSON/empty responses.
    const fsm = path.match(/^\/v1\/sprites\/([^/]+)\/fs\/(read|write|list|delete)\/?$/);
    if (fsm) {
      const id = decodeURIComponent(fsm[1]);
      const op = fsm[2];
      const sprite = sprites.get(id);
      if (!sprite || sprite.status === "destroyed") return send(404, { error: `no sprite ${id}` });
      const p = url.searchParams.get("path") ?? "";
      if (!p) return send(400, { error: "path is required" });
      const sendRaw = (status: number, body: string): void => {
        res.writeHead(status, { "content-type": "application/octet-stream" });
        res.end(body);
      };

      if (method === "PUT" && op === "write") {
        sprite.fs[p] = await readRawBody(req);
        return send(200, {});
      }
      if (method === "GET" && op === "read") {
        const content = sprite.fs[p];
        if (content === undefined) return send(404, { error: `no file ${p}` });
        return sendRaw(200, content);
      }
      if (method === "GET" && op === "list") {
        return send(200, fakeListDir(sprite.fs, p));
      }
      if (method === "DELETE" && op === "delete") {
        const recursive = url.searchParams.get("recursive") === "true";
        if (recursive) {
          const prefix = p.replace(/\/+$/, "");
          let removed = 0;
          for (const key of Object.keys(sprite.fs)) {
            if (key === prefix || key.startsWith(prefix + "/")) {
              delete sprite.fs[key];
              removed += 1;
            }
          }
          return removed > 0 ? send(200, {}) : send(404, { error: `no path ${p}` });
        }
        if (!(p in sprite.fs)) return send(404, { error: `no file ${p}` });
        delete sprite.fs[p];
        return send(200, {});
      }
      return send(404, { error: `not found: ${method} ${path}` });
    }

    const m = path.match(/^\/v1\/sprites\/([^/]+)(\/checkpoint|\/checkpoints(?:\/([^/]+)(\/restore)?)?)?\/?$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const sub = m[2];
      const cpId = m[3] ? decodeURIComponent(m[3]) : undefined;
      const isRestore = Boolean(m[4]);
      const sprite = sprites.get(id);
      if (!sprite || sprite.status === "destroyed") return send(404, { error: `no sprite ${id}` });

      // POST /v1/sprites/{id}/checkpoint — snapshot fs under a new version id.
      if (method === "POST" && sub === "/checkpoint") {
        const body = ((await readBody(req)) ?? {}) as { comment?: string };
        sprite.version += 1;
        const cp: StoredCheckpoint = {
          id: `v${sprite.version}`,
          comment: body.comment ?? "",
          create_time: new Date().toISOString(),
          is_auto: false,
          fs: copyFs(sprite.fs),
        };
        sprite.checkpoints.push(cp);
        // Mirror real Sprites: `{type, data}` progress lines carrying the
        // version id in the message text, not a structured field.
        return sendNdjson(200, [
          { type: "info", data: "Creating checkpoint..." },
          { type: "info", data: "Checkpoint created successfully" },
          { type: "info", data: `  ID: ${cp.id}` },
          { type: "complete", data: `Checkpoint ${cp.id} created successfully` },
        ]);
      }

      // GET /v1/sprites/{id}/checkpoints — bare array (auto excluded).
      if (method === "GET" && sub === "/checkpoints" && !cpId) {
        return send(
          200,
          sprite.checkpoints
            .filter((c) => !c.is_auto)
            .map((c) => ({ id: c.id, comment: c.comment, create_time: c.create_time, is_auto: c.is_auto })),
        );
      }

      // GET /v1/sprites/{id}/checkpoints/{cp} — a single checkpoint.
      if (method === "GET" && cpId && !isRestore) {
        const cp = sprite.checkpoints.find((c) => c.id === cpId);
        if (!cp) return send(404, { error: `no checkpoint ${cpId} for sprite ${id}` });
        return send(200, { id: cp.id, comment: cp.comment, create_time: cp.create_time });
      }

      // POST /v1/sprites/{id}/checkpoints/{cp}/restore — replace fs with the snapshot.
      if (method === "POST" && cpId && isRestore) {
        const cp = sprite.checkpoints.find((c) => c.id === cpId);
        if (!cp) return send(404, { error: `no checkpoint ${cpId} for sprite ${id}` });
        sprite.fs = copyFs(cp.fs);
        sprite.status = "running";
        return sendNdjson(200, [
          { type: "info", data: `Restoring checkpoint ${cpId}...` },
          { type: "complete", data: `Checkpoint ${cpId} restored successfully` },
        ]);
      }

      // DELETE /v1/sprites/{id}
      if (method === "DELETE" && !sub) {
        sprite.status = "destroyed";
        return send(200, {});
      }

      // GET /v1/sprites/{id} — inspection (fs + checkpoint ids + config), used by tests/verify.
      if (method === "GET" && !sub) {
        return send(200, {
          id: sprite.id,
          status: sprite.status,
          url: sprite.url,
          backend,
          fs: sprite.fs,
          checkpoints: sprite.checkpoints.map((c) => c.id),
          netPolicy: sprite.netPolicy,
          services: sprite.services,
          tasks: sprite.tasks,
        });
      }
    }

    return send(404, { error: `not found: ${method} ${path}` });
  }

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        requests,
        close: () =>
          new Promise<void>((res, rej) => {
            wss.close();
            server.close((err) => (err ? rej(err) : res()));
          }),
      });
    });
  });
}
