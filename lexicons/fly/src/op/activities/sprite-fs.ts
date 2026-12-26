/**
 * Sprite filesystem activities (#848) — imperative file-I/O primitives over the
 * Sprites filesystem API (`/v1/sprites/{id}/fs/*`). Same category as the
 * lifecycle activities in `sprites.ts`: runtime-orchestration primitives, no
 * desired state. They let an Op stage an input file into a sprite and read a
 * result out without shelling it through `spriteExec` + `cat`/`tee`.
 *
 * read/write move raw file bytes in the body (not JSON), so these use a small
 * raw HTTP client (`SpritesRawHttp`) rather than the JSON `SpritesHttp` the
 * lifecycle activities use; path/mode/mkdir/recursive ride as query params.
 * Endpoint + bearer resolution go through `sprites.ts`'s shared resolvers
 * (`resolveSpritesEndpoint`/`resolveSpritesToken`) — an explicit `endpoint` /
 * `token` wins, then `SPRITES_BASE_URL`/`SPRITES_API_URL`, then
 * `SPRITES_API_TOKEN`/its `SPRITE_TOKEN` alias (#2711, #2765: this module
 * used to read `SPRITES_API_TOKEN` directly, missing the alias the other
 * Sprites activities honor).
 *
 * Sprites 2 has `fs/write` and none of the other file calls (#5721). Read, list
 * and remove call the endpoint first and, on the 409 that says Sprites 2 lacks
 * it, run a command in the sprite instead. With
 * `SPRITES_API_VERSION=2026-12-01` they run the command straight away. The
 * earlier API keeps its endpoints rather than exec for everything: they tell a
 * missing file from an empty one on every server, including an emulator whose
 * exec is a scripted interpreter.
 */

import { resolveSpritesEndpoint, runSpriteCommand, spritesRequestHeaders, type SpriteExecResult } from "./sprites";
import { SPRITES_2_API_VERSION, isUnsupportedOnSprites2, resolveSpritesApiVersion } from "./sprites-api-version";
import { logProgress } from "./progress";

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// ── Pure URL builders (unit-testable) ──────────────────────────────────────────

/**
 * Build a `/v1/sprites/{id}/fs/{op}?...` URL. `params` values that are undefined
 * or empty are dropped so the query only carries what the caller set. Pure.
 */
export function spriteFsUrl(
  base: string,
  id: string,
  op: "read" | "write" | "list" | "delete",
  params: Record<string, string | boolean | undefined>,
): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "") continue;
    q.set(k, typeof v === "boolean" ? String(v) : v);
  }
  const qs = q.toString();
  return `${base}/v1/sprites/${encodeURIComponent(id)}/fs/${op}${qs ? `?${qs}` : ""}`;
}

// ── Raw HTTP client (raw string bodies, mirrors defaultSpritesHttp) ─────────────

/**
 * Injectable raw HTTP client — like `SpritesHttp` but the body is sent verbatim
 * (a file's bytes as a string), not JSON-encoded, and the response `text` is the
 * raw body. Tests inject a fake; the default hits `fetch`.
 */
export type SpritesRawHttp = (
  method: string,
  url: string,
  body?: string,
  headers?: Record<string, string>,
  signal?: AbortSignal,
) => Promise<{ status: number; text: string }>;

/**
 * Default `fetch`-based raw client. Sends the body as-is with an
 * `application/octet-stream` content-type, the API version (#5721), and
 * `Authorization: Bearer <token>` when a token is set (real Sprites); the fake ignores the token. The token
 * resolves through `resolveSpritesToken` at call time — `SPRITES_API_TOKEN`,
 * then its `SPRITE_TOKEN` alias (#2711, #2765) — the same resolver
 * `sprites.ts`'s `defaultSpritesHttp` uses, so every fs activity
 * (`spriteWriteFile`, `spriteReadFile`, `spriteListDir`, `spriteRemove`)
 * authenticates the same way the lifecycle activities do. `fetchImpl` is
 * injectable.
 */
export function defaultSpritesRawHttp(token?: string, fetchImpl: typeof fetch = fetch): SpritesRawHttp {
  return async (method, url, body, headers, signal) => {
    const h = spritesRequestHeaders(url, token, headers);
    if (body !== undefined) h["content-type"] = "application/octet-stream";
    const res = await fetchImpl(url, {
      method,
      headers: Object.keys(h).length ? h : undefined,
      body,
      signal,
    });
    return { status: res.status, text: await res.text() };
  };
}

// ── Activity contracts ──────────────────────────────────────────────────────────

export interface SpriteWriteFileArgs {
  /** Target sprite id (the `name` passed to `spriteCreate`). */
  id: string;
  /** Absolute path (or relative to `workingDir`) to write. */
  path: string;
  /** File contents. */
  content: string;
  /** Octal file mode, e.g. `"0644"`. */
  mode?: string;
  /** Create missing parent directories. */
  mkdir?: boolean;
  /** Base directory for a relative `path`. */
  workingDir?: string;
  endpoint?: string;
  token?: string;
}

