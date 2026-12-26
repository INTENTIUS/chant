/**
 * fly (Machines API / "flaps") native applier — #739.
 *
 * Peer of `gcpApply` (#706): a direct-REST applier that does its own diff,
 * owned-only prune, and mutation waiting. GCP has no server-side declarative
 * apply, and neither does flaps, so this loop is hand-rolled — GET-then-
 * create/update per resource, poll `/wait` after each mutation, and prune only
 * what chant owns. Unlike GCP's long-running operations, flaps gates mutations
 * behind machine leases (a nonce echoed in the `fly-machine-lease-nonce`
 * header), so the tricky paths here are the lease-conflict retry and waiting on
 * the correct new `instance_id` after an update.
 *
 * Input is the #738 serializer's output: a JSON object keyed by entity name,
 * each value a single flaps create request `{ endpoint, method, body }` (app →
 * `/v1/apps`, machine → `/v1/apps/{app}/machines`). A machine endpoint may carry
 * a literal `{app}` placeholder when the stack declares more than one app; it is
 * resolved from the owning app at apply time.
 *
 * D1: direct REST, no flyctl, no state file. D2: owned-only prune via the
 * `managed-by: chant` machine metadata. D3: endpoint override via
 * `FLY_FLAPS_BASE_URL` (or an explicit `endpoint` arg), so the same code points
 * at real Fly or at mudflaps (`:4280`).
 */

import { readFileSync } from "node:fs";
import { sleep } from "@intentius/chant/op";
import { hasOwnershipMarker } from "@intentius/chant/ownership";
import { FLY_METADATA_OWNERSHIP_KEYS } from "../../ownership";
import { isVolumeId } from "../../volume-id";
import { logProgress } from "./progress";

export { isVolumeId } from "../../volume-id";
import {
  applyResult,
  type ApplyResult,
  type AppliedResource,
  type PrunedResource,
} from "@intentius/chant/apply";

/** Default flaps host when neither an `endpoint` arg nor `FLY_FLAPS_BASE_URL` is set. */
export const DEFAULT_FLAPS_BASE_URL = "https://api.machines.dev";

/** Header carrying a lease nonce on a mutating request, matching fly-go/flaps. */
export const LEASE_NONCE_HEADER = "fly-machine-lease-nonce";

/** One flaps REST call as emitted by the #738 serializer. */
export interface FlapsRequest {
  endpoint: string;
  method: string;
  body: Record<string, unknown>;
  /**
   * D7: apply-only resources (Secrets) are POSTed but never read back for a
   * diff — flaps returns only a digest, never the value. `flyApply` always
   * POSTs these and excludes them from any drift/diff.
   */
  applyOnly?: boolean;
  /**
   * A Secret declared without a value: set outside chant. `flyApply` never
   * POSTs it; it checks the app has the secret and fails naming it if not.
   */
  mustExist?: boolean;
}

// Progress lines go to stderr (#2516); the helper is shared with the Sprites activities.
export { logProgress } from "./progress";

/** The serializer's whole output: entity name → flaps create request. */
export type FlyPlan = Record<string, FlapsRequest>;

/** The subset of a live flaps machine the applier reads back. */
export interface FlapsMachine {
  id: string;
  name: string;
  state: string;
  instance_id: string;
  region?: string;
  config?: { metadata?: Record<string, string> } & Record<string, unknown>;
  /** When flaps last changed the Machine, by its own clock (RFC 3339). */
  updated_at?: string;
  /** The status of each of the Machine's Fly checks, as the Machines API reports them (#4719). */
  checks?: FlapsCheckStatus[];
}

/** One of a Machine's Fly checks as the Machines API reports it: `passing`, `warning` or `critical`. */
export interface FlapsCheckStatus {
  name: string;
  status: string;
  output?: string;
  updated_at?: string;
}

/** One Machine {@link flyApply} has just created, updated or left alone. */
export interface AppliedMachine {
  app: string;
  /** The plan entity that declares it. */
  entity: string;
  name: string;
  id: string;
  action: "created" | "updated" | "noop";
  /** True when it was left unstarted (a scheduled Machine, #4696). */
  unlaunched: boolean;
  /** The Machine's `updated_at` as the create or update call answered it, when it changed and flaps gave one. */
  updatedAt?: string;
}

// ── Pure helpers (unit-testable without http) ─────────────────────────────────

/**
 * Resolve the flaps base URL (D3): an explicit `endpoint` arg wins, then the
 * `FLY_FLAPS_BASE_URL` env, then the real-Fly default. The trailing slash is
 * stripped so `${base}/v1/...` never doubles up. Pure.
 */
export function resolveEndpoint(
  args: { endpoint?: string } = {},
  env: NodeJS.ProcessEnv = process.env,
): string {
  const base = args.endpoint || env.FLY_FLAPS_BASE_URL || DEFAULT_FLAPS_BASE_URL;
  return base.replace(/\/$/, "");
}

/** Parse the serializer's JSON output into a plan. Pure. */
export function parsePlan(content: string): FlyPlan {
  return JSON.parse(content) as FlyPlan;
}

/** True when a request creates an App (`POST /v1/apps`). Pure. */
export function isAppRequest(req: FlapsRequest): boolean {
  return /^\/v1\/apps\/?$/.test(req.endpoint);
}

/** True when a request creates a Machine (`.../machines`). Pure. */
export function isMachineRequest(req: FlapsRequest): boolean {
  return /^\/v1\/apps\/[^/]+\/machines\/?$/.test(req.endpoint);
}

/** The app segment of a machine endpoint, or the literal `{app}` placeholder. Pure. */
export function machineAppSegment(endpoint: string): string {
  const m = endpoint.match(/^\/v1\/apps\/([^/]+)\/machines\/?$/);
  if (!m) throw new Error(`not a machine endpoint: ${endpoint}`);
  return decodeURIComponent(m[1]);
}

/** True when a request creates a Volume (`.../volumes`). Pure. */
export function isVolumeRequest(req: FlapsRequest): boolean {
  return /^\/v1\/apps\/[^/]+\/volumes\/?$/.test(req.endpoint);
}

/** True when a request assigns an IP (`.../ip_assignments`). Pure. */
export function isIpRequest(req: FlapsRequest): boolean {
  return /^\/v1\/apps\/[^/]+\/ip_assignments\/?$/.test(req.endpoint);
}

/**
 * True when a request creates a Certificate: `.../certificates/acme`, or the
 * bare `.../certificates` that plans built before #3114 carry. Both apply the
 * same way, through {@link applyCert}. Pure.
 */
export function isCertRequest(req: FlapsRequest): boolean {
  return /^\/v1\/apps\/[^/]+\/certificates(\/acme)?\/?$/.test(req.endpoint);
}

/** True when a request sets a Secret (`.../secrets/{name}`). Pure. */
export function isSecretRequest(req: FlapsRequest): boolean {
  return /^\/v1\/apps\/[^/]+\/secrets\/[^/]+\/?$/.test(req.endpoint);
}

/**
 * The app segment of any app-scoped resource endpoint (volumes, ip_assignments,
 * certificates, secrets), or the literal `{app}` placeholder. Pure.
 */
export function resourceAppSegment(endpoint: string): string {
  const m = endpoint.match(/^\/v1\/apps\/([^/]+)\//);
  if (!m) throw new Error(`not an app-scoped endpoint: ${endpoint}`);
  return decodeURIComponent(m[1]);
}

/** The secret name segment of a `.../secrets/{name}` endpoint. Pure. */
export function secretNameSegment(endpoint: string): string {
  const m = endpoint.match(/^\/v1\/apps\/[^/]+\/secrets\/([^/]+)\/?$/);
  if (!m) throw new Error(`not a secret endpoint: ${endpoint}`);
  return decodeURIComponent(m[1]);
}

/**
 * Resolve a machine's owning app: the endpoint segment as-is, unless it is the
 * `{app}` placeholder the serializer leaves when it can't decide — then fall
 * back to the stack's sole app. Throws when neither settles it. Pure.
 */
export function resolveApp(segment: string, soleApp: string | undefined): string {
  if (segment !== "{app}") return segment;
  if (soleApp) return soleApp;
  throw new Error("machine endpoint has an unresolved {app} placeholder and the stack declares no single app");
}

/** The `app_name` an app request creates. Pure. */
export function appNameFromRequest(req: FlapsRequest): string {
  const name = req.body.app_name;
  if (typeof name !== "string" || !name) throw new Error("app request has no app_name");
  return name;
}

/**
 * True when a machine's live metadata carries chant's ownership marker (D2).
 * Pure. Reads the key convention the fly lexicon declares via the #686 seam
 * (`FLY_METADATA_OWNERSHIP_KEYS`) through core's `hasOwnershipMarker`, so the
 * prune filter and the serializer's stamp can never drift apart — the marker
 * key lives in exactly one place.
 */
export function isChantOwned(metadata: Record<string, string> | null | undefined): boolean {
  return hasOwnershipMarker(metadata ?? undefined, FLY_METADATA_OWNERSHIP_KEYS);
}

/** The `autostop` strings the Machines API reads back as booleans. `"suspend"` reads back as it was sent. */
const AUTOSTOP_READ_BACK: Record<string, boolean> = { off: false, stop: true };

/**
 * A Machine config in the form the Machines API reads it back: each service's
 * `autostop` of `"off"` or `"stop"` as `false` or `true`. Anything else is
 * returned as it is. Pure.
 */
export function asReadBack<T>(config: T): T {
  const services = (config as { services?: unknown } | null | undefined)?.services;
  if (!Array.isArray(services)) return config;
  return {
    ...config,
    services: services.map((service) => {
      const autostop = (service as { autostop?: unknown } | null)?.autostop;
      return autostop === "off" || autostop === "stop" ? { ...service, autostop: AUTOSTOP_READ_BACK[autostop] } : service;
    }),
  };
}

/**
 * Structural equality over two config values, order-insensitive. Two Machine
 * configs that read back the same ({@link asReadBack}) are equal, so a declared
 * `autostop: "stop"` matches a live `true`. Pure.
 */
export function configEqual(a: unknown, b: unknown): boolean {
  return canonical(asReadBack(a)) === canonical(asReadBack(b));
}

function canonical(v: unknown): string {
  return JSON.stringify(sortKeys(v));
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      out[k] = sortKeys((v as Record<string, unknown>)[k]);
    }
    return out;
  }
  return v;
}