export interface SpriteReadFileArgs {
  id: string;
  path: string;
  workingDir?: string;
  endpoint?: string;
  token?: string;
}

export interface SpriteReadFileResult {
  content: string;
}

export interface SpriteListDirArgs {
  id: string;
  path: string;
  workingDir?: string;
  endpoint?: string;
  token?: string;
}

/** One directory entry. `type` is `file` or `dir`. */
export interface SpriteDirEntry {
  name: string;
  type: "file" | "dir";
  size?: number;
}

export interface SpriteRemoveArgs {
  id: string;
  path: string;
  /** Remove a directory and its contents. */
  recursive?: boolean;
  /** Perform the delete as root. */
  asRoot?: boolean;
  workingDir?: string;
  endpoint?: string;
  token?: string;
}

// ── File work through exec, for Sprites 2 (#5721) ──────────────────────────────

/**
 * The path as a command argument: resolved against `workingDir`, and with `./`
 * in front of a relative path that starts with `-`, so no command takes it for
 * an option. Pure.
 */
export function execPath(path: string, workingDir?: string): string {
  const full = workingDir && !path.startsWith("/") ? `${workingDir.replace(/\/+$/, "")}/${path}` : path;
  return full.startsWith("-") ? `./${full}` : full;
}

/**
 * Prints one `<dir|file> TAB <size> TAB <name> NUL` record per entry of `$1`,
 * dotfiles included. NUL ends a record because a name can hold a newline. Plain
 * `sh` and `stat -c`, so it also runs on an image without GNU find.
 */
const LIST_SCRIPT = [
  'cd -- "$1" || exit 2',
  "for f in * .[!.]* ..?*; do",
  '[ -e "$f" ] || [ -L "$f" ] || continue',
  'if [ -d "$f" ]; then printf "dir\\t\\t%s\\0" "$f"',
  'else printf "file\\t%s\\t%s\\0" "$(stat -c %s -- "$f")" "$f"; fi',
  "done",
].join("\n");

/** The argv that lists a directory, for {@link parseListing}. Pure. */
export function listArgv(path: string): string[] {
  return ["sh", "-c", LIST_SCRIPT, "sh", path];
}

/** Parse the output of {@link listArgv}. Throws on output that is not a listing. Pure. */
export function parseListing(stdout: string): SpriteDirEntry[] {
  if (stdout === "") return [];
  const records = stdout.split("\0");
  if (records.pop() !== "") throw new Error("the listing command's output is not a listing");
  return records.map((record) => {
    const m = record.match(/^(dir|file)\t(\d*)\t([\s\S]+)$/);
    if (!m) throw new Error("the listing command's output is not a listing");
    return { name: m[3], type: m[1] as "dir" | "file", ...(m[2] !== "" ? { size: Number(m[2]) } : {}) };
  });
}

/** The argv that removes a path; as root it uses `sudo` unless the command already runs as root. Pure. */
export function removeArgv(path: string, opts: { recursive?: boolean; asRoot?: boolean } = {}): string[] {
  const rm = ["rm", opts.recursive ? "-rf" : "-f", path];
  if (!opts.asRoot) return rm;
  return ["sh", "-c", 'if [ "$(id -u)" = 0 ]; then exec "$@"; else exec sudo -n "$@"; fi', "sh", ...rm];
}

interface FileCallArgs {
  id: string;
  endpoint?: string;
  token?: string;
}

/** Run one of the commands above. `LC_ALL=C` keeps its error text in English, which {@link spriteReadFile} reads. */
const runFileCommand = (args: FileCallArgs, argv: string[], signal?: AbortSignal): Promise<SpriteExecResult> =>
  runSpriteCommand({ id: args.id, argv, env: { LC_ALL: "C" }, endpoint: args.endpoint, token: args.token }, signal);

/**
 * Call a file endpoint Sprites 2 dropped. `undefined` means use exec: the
 * configured version is Sprites 2, or the server answered that it lacks the call.
 */
async function callFileEndpoint(
  http: SpritesRawHttp,
  method: string,
  url: string,
  signal?: AbortSignal,
): Promise<{ status: number; text: string } | undefined> {
  if (resolveSpritesApiVersion() === SPRITES_2_API_VERSION) return undefined;
  const res = await http(method, url, undefined, undefined, signal);
  return isUnsupportedOnSprites2(res) ? undefined : res;
}

const commandError = (r: SpriteExecResult): string => `exit ${r.exitCode}: ${(r.stderr || r.stdout).trim()}`;

// ── Activities (ActivityFn: (args, signal?) => Promise<unknown>) ──────────────