/**
 * The lease-conflict retry decision. A 409 whose body mentions a lease is a
 * stale/lost nonce (the `lease_currently_held` acquire envelope, or the "machine
 * is leased" gate on a mutation) — the caller should re-acquire and retry once.
 * A 409 that is not lease-shaped (e.g. "app already exists") is not retried. Pure.
 */
export function isLeaseConflict(status: number, text: string): boolean {
  return status === 409 && /lease/i.test(text);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Pull the nonce out of a lease-acquire success envelope. */
function parseNonce(text: string): string | undefined {
  const body = parseJson(text) as { data?: { nonce?: string } } | undefined;
  return body?.data?.nonce;
}

function parseMachine(text: string): FlapsMachine {
  const m = parseJson(text) as FlapsMachine | undefined;
  if (!m?.id) throw new Error(`unexpected machine response: ${text}`);
  return m;
}

// ── URL builders ──────────────────────────────────────────────────────────────

const appsUrl = (base: string): string => `${base}/v1/apps`;
const appUrl = (base: string, app: string): string => `${appsUrl(base)}/${encodeURIComponent(app)}`;
const machinesUrl = (base: string, app: string): string => `${appUrl(base, app)}/machines`;
const machineUrl = (base: string, app: string, id: string): string =>
  `${machinesUrl(base, app)}/${encodeURIComponent(id)}`;
const leaseUrl = (base: string, app: string, id: string): string => `${machineUrl(base, app, id)}/lease`;

const volumesUrl = (base: string, app: string): string => `${appUrl(base, app)}/volumes`;
const volumeUrl = (base: string, app: string, id: string): string =>
  `${volumesUrl(base, app)}/${encodeURIComponent(id)}`;
const ipsUrl = (base: string, app: string): string => `${appUrl(base, app)}/ip_assignments`;
const ipUrl = (base: string, app: string, ip: string): string => `${ipsUrl(base, app)}/${encodeURIComponent(ip)}`;
const certsUrl = (base: string, app: string): string => `${appUrl(base, app)}/certificates`;
const certUrl = (base: string, app: string, hostname: string): string =>
  `${certsUrl(base, app)}/${encodeURIComponent(hostname)}`;
// Certificates are listed at `.../certificates` but created at `.../acme`:
// flaps has no POST on the list path and answers one with 404 (#3114).
const acmeCertUrl = (base: string, app: string): string => `${certsUrl(base, app)}/acme`;
const secretsUrl = (base: string, app: string): string => `${appUrl(base, app)}/secrets`;
const secretUrl = (base: string, app: string, secretName: string): string =>
  `${secretsUrl(base, app)}/${encodeURIComponent(secretName)}`;

function waitUrl(base: string, app: string, id: string, state: string, version: string, timeoutSecs: number): string {
  const q = new URLSearchParams({ state, timeout: String(timeoutSecs) });
  if (version) q.set("version", version);
  return `${machineUrl(base, app, id)}/wait?${q.toString()}`;
}

// ── HTTP ───────────────────────────────────────────────────────────────────────

/**
 * Injectable HTTP client — mirrors gcp-apply's `GcpHttp`, extended with a
 * per-call `headers` map so the applier can carry the `fly-machine-lease-nonce`
 * header on a mutation (and so tests can assert it). Tests inject a fake; the
 * default hits `fetch`.
 */
export type FlyHttp = (
  method: string,
  url: string,
  body?: unknown,
  headers?: Record<string, string>,
  signal?: AbortSignal,
) => Promise<{ status: number; text: string }>;

/**
 * Default `fetch`-based client. Sends `Authorization: Bearer <token>` when a
 * token is set (real Fly); mudflaps ignores it. The token defaults to
 * `FLY_API_TOKEN` at call time.
 */
export function defaultFlyHttp(token?: string): FlyHttp {
  return async (method, url, body, headers, signal) => {
    const h: Record<string, string> = { ...headers };
    if (body !== undefined) h["content-type"] = "application/json";
    const tok = token ?? process.env.FLY_API_TOKEN;
    if (tok) h["authorization"] = `Bearer ${tok}`;
    const res = await fetch(url, {
      method,
      headers: Object.keys(h).length ? h : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    return { status: res.status, text: await res.text() };
  };
}

/** Wait-loop tuning. Defaults suit real flaps; tests shrink the interval. */
export interface WaitOpts {
  /** Server-side long-poll cap per request (clamped to 60s by flaps). */
  timeoutSecs?: number;
  /** Delay between re-polls after a non-terminal response. */
  intervalMs?: number;
  /** Overall client deadline across re-polls. */
  deadlineMs?: number;
}

export interface ApplyCtx {
  base: string;
}

// ── Leases (the crown-jewel path) ────────────────────────────────────────────

/**
 * Acquire a lease, retrying once on a lease-conflict 409. The retry is what
 * lets a stale/lost hold clear (the prior lease expired or was released) before
 * the mutation goes out with a fresh nonce. Returns the nonce.
 */
export async function acquireLease(
  ctx: ApplyCtx,
  app: string,
  id: string,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<string> {
  const url = leaseUrl(ctx.base, app, id);
  const body = { ttl: 60, description: "chant apply" };
  let res = await http("POST", url, body, undefined, signal);
  if (isLeaseConflict(res.status, res.text)) {
    res = await http("POST", url, body, undefined, signal);
  }
  if (res.status >= 300) {
    throw new Error(`lease acquire failed for ${app}/${id} (${res.status}): ${res.text}`);
  }
  const nonce = parseNonce(res.text);
  if (!nonce) throw new Error(`lease acquire returned no nonce for ${app}/${id}: ${res.text}`);
  return nonce;
}

/** Best-effort lease release. A cleared lease (post-destroy) 404s — ignored. */
export async function releaseLease(
  ctx: ApplyCtx,
  app: string,
  id: string,
  nonce: string,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await http("DELETE", leaseUrl(ctx.base, app, id), undefined, { [LEASE_NONCE_HEADER]: nonce }, signal);
  } catch {
    // Release is best-effort; a leaked lease expires on its TTL.
  }
}

/**
 * Run a lease-gated mutation: acquire → mutate (nonce in the header) → release.
 * On a lease-conflict 409 from the mutation (a stale/lost nonce), re-acquire a
 * fresh nonce and retry the mutation once. `mutate` receives the nonce so the
 * caller can put it in the header; it returns the raw response. Returns the
 * final mutation response.
 */
export async function withLease(
  ctx: ApplyCtx,
  app: string,
  id: string,
  http: FlyHttp,
  signal: AbortSignal | undefined,
  mutate: (nonce: string) => Promise<{ status: number; text: string }>,
): Promise<{ status: number; text: string }> {
  let nonce = await acquireLease(ctx, app, id, http, signal);
  try {
    let res = await mutate(nonce);
    if (isLeaseConflict(res.status, res.text)) {
      nonce = await acquireLease(ctx, app, id, http, signal);
      res = await mutate(nonce);
    }
    return res;
  } finally {
    await releaseLease(ctx, app, id, nonce, http, signal);
  }
}

// ── Wait ───────────────────────────────────────────────────────────────────────

/**
 * Poll `GET .../wait` until the machine reaches `state` at the given `version`
 * (its new `instance_id`). flaps clamps its own timeout to 60s and answers 408
 * on expiry, so the client re-polls until its own deadline. A destroyed+reaped
 * machine satisfies a `state=destroyed` wait (flaps returns `ok` on the missing
 * machine). `http` and the interval are injectable so tests avoid real waits.
 */
export async function waitForMachine(
  ctx: ApplyCtx,
  app: string,
  id: string,
  version: string,
  http: FlyHttp,
  signal?: AbortSignal,
  opts: WaitOpts & { state?: string } = {},
): Promise<void> {
  const state = opts.state ?? "started";
  const timeoutSecs = opts.timeoutSecs ?? 60;
  const interval = opts.intervalMs ?? 1_000;
  const deadline = Date.now() + (opts.deadlineMs ?? 300_000);
  const url = waitUrl(ctx.base, app, id, state, version, timeoutSecs);

  let attempt = 0;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("waitForMachine aborted");
    attempt++;
    const res = await http("GET", url, undefined, undefined, signal);
    if (res.status === 200 && (parseJson(res.text) as { ok?: boolean })?.ok === true) {
      return;
    }
    if (res.status === 200 || res.status === 408) {
      // Not settled yet (or the server-side long-poll timed out) — re-poll.
      await sleep(interval, signal);
      continue;
    }
    throw new Error(`wait failed for ${app}/${id} (${res.status}): ${res.text}`);
  }
  throw new Error(`machine ${app}/${id} did not reach ${state} within the deadline`);
}

// ── Scheduled Machines (#4696) ──────────────────────────────────────────────────

/**
 * The Machines API's `schedule` values: Fly runs the Machine once per
 * interval, counted from when the Machine was created or last updated.
 */
export const MACHINE_SCHEDULES = ["hourly", "daily", "weekly", "monthly"] as const;

/** A Machine config's `schedule`, or undefined when it runs no schedule. Pure. */
export function machineSchedule(config: unknown): string | undefined {
  const schedule = (config as { schedule?: unknown } | undefined)?.schedule;
  return typeof schedule === "string" && schedule ? schedule : undefined;
}

/**
 * True when creating or updating the Machine leaves it unstarted: its
 * request sets `skip_launch: true`, or its config has a `schedule` and the
 * request doesn't set `skip_launch: false`. A scheduled Machine is stopped
 * between runs, so an apply moves it to its new config and leaves the next
 * run to Fly. Pure.
 */
export function skipsLaunch(body: Record<string, unknown>): boolean {
  if (typeof body.skip_launch === "boolean") return body.skip_launch;
  return machineSchedule(body.config) !== undefined;
}

/** The states a Machine rests in when nothing started it. */
const UNLAUNCHED_STATES = new Set(["created", "stopped", "suspended"]);

/** Poll the Machine until it is in one of `states` at `version` (any, when empty). */
async function waitForState(
  ctx: ApplyCtx,
  app: string,
  id: string,
  version: string,
  states: ReadonlySet<string>,
  what: string,
  http: FlyHttp,
  signal: AbortSignal | undefined,
  opts: WaitOpts,
): Promise<string> {
  const interval = opts.intervalMs ?? 1_000;
  const deadline = Date.now() + (opts.deadlineMs ?? 300_000);
  let seen = "";
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("waiting for a machine to settle aborted");
    const res = await http("GET", machineUrl(ctx.base, app, id), undefined, undefined, signal);
    if (res.status >= 300) throw new Error(`machine ${app}/${id} read failed (${res.status}): ${res.text}`);
    const m = parseMachine(res.text);
    seen = m.state;
    if (states.has(m.state) && (!version || m.instance_id === version)) return m.state;
    await sleep(interval, signal);
  }
  throw new Error(`machine ${app}/${id} did not ${what} within the deadline (last ${seen || "unknown"})`);
}

/**
 * Poll the Machine until it rests unstarted (`created`, `stopped` or
 * `suspended`) at `version` (its new `instance_id`, when known): what a
 * create or update with `skip_launch` settles in. flaps' `/wait` can't wait
 * for this, since a Machine created without launching stays `created`.
 */
export async function waitForUnlaunched(
  ctx: ApplyCtx,
  app: string,
  id: string,
  version: string,
  http: FlyHttp,
  signal?: AbortSignal,
  opts: WaitOpts = {},
): Promise<string> {
  return waitForState(ctx, app, id, version, UNLAUNCHED_STATES, "settle unstarted", http, signal, opts);
}

// ── Updating a Machine that is not running ──────────────────────────────────

/** The live states an update leaves unstarted: nothing is running, or nothing will be. */
const NOT_RUNNING_STATES = new Set([...UNLAUNCHED_STATES, "stopping", "suspending"]);

/**
 * Wait for the new version of an updated Machine to be `started`, where
 * `previousState` is the state it was listed in before the update. The Machines
 * API boots an update only when the Machine was running: a `created`,
 * `stopped` or `suspended` one rests unstarted with its new config. An update
 * without `skip_launch` asks for a running Machine, so that one is started once
 * it rests. A start refused with 412 (the new version is still replacing the
 * old one, or the Machine is still `created`) is sent again until the deadline.
 */
export async function waitForUpdatedStart(
  ctx: ApplyCtx,
  app: string,
  id: string,
  version: string,
  previousState: string,
  http: FlyHttp,
  signal?: AbortSignal,
  opts: WaitOpts = {},
): Promise<void> {
  if (NOT_RUNNING_STATES.has(previousState)) {
    const interval = opts.intervalMs ?? 1_000;
    const deadline = Date.now() + (opts.deadlineMs ?? 300_000);
    const restsOrRuns = new Set([...UNLAUNCHED_STATES, "started"]);
    let state = await waitForState(ctx, app, id, version, restsOrRuns, "settle", http, signal, opts);
    while (state !== "started") {
      const res = await withLease(ctx, app, id, http, signal, (nonce) =>
        http("POST", `${machineUrl(ctx.base, app, id)}/start`, undefined, { [LEASE_NONCE_HEADER]: nonce }, signal),
      );
      if (res.status < 300) break;
      if (res.status !== 412 || Date.now() >= deadline) {
        throw new Error(`machine ${app}/${id} start after update failed (${res.status}): ${res.text}`);
      }
      await sleep(interval, signal);
      state = await waitForState(ctx, app, id, version, restsOrRuns, "settle", http, signal, opts);
    }
  }
  await waitForMachine(ctx, app, id, version, http, signal, opts);
}

// ── Resource operations ────────────────────────────────────────────────────────

/**
 * True when an app create was refused because the name is in use: the 422
 * `name_taken` the Machines API answers. Pure.
 */
export function isNameTaken(status: number, text: string): boolean {
  if (status !== 422) return false;
  const body = parseJson(text) as { status?: unknown } | undefined;
  return body?.status === "name_taken" || /name has already been taken/i.test(text);
}

/**
 * Create the app if absent (idempotent). A create that finds the name in use
 * (409, or 422 `name_taken`) means a concurrent create won. App names are
 * global, so on `name_taken` the app is read again: a name held by an app this
 * token cannot read fails.
 */
export async function applyApp(
  ctx: ApplyCtx,
  req: FlapsRequest,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<{ app: string; created: boolean }> {
  const app = appNameFromRequest(req);
  const get = await http("GET", appUrl(ctx.base, app), undefined, undefined, signal);
  if (get.status === 200) return { app, created: false };
  if (get.status !== 404) throw new Error(`app ${app} lookup failed (${get.status}): ${get.text}`);

  const res = await http("POST", appsUrl(ctx.base), req.body, undefined, signal);
  if (res.status === 409) return { app, created: false }; // already exists (raced)
  if (isNameTaken(res.status, res.text)) {
    const again = await http("GET", appUrl(ctx.base, app), undefined, undefined, signal);
    if (again.status === 200) return { app, created: false };
  }
  if (res.status >= 300) throw new Error(`app ${app} create failed (${res.status}): ${res.text}`);
  return { app, created: true };
}

/** List an app's live machines. */
export async function listMachines(
  ctx: ApplyCtx,
  app: string,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<FlapsMachine[]> {
  const res = await http("GET", machinesUrl(ctx.base, app), undefined, undefined, signal);
  if (res.status === 404) return [];
  if (res.status >= 300) throw new Error(`machine list failed for ${app} (${res.status}): ${res.text}`);
  const list = parseJson(res.text);
  return Array.isArray(list) ? (list as FlapsMachine[]) : [];
}

/**
 * Reconcile one machine: create it when absent; when present, update it only if
 * its config drifted (else no-op). A create/update is followed by a wait on the
 * machine's new `instance_id`. Updates go through a lease, and an update of a
 * Machine that was not running starts it ({@link waitForUpdatedStart}). The declared machine
 * is identified by name (falling back to the plan entity name), so re-applying
 * an unchanged machine is a no-op.
 *
 * A Machine that {@link skipsLaunch} (a scheduled one, #4696) is created and
 * updated with `skip_launch: true`, and the wait is for it to rest unstarted.
 *
 * A mount that names a volume is sent with the volume's id (#4717), looked up
 * among the app's live volumes ({@link pickVolume}); the comparison with the
 * live config is made after the lookup, so an unchanged Machine stays a no-op.
 */
export async function applyMachine(
  ctx: ApplyCtx,
  app: string,
  entityName: string,
  req: FlapsRequest,
  http: FlyHttp,
  signal?: AbortSignal,
  opts: WaitOpts & { volumeAliases?: ReadonlyMap<string, string> } = {},
): Promise<{ action: "created" | "updated" | "noop"; id: string; name: string; updatedAt?: string }> {
  const name = typeof req.body.name === "string" && req.body.name ? req.body.name : entityName;
  const unlaunched = skipsLaunch(req.body);
  const settle = (m: FlapsMachine) =>
    unlaunched
      ? waitForUnlaunched(ctx, app, m.id, m.instance_id, http, signal, opts)
      : waitForMachine(ctx, app, m.id, m.instance_id, http, signal, opts);

  const live = (await listMachines(ctx, app, http, signal)).find((m) => m.name === name);

  const region = typeof req.body.region === "string" && req.body.region ? req.body.region : live?.region;
  const desiredConfig = await resolveMounts(ctx, app, req.body.config, { machineId: live?.id, region }, http, signal, opts.volumeAliases);
  const body = {
    ...req.body,
    name,
    ...(desiredConfig !== undefined ? { config: desiredConfig } : {}),
    ...(unlaunched ? { skip_launch: true } : {}),
  };

  if (!live) {
    const res = await http("POST", machinesUrl(ctx.base, app), body, undefined, signal);
    if (res.status >= 300) throw new Error(`machine ${app}/${name} create failed (${res.status}): ${res.text}`);
    const m = parseMachine(res.text);
    await settle(m);
    return { action: "created", id: m.id, name, ...(m.updated_at ? { updatedAt: m.updated_at } : {}) };
  }

  if (configEqual(desiredConfig, live.config)) {
    return { action: "noop", id: live.id, name };
  }

  const res = await withLease(ctx, app, live.id, http, signal, (nonce) =>
    http("POST", machineUrl(ctx.base, app, live.id), body, { [LEASE_NONCE_HEADER]: nonce }, signal),
  );
  if (res.status >= 300) throw new Error(`machine ${app}/${name} update failed (${res.status}): ${res.text}`);
  const m = parseMachine(res.text);
  if (unlaunched) await settle(m);
  else await waitForUpdatedStart(ctx, app, m.id, m.instance_id, live.state, http, signal, opts);
  return { action: "updated", id: m.id, name, ...(m.updated_at ? { updatedAt: m.updated_at } : {}) };
}

/** How {@link destroyMachine} treats a machine that is still running. */
export interface DestroyOpts extends WaitOpts {
  /**
   * Destroy with `?force=true`, which kills a running machine at once, instead
   * of stopping it first. Default false: stop, wait for `stopped`, then delete.
   */
  force?: boolean;
  /** The machine's last listed state. It decides whether a stop is needed first; unknown means try the delete. */
  state?: string;
  /** The machine's name, for error messages. */
  name?: string;
}

/**
 * States flaps destroys without `force`. A started or `created` machine
 * answers a bare DELETE with 412 failed_precondition (#3115).
 */
const DESTROYABLE_STATES = new Set(["stopped", "suspended", "failed"]);

/** True when a destroy response is flaps refusing a machine that is not stopped. Pure. */
export function isNotStoppedRefusal(status: number, text: string): boolean {
  return status === 412 || (status >= 400 && /failed_precondition/.test(text));
}

/**
 * Stop a machine under a lease, then wait for `stopped` with no lease held (a
 * slow stop can outlive the lease TTL). A machine already `stopping` is only
 * waited on. A wait that runs out fails naming the machine.
 */
async function stopForDestroy(
  ctx: ApplyCtx,
  app: string,
  id: string,
  http: FlyHttp,
  signal: AbortSignal | undefined,
  opts: DestroyOpts,
  state: string | undefined,
): Promise<void> {
  const label = opts.name ? `${app}/${opts.name} (${id})` : `${app}/${id}`;
  if (state !== "stopping") {
    const res = await withLease(ctx, app, id, http, signal, (nonce) =>
      http("POST", `${machineUrl(ctx.base, app, id)}/stop`, undefined, { [LEASE_NONCE_HEADER]: nonce }, signal),
    );
    if (res.status === 404) return;
    if (res.status >= 300) throw new Error(`machine ${label} stop before destroy failed (${res.status}): ${res.text}`);
  }
  const { timeoutSecs, intervalMs, deadlineMs } = opts;
  try {
    await waitForMachine(ctx, app, id, "", http, signal, { timeoutSecs, intervalMs, deadlineMs, state: "stopped" });
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    throw new Error(
      `machine ${label} did not stop, so it was not destroyed (${why}). ` +
        `Check the machine, or destroy it with force: true to kill it without a stop.`,
    );
  }
}

/**
 * Destroy a machine and wait for it to be reaped. flaps refuses a bare DELETE
 * on a running machine (412, #3115), so by default a machine that is not
 * stopped is stopped first (each mutation under a lease), and a 412 from the
 * delete (a machine that started after it was listed) gets one stop and retry.
 * With `force`, the delete carries `?force=true` and no stop is sent. A
 * `created` machine is destroyed the same way: it never ran, so there is no
 * process to drain.
 */
export async function destroyMachine(
  ctx: ApplyCtx,
  app: string,
  id: string,
  http: FlyHttp,
  signal?: AbortSignal,
  opts: DestroyOpts = {},
): Promise<void> {
  const { force, state } = opts;
  const label = opts.name ? `${app}/${opts.name} (${id})` : `${app}/${id}`;
  const waitOpts = { timeoutSecs: opts.timeoutSecs, intervalMs: opts.intervalMs, deadlineMs: opts.deadlineMs };
  const gone = state === "destroyed" || state === "destroying";

  if (!gone) {
    const kill = force || state === "created";
    if (!kill && state !== undefined && !DESTROYABLE_STATES.has(state)) {
      await stopForDestroy(ctx, app, id, http, signal, opts, state);
    }
    const url = kill ? `${machineUrl(ctx.base, app, id)}?force=true` : machineUrl(ctx.base, app, id);
    const del = () =>
      withLease(ctx, app, id, http, signal, (nonce) =>
        http("DELETE", url, undefined, { [LEASE_NONCE_HEADER]: nonce }, signal),
      );
    let res = await del();
    if (!kill && isNotStoppedRefusal(res.status, res.text)) {
      await stopForDestroy(ctx, app, id, http, signal, opts, undefined);
      res = await del();
    }
    if (res.status >= 300 && res.status !== 404) {
      throw new Error(`machine ${label} destroy failed (${res.status}): ${res.text}`);
    }
  }
  await waitForMachine(ctx, app, id, "", http, signal, { ...waitOpts, state: "destroyed" });
}

/** Delete an app (idempotent; a 404 means it is already gone). */
export async function deleteApp(
  ctx: ApplyCtx,
  app: string,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<{ app: string; deleted: boolean }> {
  const res = await http("DELETE", appUrl(ctx.base, app), undefined, undefined, signal);
  if (res.status === 404) return { app, deleted: false };
  if (res.status >= 300) throw new Error(`app ${app} delete failed (${res.status}): ${res.text}`);
  return { app, deleted: true };
}

/**
 * Owned-only prune (D2): for one app, destroy the chant-owned machines whose
 * name is not in `keep`. An unmarked machine (no `managed-by: chant`) is never
 * touched, so it survives an apply that would otherwise delete it. Machines
 * already tearing down are skipped. A running machine is stopped before it is
 * destroyed unless `opts.force` is set (see {@link destroyMachine}).
 */
export async function pruneMachines(
  ctx: ApplyCtx,
  app: string,
  keep: Set<string>,
  http: FlyHttp,
  signal?: AbortSignal,
  opts: WaitOpts & { force?: boolean } = {},
): Promise<Array<{ app: string; name: string; id: string }>> {
  const pruned: Array<{ app: string; name: string; id: string }> = [];
  for (const m of await listMachines(ctx, app, http, signal)) {
    if (!isChantOwned(m.config?.metadata) || keep.has(m.name)) continue;
    if (m.state === "destroyed" || m.state === "destroying") continue;
    await destroyMachine(ctx, app, m.id, http, signal, { ...opts, state: m.state, name: m.name });
    logProgress(`pruned: ${app}/${m.name} (${ctx.base})`);
    pruned.push({ app, name: m.name, id: m.id });
  }
  return pruned;
}

// ── App-scoped, metadata-less resources (#741, #743, D2) ─────────────────────
//
// The fly ownership convention (#743) is asymmetric, and the asymmetry is
// deliberate:
//
//   - Machines carry `config.metadata`, so they get the primary marker
//     (`managed-by: chant`, FLY_METADATA_OWNERSHIP_KEYS). `pruneMachines`
//     filters on it, so a foreign machine in the same app is never touched.
//   - Volumes, IPs, certificates, and secrets carry no arbitrary metadata, so
//     they have no marker channel. Their ownership boundary is the app itself
//     (like a CloudFormation stack): everything under a chant-managed app is
//     treated as chant's, and prune is app-scoped — anything live that the plan
//     no longer declares is removed.
//
// The limitation: because these types have no marker, a resource created
// out-of-band inside a chant-managed app is indistinguishable from a chant one
// and CAN be pruned. That is the price of app-boundary ownership; the
// safeguard is that the app boundary is itself only ever chant-managed when the
// app carries the marker via its machines. Never widen app-scoped prune beyond
// a single chant-declared app.
//
// Each resource creates if absent (idempotent by its natural key) and prunes
// what the plan no longer declares. Secrets are apply-only (D7): always POSTed,
// never read back for a diff.

/** A live volume as flaps lists it. */
export interface FlapsVolume {
  id: string;
  name: string;
  state?: string;
  region?: string;
  /** The Machine the volume is attached to; empty or absent when it is free. */
  attached_machine_id?: string | null;
}

/** A live IP assignment as flaps lists it. */
export interface FlapsIp {
  ip: string;
  shared?: boolean;
}

/** A live certificate as flaps lists it. */
export interface FlapsCert {
  hostname: string;
}

/** A live secret as flaps lists it (digest only, never the value). */
export interface FlapsSecret {
  name: string;
}

/**
 * The declared identity of an IP: its `type` collapses to a family key the
 * live-list can be mapped back to (shared v4 / dedicated v4 / v6). This lets a
 * re-apply of the same declared type be a no-op even though the address is
 * server-allocated. Pure.
 */
export function ipType(shared: boolean | undefined, address: string): string {
  if (shared) return "shared_v4";
  return address.includes(":") ? "v6" : "v4";
}

/** The declared IP family from a request body's `type`. Pure. */
export function declaredIpType(type: unknown): string {
  if (type === "shared_v4") return "shared_v4";
  if (type === "v6" || type === "private_v6") return "v6";
  return "v4";
}

/** List an app's live volumes (flaps returns a bare array). */
export async function listVolumes(ctx: ApplyCtx, app: string, http: FlyHttp, signal?: AbortSignal): Promise<FlapsVolume[]> {
  const res = await http("GET", volumesUrl(ctx.base, app), undefined, undefined, signal);
  if (res.status === 404) return [];
  if (res.status >= 300) throw new Error(`volume list failed for ${app} (${res.status}): ${res.text}`);
  const list = parseJson(res.text);
  return Array.isArray(list) ? (list as FlapsVolume[]) : [];
}

// ── Mounts: a volume's name to its id (#4717) ────────────────────────────────
//
// The Machines API takes a volume's id in `config.mounts[].volume`; flyctl
// looks a name up and sends the id, with the name in the mount's `name`. A
// chant mount may name the volume (FLY011 checks the name is declared), so the
// applier does the same lookup right before it creates or updates a Machine.
// The plan keeps the name: the serialized build, its digest and a release's
// recorded config don't depend on which volume a name happens to resolve to.

/** Volume states that mean the volume is going away; never a mount's target. */
const GONE_VOLUME_STATES = new Set(["destroyed", "destroying", "pending_destroy", "scheduling_destroy"]);

/** The Machine a mount is resolved for: its id once it exists, and its region. */
export interface MountTarget {
  machineId?: string;
  region?: string;
}

/**
 * Plan entity names that name a volume by its declaration, mapped to the
 * volume's Fly name. A mount written as a `Volume` reference serializes to the
 * declaration's name, which can differ from the volume's `name`. An entity
 * name that is also some declared volume's `name` is left out, so a mount
 * naming it means that volume. Pure.
 */
export function volumeAliases(plan: FlyPlan): Map<string, string> {
  const named = new Map<string, string>();
  for (const [entity, req] of Object.entries(plan)) {
    if (!isVolumeRequest(req)) continue;
    named.set(entity, typeof req.body.name === "string" && req.body.name ? req.body.name : entity);
  }
  const names = new Set(named.values());
  const aliases = new Map<string, string>();
  for (const [entity, name] of named) if (entity !== name && !names.has(entity)) aliases.set(entity, name);
  return aliases;
}

/** True when a config has a mount that names its volume rather than giving its id. Pure. */
export function mountsNeedResolving(config: unknown): boolean {
  const mounts = (config as { mounts?: unknown } | undefined)?.mounts;
  if (!Array.isArray(mounts)) return false;
  return mounts.some((m) => {
    const volume = (m as { volume?: unknown } | null)?.volume;
    return typeof volume === "string" && volume !== "" && !isVolumeId(volume);
  });
}

function describeVolume(v: FlapsVolume): string {
  const where = v.region ? ` in ${v.region}` : "";
  const attached = v.attached_machine_id ? `attached to ${v.attached_machine_id}` : "unattached";
  return `${v.id}${where}, ${attached}`;
}

/**
 * The volume a mount naming `name` means, for the Machine `target`. Fly lets
 * several volumes share a name (one per Machine, often across regions), so
 * the pick is: the volume of that name already attached to this Machine, else
 * the one in the Machine's region that is attached to no Machine. A volume
 * whose region or attachment flaps doesn't report counts as matching. No
 * volume of that name, none that fits, or more than one that fits, is refused
 * naming the candidates. Pure.
 */
export function pickVolume(app: string, name: string, volumes: FlapsVolume[], target: MountTarget): FlapsVolume {
  const named = volumes.filter((v) => v.name === name && !GONE_VOLUME_STATES.has(v.state ?? ""));
  if (named.length === 0) {
    const others = [...new Set(volumes.filter((v) => !GONE_VOLUME_STATES.has(v.state ?? "")).map((v) => v.name))];
    throw new Error(
      `no volume named "${name}" in app ${app} for a Machine to mount ` +
        `(the app's volumes: ${others.length ? others.join(", ") : "none"}). ` +
        `Declare a Volume named "${name}", or give the mount a volume id (vol_...).`,
    );
  }
  const inRegion = named.filter((v) => !target.region || !v.region || v.region === target.region);
  const mine = target.machineId ? inRegion.filter((v) => v.attached_machine_id === target.machineId) : [];
  const fits = mine.length > 0 ? mine : inRegion.filter((v) => !v.attached_machine_id);
  if (fits.length === 1) return fits[0];
  const machine = target.machineId ? `Machine ${target.machineId}` : "a new Machine";
  const region = target.region ? ` in ${target.region}` : "";
  const why =
    fits.length === 0
      ? `none is attached to ${machine} or free${region}`
      : `${fits.length} are ${mine.length > 0 ? `attached to ${machine}` : `free${region}`}`;
  throw new Error(
    `volume name "${name}" is ambiguous in app ${app} for ${machine}${region}: ${why} ` +
      `(${named.map(describeVolume).join("; ")}). Give the mount the volume's id (vol_...).`,
  );
}

/**
 * A Machine config with each mount that names a volume given that volume's id
 * in `volume` and its name in `name` (a `name` the mount already has is
 * kept). A mount with an id goes through as it is. `aliases` maps a plan's
 * volume declaration names to volume names ({@link volumeAliases}). Returns
 * `config` itself when no mount names a volume. Pure.
 */
export function resolveMountsWith<T>(
  app: string,
  config: T,
  volumes: FlapsVolume[],
  target: MountTarget,
  aliases: ReadonlyMap<string, string> = new Map(),
): T {
  if (!mountsNeedResolving(config)) return config;
  const c = config as Record<string, unknown> & { mounts: unknown[] };
  const mounts = c.mounts.map((m) => {
    const mount = m as Record<string, unknown>;
    const volume = mount.volume;
    if (typeof volume !== "string" || volume === "" || isVolumeId(volume)) return m;
    const picked = pickVolume(app, aliases.get(volume) ?? volume, volumes, target);
    const name = typeof mount.name === "string" && mount.name ? mount.name : picked.name;
    return { ...mount, volume: picked.id, name };
  });
  return { ...c, mounts } as T;
}

/**
 * {@link resolveMountsWith} over the app's live volumes, listed only when a
 * mount names a volume. Volumes are listed per call, so a volume an earlier
 * Machine in the same apply took is seen as attached.
 */
export async function resolveMounts<T>(
  ctx: ApplyCtx,
  app: string,
  config: T,
  target: MountTarget,
  http: FlyHttp,
  signal?: AbortSignal,
  aliases?: ReadonlyMap<string, string>,
): Promise<T> {
  if (!mountsNeedResolving(config)) return config;
  return resolveMountsWith(app, config, await listVolumes(ctx, app, http, signal), target, aliases);
}

/**
 * A declared config with each mount that names a volume given the id the live
 * config mounts at the same path, when the live mount carries that name. A
 * read-only plan uses it to compare a declared config with a live one the way
 * {@link applyMachine} will after it resolves the names, without listing
 * volumes. Pure.
 */
export function alignMountsWithLive<T>(declared: T, live: unknown, aliases: ReadonlyMap<string, string> = new Map()): T {
  if (!mountsNeedResolving(declared)) return declared;
  const liveMounts = (live as { mounts?: unknown } | undefined)?.mounts;
  if (!Array.isArray(liveMounts)) return declared;
  const d = declared as Record<string, unknown> & { mounts: unknown[] };
  const mounts = d.mounts.map((m) => {
    const mount = m as Record<string, unknown>;
    const volume = mount.volume;
    if (typeof volume !== "string" || volume === "" || isVolumeId(volume)) return m;
    const name = typeof mount.name === "string" && mount.name ? mount.name : aliases.get(volume) ?? volume;
    const match = liveMounts.find((l) => {
      const lm = l as Record<string, unknown> | null;
      return lm?.path === mount.path && lm?.name === name && typeof lm?.volume === "string";
    }) as Record<string, unknown> | undefined;
    return match ? { ...mount, volume: match.volume, name } : m;
  });
  return mounts.every((m, i) => m === d.mounts[i]) ? declared : ({ ...d, mounts } as T);
}

/** List an app's live IP assignments (`{ ips: [...] }`). */
export async function listIps(ctx: ApplyCtx, app: string, http: FlyHttp, signal?: AbortSignal): Promise<FlapsIp[]> {
  const res = await http("GET", ipsUrl(ctx.base, app), undefined, undefined, signal);
  if (res.status === 404) return [];
  if (res.status >= 300) throw new Error(`ip list failed for ${app} (${res.status}): ${res.text}`);
  const body = parseJson(res.text) as { ips?: FlapsIp[] } | undefined;
  return body?.ips ?? [];
}

/**
 * The page size asked of the certificate list. Fly pages it whether or not a
 * `limit` is given (default 25, max 500), so asking for the max keeps the
 * common case to one request.
 */
export const CERT_PAGE_LIMIT = 500;

/**
 * The most certificate pages {@link listCerts} reads before it gives up. At
 * {@link CERT_PAGE_LIMIT} per page that is 100,000 certificates, far past any
 * real app, so hitting it means the API never stopped handing out a cursor.
 */
export const MAX_CERT_PAGES = 200;

/**
 * List an app's live certificates, every page of them (#3224). Fly answers
 * `{ certificates, next_cursor?, total_count }` and pages the list even
 * without a `limit`; this follows `next_cursor` until it is absent. A cursor
 * the API already handed out, or more than {@link MAX_CERT_PAGES} pages,
 * throws rather than looping or returning a partial list, because callers
 * read "not listed" as "absent" (re-apply creates it, prune skips it).
 */
export async function listCerts(ctx: ApplyCtx, app: string, http: FlyHttp, signal?: AbortSignal): Promise<FlapsCert[]> {
  const certs: FlapsCert[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_CERT_PAGES; page++) {
    const q = new URLSearchParams({ limit: String(CERT_PAGE_LIMIT) });
    if (cursor !== undefined) q.set("cursor", cursor);
    const res = await http("GET", `${certsUrl(ctx.base, app)}?${q.toString()}`, undefined, undefined, signal);
    // A 404 on the first page is an absent app; on a later one the list is
    // half-read, so it is an error like any other.
    if (res.status === 404 && page === 0) return [];
    if (res.status >= 300) throw new Error(`certificate list failed for ${app} (${res.status}): ${res.text}`);
    const body = parseJson(res.text) as { certificates?: FlapsCert[]; next_cursor?: string } | undefined;
    certs.push(...(body?.certificates ?? []));
    const next = body?.next_cursor;
    if (!next) return certs;
    if (seen.has(next)) throw new Error(`certificate list for ${app} repeated cursor ${JSON.stringify(next)} after ${page + 1} page(s)`);
    seen.add(next);
    cursor = next;
  }
  throw new Error(`certificate list for ${app} still had a next_cursor after ${MAX_CERT_PAGES} pages`);
}

/** List an app's live secrets (`{ secrets: [...] }`; digests only, never values). */
export async function listSecrets(ctx: ApplyCtx, app: string, http: FlyHttp, signal?: AbortSignal): Promise<FlapsSecret[]> {
  const res = await http("GET", secretsUrl(ctx.base, app), undefined, undefined, signal);
  if (res.status === 404) return [];
  if (res.status >= 300) throw new Error(`secret list failed for ${app} (${res.status}): ${res.text}`);
  const body = parseJson(res.text) as { secrets?: FlapsSecret[] } | undefined;
  return body?.secrets ?? [];
}

/** Create a volume if absent (idempotent by name). Machines that mount it apply after. */
export async function applyVolume(
  ctx: ApplyCtx,
  app: string,
  entityName: string,
  req: FlapsRequest,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<{ action: "created" | "noop"; name: string }> {
  const name = typeof req.body.name === "string" && req.body.name ? req.body.name : entityName;
  if ((await listVolumes(ctx, app, http, signal)).some((v) => v.name === name)) {
    return { action: "noop", name };
  }
  const res = await http("POST", volumesUrl(ctx.base, app), { ...req.body, name }, undefined, signal);
  if (res.status >= 300) throw new Error(`volume ${app}/${name} create failed (${res.status}): ${res.text}`);
  return { action: "created", name };
}

/** Assign an IP if the declared type is not already present (idempotent by family). */
export async function applyIp(
  ctx: ApplyCtx,
  app: string,
  req: FlapsRequest,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<{ action: "created" | "noop"; type: string }> {
  const type = declaredIpType(req.body.type);
  const present = new Set((await listIps(ctx, app, http, signal)).map((ip) => ipType(ip.shared, ip.ip)));
  if (present.has(type)) return { action: "noop", type };
  const res = await http("POST", ipsUrl(ctx.base, app), req.body, undefined, signal);
  if (res.status >= 300) throw new Error(`ip assign failed for ${app} (${res.status}): ${res.text}`);
  return { action: "created", type };
}

/**
 * Create an ACME certificate if absent (idempotent by hostname). Always POSTs
 * `{ hostname }` to `.../certificates/acme`, whatever endpoint the plan entry
 * names, so a plan built before #3114 applies correctly too.
 */
export async function applyCert(
  ctx: ApplyCtx,
  app: string,
  req: FlapsRequest,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<{ action: "created" | "noop"; hostname: string }> {
  const hostname = String(req.body.hostname ?? "");
  if (!hostname) throw new Error(`certificate request for ${app} has no hostname`);
  if ((await listCerts(ctx, app, http, signal)).some((c) => c.hostname === hostname)) {
    return { action: "noop", hostname };
  }
  const res = await http("POST", acmeCertUrl(ctx.base, app), { hostname }, undefined, signal);
  if (res.status >= 300) throw new Error(`certificate ${app}/${hostname} create failed (${res.status}): ${res.text}`);
  return { action: "created", hostname };
}

/**
 * True when a plan entry is a Secret with no value, which apply must never
 * POST. Plans built before `mustExist` existed mark it with an empty body.
 * Pure.
 */
export function isValuelessSecret(req: FlapsRequest): boolean {
  return isSecretRequest(req) && (req.mustExist === true || req.body.value === undefined);
}

/**
 * Check a value-less secret (set outside chant) exists on the app. Never
 * POSTs. Throws naming the secret when the app does not have it.
 */
export async function checkSecretExists(
  ctx: ApplyCtx,
  app: string,
  name: string,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<{ action: "exists"; name: string }> {
  const live = await listSecrets(ctx, app, http, signal);
  if (!live.some((s) => s.name === name)) {
    throw new Error(
      `secret ${app}/${name} is declared without a value, so it must already exist, ` +
        `and app ${app} does not have it. Set it with \`fly secrets set ${name}=...\` ` +
        `or give the Secret a value.`,
    );
  }
  return { action: "exists", name };
}

/**
 * Set a secret (D7, apply-only): always POST, never read back for a diff. flaps
 * returns only a digest, so there is nothing to compare — every apply re-sets it.
 */
export async function applySecret(
  ctx: ApplyCtx,
  app: string,
  name: string,
  req: FlapsRequest,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<{ action: "set"; name: string }> {
  const res = await http("POST", secretUrl(ctx.base, app, name), req.body, undefined, signal);
  if (res.status >= 300) throw new Error(`secret ${app}/${name} set failed (${res.status}): ${res.text}`);
  return { action: "set", name };
}

/** App-scoped prune (D2): destroy volumes the plan no longer declares (by name). */
export async function pruneVolumes(
  ctx: ApplyCtx,
  app: string,
  keep: Set<string>,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<Array<{ app: string; name: string; id: string }>> {
  const pruned: Array<{ app: string; name: string; id: string }> = [];
  for (const v of await listVolumes(ctx, app, http, signal)) {
    if (keep.has(v.name)) continue;
    const res = await http("DELETE", volumeUrl(ctx.base, app, v.id), undefined, undefined, signal);
    if (res.status >= 300 && res.status !== 404) throw new Error(`volume ${app}/${v.name} delete failed (${res.status}): ${res.text}`);
    logProgress(`pruned: volume/${app}/${v.name} (${ctx.base})`);
    pruned.push({ app, name: v.name, id: v.id });
  }
  return pruned;
}

/** App-scoped prune (D2): release IP assignments whose type the plan no longer declares. */
export async function pruneIps(
  ctx: ApplyCtx,
  app: string,
  keep: Set<string>,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<Array<{ app: string; address: string }>> {
  const pruned: Array<{ app: string; address: string }> = [];
  for (const ip of await listIps(ctx, app, http, signal)) {
    if (keep.has(ipType(ip.shared, ip.ip))) continue;
    const res = await http("DELETE", ipUrl(ctx.base, app, ip.ip), undefined, undefined, signal);
    if (res.status >= 300 && res.status !== 404) throw new Error(`ip ${app}/${ip.ip} delete failed (${res.status}): ${res.text}`);
    logProgress(`pruned: ip/${app}/${ip.ip} (${ctx.base})`);
    pruned.push({ app, address: ip.ip });
  }
  return pruned;
}

/** App-scoped prune (D2): destroy certificates whose hostname the plan no longer declares. */
export async function pruneCerts(
  ctx: ApplyCtx,
  app: string,
  keep: Set<string>,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<Array<{ app: string; hostname: string }>> {
  const pruned: Array<{ app: string; hostname: string }> = [];
  for (const c of await listCerts(ctx, app, http, signal)) {
    if (keep.has(c.hostname)) continue;
    const res = await http("DELETE", certUrl(ctx.base, app, c.hostname), undefined, undefined, signal);
    if (res.status >= 300 && res.status !== 404) throw new Error(`certificate ${app}/${c.hostname} delete failed (${res.status}): ${res.text}`);
    logProgress(`pruned: certificate/${app}/${c.hostname} (${ctx.base})`);
    pruned.push({ app, hostname: c.hostname });
  }
  return pruned;
}

/**
 * App-scoped prune (D2) for apply-only secrets: a declared-then-removed secret
 * is still prunable by name, even though it never enters a drift/diff.
 */
export async function pruneSecrets(
  ctx: ApplyCtx,
  app: string,
  keep: Set<string>,
  http: FlyHttp,
  signal?: AbortSignal,
): Promise<Array<{ app: string; name: string }>> {
  const pruned: Array<{ app: string; name: string }> = [];
  for (const s of await listSecrets(ctx, app, http, signal)) {
    if (keep.has(s.name)) continue;
    const res = await http("DELETE", secretUrl(ctx.base, app, s.name), undefined, undefined, signal);
    if (res.status >= 300 && res.status !== 404) throw new Error(`secret ${app}/${s.name} delete failed (${res.status}): ${res.text}`);
    logProgress(`pruned: secret/${app}/${s.name} (${ctx.base})`);
    pruned.push({ app, name: s.name });
  }
  return pruned;
}

// ── Top-level applier ──────────────────────────────────────────────────────────

export interface FlyApplyArgs {
  /** Path to the #738 serializer's JSON output (entity name → flaps request). */
  planPath?: string;
  /**
   * The plan itself, in place of `planPath` (#2736): a caller that changes the
   * declared plan before applying it (the release a Machine serves, stamped
   * into its metadata) passes it here rather than writing a file that may
   * hold Secret values.
   */
  plan?: FlyPlan;
  /** flaps endpoint override (D3). Default: `FLY_FLAPS_BASE_URL` env, else real Fly. */
  endpoint?: string;
  /** Bearer token for real Fly. Default: `FLY_API_TOKEN`. mudflaps ignores it. */
  token?: string;
  /**
   * Prune (D2): destroy declared-then-removed resources. Machines are owned-only
   * (chant metadata marker); an unmarked machine is never touched. The
   * metadata-less types (volumes/ips/certs/secrets) are app-scoped: anything the
   * plan no longer declares under a managed app is removed. Destructive — off by
   * default.
   */
  prune?: boolean;
  /**
   * Destroy machines (prune, `flyDelete`) with `?force=true`, killing a running
   * machine at once. Default false: stop it, wait for `stopped`, then destroy,
   * so it can shut down on its configured kill signal and timeout.
   */
  force?: boolean;
  /** Wait-loop tuning (mainly for tests). */
  wait?: WaitOpts;
  /**
   * Called after each Machine is applied and settled, before the next one
   * (#4719). `fly-release` waits here for the Machine's Fly checks, so a
   * group of serving Machines rolls one at a time. A throw stops the apply
   * there and fails it. For callers in code only; without it nothing changes.
   */
  afterMachine?: (machine: AppliedMachine) => Promise<void>;
}

/**
 * The native fly applier (#739, #741): read the serialized plan and apply it
 * straight to flaps in dependency order — app → volumes → machines → ips →
 * certificates → secrets — then optionally prune. Machines prune owned-only via
 * the metadata marker (D2); the metadata-less types (volumes/ips/certs/secrets)
 * prune app-scoped: everything the plan no longer declares under a managed app.
 * Secrets are apply-only (D7): set, never read back for a diff. `http` is
 * injectable for tests.
 */
/**
 * Normalize a flyApply result into core's apply envelope (#1446).
 *
 * fly returns eleven arrays because it applies six entity classes and prunes
 * five. That detail is the applier's own and stays; this projects it onto the
 * shared tri-state so a caller can read any applier's result the same way.
 *
 * `notAttempted` is always empty for fly, and that is not an oversight: an entry
 * the applier cannot classify now throws (#1457) rather than being skipped,
 * because the serializer produced it and the two being out of sync is a bug in
 * the lexicon, not a resource the user declined.
 */
function readPlanFile(planPath: string | undefined): FlyPlan {
  if (!planPath) throw new Error("flyApply needs a plan: pass planPath (the fly build output) or plan");
  return parsePlan(readFileSync(planPath, "utf8"));
}

export function toApplyResult(result: {
  apps: Array<{ app: string; created: boolean }>;
  machines: Array<{ app: string; name: string; action: "created" | "updated" | "noop" }>;
  volumes: Array<{ app: string; name: string; action: "created" | "noop" }>;
  ips: Array<{ app: string; type: string; action: "created" | "noop" }>;
  certs: Array<{ app: string; hostname: string; action: "created" | "noop" }>;
  secrets: Array<{ app: string; name: string; action?: "set" | "exists" }>;
  pruned: Array<{ app: string; name: string; id: string }>;
  prunedVolumes: Array<{ app: string; name: string; id: string }>;
  prunedIps: Array<{ app: string; address: string }>;
  prunedCerts: Array<{ app: string; hostname: string }>;
  prunedSecrets: Array<{ app: string; name: string }>;
}): ApplyResult {
  // fly says "noop" where the contract says "unchanged".
  const act = (a: "created" | "updated" | "noop"): AppliedResource["action"] =>
    a === "noop" ? "unchanged" : a;
  const applied: AppliedResource[] = [
    ...result.apps.map((x) => ({
      kind: "app",
      name: x.app,
      action: (x.created ? "created" : "unchanged") as AppliedResource["action"],
    })),
    ...result.machines.map((x) => ({ kind: "machine", name: x.name, action: act(x.action) })),
    ...result.volumes.map((x) => ({ kind: "volume", name: x.name, action: act(x.action) })),
    ...result.ips.map((x) => ({ kind: "ip", name: x.type, action: act(x.action) })),
    ...result.certs.map((x) => ({ kind: "cert", name: x.hostname, action: act(x.action) })),
    // Secrets are apply-only (D7) — POSTed every run, never read back, so a
    // set secret reports updated. A value-less secret is only checked, so it
    // reports unchanged.
    ...result.secrets.map((x) => ({
      kind: "secret",
      name: x.name,
      action: (x.action === "exists" ? "unchanged" : "updated") as AppliedResource["action"],
    })),
  ];
  const pruned: PrunedResource[] = [
    ...result.pruned.map((x) => ({ kind: "machine", name: x.name, deleted: true })),
    ...result.prunedVolumes.map((x) => ({ kind: "volume", name: x.name, deleted: true })),
    ...result.prunedIps.map((x) => ({ kind: "ip", name: x.address, deleted: true })),
    ...result.prunedCerts.map((x) => ({ kind: "cert", name: x.hostname, deleted: true })),
    ...result.prunedSecrets.map((x) => ({ kind: "secret", name: x.name, deleted: true })),
  ];
  return applyResult(applied, pruned, []);
}

export async function flyApply(
  args: FlyApplyArgs,
  signal?: AbortSignal,
  http: FlyHttp = defaultFlyHttp(args.token),
): Promise<{
  apps: Array<{ app: string; created: boolean }>;
  machines: Array<{ app: string; name: string; action: "created" | "updated" | "noop" }>;
  volumes: Array<{ app: string; name: string; action: "created" | "noop" }>;
  ips: Array<{ app: string; type: string; action: "created" | "noop" }>;
  certs: Array<{ app: string; hostname: string; action: "created" | "noop" }>;
  secrets: Array<{ app: string; name: string; action?: "set" | "exists" }>;
  pruned: Array<{ app: string; name: string; id: string }>;
  prunedVolumes: Array<{ app: string; name: string; id: string }>;
  prunedIps: Array<{ app: string; address: string }>;
  prunedCerts: Array<{ app: string; hostname: string }>;
  prunedSecrets: Array<{ app: string; name: string }>;
}> {
  const plan = args.plan ?? readPlanFile(args.planPath);
  const ctx: ApplyCtx = { base: resolveEndpoint(args) };
  const opts = args.wait ?? {};

  const appReqs: FlapsRequest[] = [];
  const machineReqs: Array<[string, FlapsRequest]> = [];
  const volumeReqs: Array<[string, FlapsRequest]> = [];
  const ipReqs: Array<[string, FlapsRequest]> = [];
  const certReqs: Array<[string, FlapsRequest]> = [];
  const secretReqs: Array<[string, FlapsRequest]> = [];
  for (const [entityName, req] of Object.entries(plan)) {
    if (isAppRequest(req)) appReqs.push(req);
    else if (isMachineRequest(req)) machineReqs.push([entityName, req]);
    else if (isVolumeRequest(req)) volumeReqs.push([entityName, req]);
    else if (isIpRequest(req)) ipReqs.push([entityName, req]);
    else if (isCertRequest(req)) certReqs.push([entityName, req]);
    else if (isSecretRequest(req)) secretReqs.push([entityName, req]);
    // #1457: this used to fall off the end. An entry matching none of the six
    // predicates was discarded — no log, no bucket, absent from all eleven
    // arrays flyApply returns — and the result read as a full apply.
    //
    // Failing is right here, rather than reporting it as not-attempted. The
    // serializer produced this entry, so the applier not recognising it is a
    // version skew between the two halves of the same lexicon — a bug in one of
    // them, not a resource the user chose to skip. It happens exactly when a new
    // Fly resource type lands on the serializer side alone.
    else {
      throw new Error(
        `fly plan entry "${entityName}" matches no request predicate ` +
          `(${req.method} ${req.endpoint}). The serializer emitted a shape this applier ` +
          `does not recognise — they are out of sync. Applying would silently skip it.`,
      );
    }
  }

  const appNames = appReqs.map(appNameFromRequest);
  const soleApp = appNames.length === 1 ? appNames[0] : undefined;

  // Apps first.
  const apps: Array<{ app: string; created: boolean }> = [];
  for (const req of appReqs) {
    const result = await applyApp(ctx, req, http, signal);
    logProgress(`${result.created ? "created" : "unchanged"}: app/${result.app} (${ctx.base})`);
    apps.push(result);
  }

  // Keep-sets per app, one per resource kind. Seeded empty for every declared
  // app so an app whose resources were all removed still prunes them. These are
  // app-scoped (D2): metadata-less types are owned wholesale under a managed app.
  const keepMachines = new Map<string, Set<string>>();
  const keepVolumes = new Map<string, Set<string>>();
  const keepIps = new Map<string, Set<string>>();
  const keepCerts = new Map<string, Set<string>>();
  const keepSecrets = new Map<string, Set<string>>();
  for (const app of appNames) {
    keepMachines.set(app, new Set());
    keepVolumes.set(app, new Set());
    keepIps.set(app, new Set());
    keepCerts.set(app, new Set());
    keepSecrets.set(app, new Set());
  }
  const track = (m: Map<string, Set<string>>, app: string, key: string) => {
    const set = m.get(app) ?? new Set<string>();
    set.add(key);
    m.set(app, set);
  };

  // Volumes before machines: a machine's `config.mounts[]` names a volume,
  // which must exist so applyMachine can send its id (#4717).
  const volumes: Array<{ app: string; name: string; action: "created" | "noop" }> = [];
  for (const [entityName, req] of volumeReqs) {
    const app = resolveApp(resourceAppSegment(req.endpoint), soleApp);
    const result = await applyVolume(ctx, app, entityName, req, http, signal);
    track(keepVolumes, app, result.name);
    logProgress(`${result.action}: volume/${app}/${result.name} (${ctx.base})`);
    volumes.push({ app, name: result.name, action: result.action });
  }

  const machines: Array<{ app: string; name: string; action: "created" | "updated" | "noop" }> = [];
  const aliases = volumeAliases(plan);
  for (const [entityName, req] of machineReqs) {
    const app = resolveApp(machineAppSegment(req.endpoint), soleApp);
    const name = typeof req.body.name === "string" && req.body.name ? req.body.name : entityName;
    track(keepMachines, app, name);
    const result = await applyMachine(ctx, app, entityName, req, http, signal, { ...opts, volumeAliases: aliases });
    logProgress(`${result.action}: machine/${app}/${result.name} (${ctx.base})`);
    machines.push({ app, name: result.name, action: result.action });
    await args.afterMachine?.({
      app,
      entity: entityName,
      name: result.name,
      id: result.id,
      action: result.action,
      unlaunched: skipsLaunch(req.body),
      ...(result.updatedAt ? { updatedAt: result.updatedAt } : {}),
    });
  }

  // IPs, certificates, secrets after machines (independent of them).
  const ips: Array<{ app: string; type: string; action: "created" | "noop" }> = [];
  for (const [entityName, req] of ipReqs) {
    const app = resolveApp(resourceAppSegment(req.endpoint), soleApp);
    const result = await applyIp(ctx, app, req, http, signal);
    track(keepIps, app, result.type);
    logProgress(`${result.action}: ip/${app}/${result.type} (${ctx.base})`);
    ips.push({ app, type: result.type, action: result.action });
  }

  const certs: Array<{ app: string; hostname: string; action: "created" | "noop" }> = [];
  for (const [, req] of certReqs) {
    const app = resolveApp(resourceAppSegment(req.endpoint), soleApp);
    const result = await applyCert(ctx, app, req, http, signal);
    track(keepCerts, app, result.hostname);
    logProgress(`${result.action}: certificate/${app}/${result.hostname} (${ctx.base})`);
    certs.push({ app, hostname: result.hostname, action: result.action });
  }

  // Secrets are apply-only (D7): a secret with a value is set every run and
  // never read back for a diff. A value-less one is only checked for.
  const secrets: Array<{ app: string; name: string; action: "set" | "exists" }> = [];
  for (const [, req] of secretReqs) {
    const app = resolveApp(resourceAppSegment(req.endpoint), soleApp);
    const name = secretNameSegment(req.endpoint);
    track(keepSecrets, app, name);
    const result = isValuelessSecret(req)
      ? await checkSecretExists(ctx, app, name, http, signal)
      : await applySecret(ctx, app, name, req, http, signal);
    logProgress(`${result.action}: secret/${app}/${result.name} (${ctx.base})`);
    secrets.push({ app, name: result.name, action: result.action });
  }

  const pruned: Array<{ app: string; name: string; id: string }> = [];
  const prunedVolumes: Array<{ app: string; name: string; id: string }> = [];
  const prunedIps: Array<{ app: string; address: string }> = [];
  const prunedCerts: Array<{ app: string; hostname: string }> = [];
  const prunedSecrets: Array<{ app: string; name: string }> = [];
  if (args.prune) {
    for (const [app, keep] of keepMachines) {
      pruned.push(...(await pruneMachines(ctx, app, keep, http, signal, { ...opts, force: args.force })));
    }
    for (const [app, keep] of keepVolumes) {
      prunedVolumes.push(...(await pruneVolumes(ctx, app, keep, http, signal)));
    }
    for (const [app, keep] of keepIps) {
      prunedIps.push(...(await pruneIps(ctx, app, keep, http, signal)));
    }
    for (const [app, keep] of keepCerts) {
      prunedCerts.push(...(await pruneCerts(ctx, app, keep, http, signal)));
    }
    for (const [app, keep] of keepSecrets) {
      prunedSecrets.push(...(await pruneSecrets(ctx, app, keep, http, signal)));
    }
  }

  return { apps, machines, volumes, ips, certs, secrets, pruned, prunedVolumes, prunedIps, prunedCerts, prunedSecrets };
}

/**
 * The inverse of {@link flyApply}: destroy the machines the plan declares, then
 * delete the apps (dependents before their app). A running machine is stopped
 * first unless `args.force` is set. Idempotent — already-absent
 * resources are a no-op. `http` is injectable for tests.
 */
export async function flyDelete(
  args: FlyApplyArgs,
  signal?: AbortSignal,
  http: FlyHttp = defaultFlyHttp(args.token),
): Promise<{ machines: Array<{ app: string; name: string }>; apps: Array<{ app: string; deleted: boolean }> }> {
  const plan = args.plan ?? readPlanFile(args.planPath);
  const ctx: ApplyCtx = { base: resolveEndpoint(args) };
  const opts = args.wait ?? {};

  const appReqs: FlapsRequest[] = [];
  const machineReqs: Array<[string, FlapsRequest]> = [];
  for (const [entityName, req] of Object.entries(plan)) {
    if (isAppRequest(req)) appReqs.push(req);
    else if (isMachineRequest(req)) machineReqs.push([entityName, req]);
  }
  const soleApp = appReqs.length === 1 ? appNameFromRequest(appReqs[0]) : undefined;

  const machines: Array<{ app: string; name: string }> = [];
  for (const [entityName, req] of machineReqs) {
    const app = resolveApp(machineAppSegment(req.endpoint), soleApp);
    const name = typeof req.body.name === "string" && req.body.name ? req.body.name : entityName;
    const live = (await listMachines(ctx, app, http, signal)).find((m) => m.name === name);
    if (!live) continue;
    await destroyMachine(ctx, app, live.id, http, signal, { ...opts, force: args.force, state: live.state, name });
    machines.push({ app, name });
  }

  const apps: Array<{ app: string; deleted: boolean }> = [];
  for (const req of appReqs) {
    const result = await deleteApp(ctx, appNameFromRequest(req), http, signal);
    logProgress(`${result.deleted ? "deleted" : "absent"}: app/${result.app} (${ctx.base})`);
    apps.push(result);
  }

  return { machines, apps };
}