/** Write a file into the sprite. `PUT /v1/sprites/{id}/fs/write` with raw body. */
export async function spriteWriteFile(
  args: SpriteWriteFileArgs,
  signal?: AbortSignal,
  http: SpritesRawHttp = defaultSpritesRawHttp(args.token),
): Promise<Record<string, never>> {
  const base = resolveSpritesEndpoint(args);
  const url = spriteFsUrl(base, args.id, "write", {
    path: args.path,
    mode: args.mode,
    mkdir: args.mkdir,
    workingDir: args.workingDir,
  });
  const res = await http("PUT", url, args.content, undefined, signal);
  if (res.status >= 300) {
    throw new Error(`sprite ${args.id} write ${args.path} failed (${res.status}): ${res.text}`);
  }
  logProgress(`wrote: sprite/${args.id}:${args.path} (${args.content.length}b)`);
  return {};
}

/** Read a file from the sprite. `GET /v1/sprites/{id}/fs/read` → raw body; `cat` through exec on Sprites 2. */
export async function spriteReadFile(
  args: SpriteReadFileArgs,
  signal?: AbortSignal,
  http: SpritesRawHttp = defaultSpritesRawHttp(args.token),
): Promise<SpriteReadFileResult> {
  const base = resolveSpritesEndpoint(args);
  const url = spriteFsUrl(base, args.id, "read", { path: args.path, workingDir: args.workingDir });
  const res = await callFileEndpoint(http, "GET", url, signal);
  if (!res) {
    const out = await runFileCommand(args, ["cat", execPath(args.path, args.workingDir)], signal);
    if (out.exitCode === 0) return { content: out.stdout };
    if (/No such file or directory/.test(out.stderr)) throw new Error(`sprite ${args.id} read ${args.path}: not found`);
    throw new Error(`sprite ${args.id} read ${args.path} failed (${commandError(out)})`);
  }
  if (res.status === 404) throw new Error(`sprite ${args.id} read ${args.path}: not found`);
  if (res.status >= 300) throw new Error(`sprite ${args.id} read ${args.path} failed (${res.status}): ${res.text}`);
  return { content: res.text };
}

/** List a directory in the sprite. `GET /v1/sprites/{id}/fs/list` → entry array; a shell listing through exec on Sprites 2. */
export async function spriteListDir(
  args: SpriteListDirArgs,
  signal?: AbortSignal,
  http: SpritesRawHttp = defaultSpritesRawHttp(args.token),
): Promise<SpriteDirEntry[]> {
  const base = resolveSpritesEndpoint(args);
  const url = spriteFsUrl(base, args.id, "list", { path: args.path, workingDir: args.workingDir });
  const res = await callFileEndpoint(http, "GET", url, signal);
  if (!res) {
    const out = await runFileCommand(args, listArgv(execPath(args.path, args.workingDir)), signal);
    if (out.exitCode !== 0) throw new Error(`sprite ${args.id} list ${args.path} failed (${commandError(out)})`);
    try {
      return parseListing(out.stdout);
    } catch (err) {
      throw new Error(`sprite ${args.id} list ${args.path} failed: ${(err as Error).message}`);
    }
  }
  if (res.status >= 300) throw new Error(`sprite ${args.id} list ${args.path} failed (${res.status}): ${res.text}`);
  const parsed = safeJson(res.text);
  // Accept a bare array or a `{ entries: [...] }` envelope.
  if (Array.isArray(parsed)) return parsed as SpriteDirEntry[];
  const entries = (parsed as { entries?: unknown } | undefined)?.entries;
  return Array.isArray(entries) ? (entries as SpriteDirEntry[]) : [];
}

/**
 * Remove a path in the sprite. `DELETE /v1/sprites/{id}/fs/delete`, or `rm`
 * through exec on Sprites 2. Idempotent:
 * a 404 (already gone) is a no-op, matching `rm -f` and the destroy activity.
 */
export async function spriteRemove(
  args: SpriteRemoveArgs,
  signal?: AbortSignal,
  http: SpritesRawHttp = defaultSpritesRawHttp(args.token),
): Promise<Record<string, never>> {
  const base = resolveSpritesEndpoint(args);
  const url = spriteFsUrl(base, args.id, "delete", {
    path: args.path,
    recursive: args.recursive,
    asRoot: args.asRoot,
    workingDir: args.workingDir,
  });
  const res = await callFileEndpoint(http, "DELETE", url, signal);
  if (!res) {
    const out = await runFileCommand(args, removeArgv(execPath(args.path, args.workingDir), args), signal);
    if (out.exitCode !== 0) throw new Error(`sprite ${args.id} remove ${args.path} failed (${commandError(out)})`);
  } else if (res.status >= 300 && res.status !== 404) {
    throw new Error(`sprite ${args.id} remove ${args.path} failed (${res.status}): ${res.text}`);
  }
  logProgress(`removed: sprite/${args.id}:${args.path}`);
  return {};
}
