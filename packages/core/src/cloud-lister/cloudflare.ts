/**
 * Cloudflare, through one list call per kind under the account (and per zone
 * for zone kinds), driven by the rows in ./cloudflare-kinds.ts.
 *
 * The scope is one account; its id is the scope id. A kind's location is
 * `account`, or for zone kinds the zone's name. Children (a Worker's cron
 * triggers, a namespace's keys) are listed once per parent object, so a
 * parent kind is read whenever a child kind is asked for, even when the
 * parent itself is not.
 *
 * Coverage is per (kind, location). A kind whose call was refused or failed
 * is `no-credentials` or `read-failed`, never listed and empty, and its
 * children are `read-failed` with the parent named. The objects already read
 * for a failed (kind, location) are dropped, as the other listers drop a
 * failed search.
 *
 * Rate limits: Cloudflare allows 1,200 calls per five minutes per user, and a
 * 429 locks the user out for the next five minutes, the person's own
 * `terraform plan` included. Calls are spaced ({@link CloudflareTarget.minIntervalMs},
 * 250 ms by default, four a second). A 429 is retried after its
 * `retry-after` (capped), and a 429 that persists stops the run: every kind
 * not yet read is `read-failed` and one note says why, rather than sending
 * more calls into the lockout.
 *
 * Almost nothing carries tags. Service tokens have a tags map, Workers and
 * DNS records a list of strings (refused on a DNS record on the Free plan).
 * A DNS record's comment, a list's description and a KV key's metadata are
 * read for markers when the tags hold none, and the marker fact names the
 * field (`carrier`); they never become tags. A tag filter is applied here,
 * after the listing, to tags only.
 *
 * Platform-made objects (a managed ruleset, the DNS record a custom domain
 * adds) are listed and carry `platformMade` with the evidence, per the row's
 * rule in ./cloudflare-kinds.ts.
 *
 * Secrets: Worker bindings keep their name, type and the ids and names they
 * point at; every other binding field (a plain-text or JSON value) is
 * masked. Secret-named keys (a service token's client secret, a tunnel
 * secret) are masked by ./mask.ts. KV values are never read.
 */

import { buildResource, describeFailure, listedVerdict, noteTagFilter, sleep, type ListerContext } from "./common";
import { CLOUDFLARE_KINDS, platformEvidenceKinds, type CloudflareKind } from "./cloudflare-kinds";
import { ListerConfigError } from "./credentials";
import { MASKED } from "./mask";
import { jsonBody, type TlsOptions, type WireResponse } from "./transport";
import type { CloudId, CoverageEntry } from "./types";

export interface CloudflareTarget {
  /** The API base. Absent means `https://api.cloudflare.com/client/v4`. A mock's base for tests. */
  endpoint?: string;
  /** An API token (`CLOUDFLARE_API_TOKEN`). Required: no configuration file is read. */
  token?: string;
  tls?: TlsOptions;
  /** The least time between two calls, in ms. Default 250 (four a second, under 1,200 per five minutes). */
  minIntervalMs?: number;
}

export const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const ACCOUNT_ID = /^[A-Za-z0-9]+$/;
const MAX_PAGES = 10_000;
const MAX_RETRY_AFTER_MS = 60_000;
const ACCOUNT_LOCATION = "account";

/** One object read off a list call, before it becomes a resource. */
interface Item {
  id: string;
  name?: string;
  location: string;
  parentId?: string;
  raw: Record<string, unknown>;
  observedAt: string;
}

interface Failure {
  verdict: "read-failed" | "no-credentials";
  detail: string;
}

type Read = { ok: true; items: Array<Record<string, unknown>>; observedAt: string } | { ok: false; failure: Failure; rateLimited?: boolean; notEnabled?: string };

interface CloudflareError {
  codes: number[];
  message: string;
}

function cfError(res: WireResponse): CloudflareError {
  const body = jsonBody(res) as { errors?: Array<{ code?: number; message?: string }> } | undefined;
  const errors = Array.isArray(body?.errors) ? body!.errors : [];
  return { codes: errors.map((e) => Number(e.code)).filter((c) => !Number.isNaN(c)), message: errors.map((e) => e.message ?? "").filter(Boolean).join("; ") };
}

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-z]+)\}/g, (_, k: string) => values[k] ?? `{${k}}`);
}

function fillPath(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-z]+)\}/g, (_, k: string) => encodeURIComponent(values[k] ?? ""));
}

/** Tags off one object, as the row says where they are. Exported for tests. */
export function cloudflareTags(kind: CloudflareKind, obj: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!kind.tags) return out;
  const v = obj[kind.tags.field];
  if (kind.tags.shape === "map" && v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x === "string" || typeof x === "number" || typeof x === "boolean") out[k] = String(x);
    }
  } else if (kind.tags.shape === "list" && Array.isArray(v)) {
    for (const t of v) {
      if (typeof t !== "string") continue;
      const at = t.search(/[=:]/);
      if (at > 0) out[t.slice(0, at)] = t.slice(at + 1);
      else out[t] = "";
    }
  }
  return out;
}

/**
 * The values of a row's marker field: a metadata object's string values, or
 * the `key=value` pairs in free text (split on spaces, `;` and `,`).
 * Exported for tests.
 */
export function cloudflareMarkerValues(kind: CloudflareKind, obj: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!kind.markerField) return out;
  const v = obj[kind.markerField.field];
  if (kind.markerField.shape === "map" && v && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x === "string" || typeof x === "number" || typeof x === "boolean") out[k] = String(x);
    }
  } else if (kind.markerField.shape === "text" && typeof v === "string") {
    for (const token of v.split(/[\s;,]+/)) {
      const at = token.indexOf("=");
      if (at > 0) out[token.slice(0, at)] = token.slice(at + 1);
    }
  }
  return out;
}

/** Binding fields that name or point at something; every other field of a binding is masked. */
const BINDING_KEEP = /^(name|type|id|service|environment|class_name|dataset|index_name|_?[a-z_]*_(id|name))$/;

/** A Worker's bindings with their values masked. Exported for tests. */
export function maskBindings(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(maskBindings);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "bindings" && Array.isArray(v)) {
      out[k] = v.map((b) =>
        b && typeof b === "object" && !Array.isArray(b)
          ? Object.fromEntries(Object.entries(b as Record<string, unknown>).map(([bk, bv]) => [bk, BINDING_KEEP.test(bk) && typeof bv !== "object" ? bv : MASKED]))
          : MASKED,
      );
    } else {
      out[k] = maskBindings(v);
    }
  }
  return out;
}

class Client {
  private last = 0;
  stopped: string | undefined;

  constructor(
    private readonly ctx: ListerContext,
    private readonly base: string,
    private readonly token: string,
    private readonly minIntervalMs: number,
    private readonly retryDelays: readonly number[],
  ) {}

  private async send(path: string, query: Record<string, string>): Promise<WireResponse> {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    const wait = this.last + this.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
    return this.ctx.transport.send({
      substrate: "cloudflare",
      method: "GET",
      url: url.toString(),
      headers: { accept: "application/json", authorization: `Bearer ${this.token}` },
    });
  }

  /** One GET, retried on 429 after its `retry-after`. */
  private async get(path: string, query: Record<string, string>): Promise<WireResponse> {
    let res = await this.send(path, query);
    for (const d of this.retryDelays) {
      if (res.status !== 429) return res;
      const after = Number(res.headers["retry-after"]);
      await sleep(Math.max(d, Number.isFinite(after) ? Math.min(after * 1000, MAX_RETRY_AFTER_MS) : 0));
      res = await this.send(path, query);
    }
    return res;
  }

  /** Every object a list call returns, across its pages. */
  async read(kind: CloudflareKind, path: string, query: Record<string, string>): Promise<Read> {
    if (this.stopped) return { ok: false, failure: { verdict: "read-failed", detail: this.stopped } };
    const items: Array<Record<string, unknown>> = [];
    let cursor: string | undefined;
    let observedAt = this.ctx.now().toISOString();
    for (let page = 1; page <= MAX_PAGES; page++) {
      const q: Record<string, string> = { ...query };
      if (kind.paging === "page") q.page = String(page);
      if (kind.paging === "cursor" && cursor) q.cursor = cursor;
      const res = await this.get(path, q);
      observedAt = this.ctx.now().toISOString();
      const body = jsonBody(res) as { success?: boolean; result?: unknown; result_info?: Record<string, unknown> } | undefined;
      if (res.status >= 400 || body?.success === false) {
        const err = cfError(res);
        const detail = describeFailure(res, err.codes.join(","), err.message);
        if (res.status === 429) {
          this.stopped = `not read: the API answered 429 (rate limited) earlier in the run, and the lister stopped rather than extend the lockout`;
          return { ok: false, failure: { verdict: "read-failed", detail }, rateLimited: true };
        }
        if (kind.notEnabled && err.codes.some((c) => kind.notEnabled!.codes.includes(c))) {
          return { ok: false, failure: { verdict: "read-failed", detail }, notEnabled: kind.notEnabled.message };
        }
        return { ok: false, failure: { verdict: res.status === 401 || res.status === 403 ? "no-credentials" : "read-failed", detail } };
      }
      const result = kind.resultField ? (body?.result as Record<string, unknown> | undefined)?.[kind.resultField] : body?.result;
      if (kind.shape === "singleton") {
        if (result && typeof result === "object" && !Array.isArray(result)) items.push(result as Record<string, unknown>);
        break;
      }
      const rows = Array.isArray(result) ? (result as Array<Record<string, unknown>>) : [];
      items.push(...rows.filter((r) => r && typeof r === "object"));
      const info = body?.result_info ?? {};
      if (kind.paging === "page") {
        const totalPages = Number(info.total_pages);
        const totalCount = Number(info.total_count);
        if (rows.length === 0) break;
        if (Number.isFinite(totalPages) && totalPages > 0) {
          if (page >= totalPages) break;
        } else if (Number.isFinite(totalCount)) {
          if (items.length >= totalCount) break;
        } else {
          break;
        }
      } else if (kind.paging === "cursor") {
        const cursors = info.cursors as { after?: unknown } | undefined;
        const next = typeof info.cursor === "string" ? info.cursor : typeof cursors?.after === "string" ? cursors.after : "";
        if (!next || next === cursor || rows.length === 0) break;
        cursor = next;
      } else {
        break;
      }
    }
    return { ok: true, items, observedAt };
  }

  /** One object's detail call; undefined (and a note) when it fails. */
  async detail(path: string): Promise<{ value?: unknown; failure?: string }> {
    if (this.stopped) return { failure: this.stopped };
    const res = await this.get(path, {});
    const body = jsonBody(res) as { success?: boolean; result?: unknown } | undefined;
    if (res.status >= 400 || body?.success === false) {
      const err = cfError(res);
      if (res.status === 429) this.stopped = `not read: the API answered 429 (rate limited) earlier in the run, and the lister stopped rather than extend the lockout`;
      return { failure: describeFailure(res, err.codes.join(","), err.message) };
    }
    return { value: body?.result };
  }
}

/** Kinds to read: the ones asked for and every ancestor, in table order (parents first). */
function kindsToRead(types: readonly string[] | "*"): { read: CloudflareKind[]; wanted: Set<string>; unknown: string[] } {
  const byType = new Map(CLOUDFLARE_KINDS.map((k) => [k.listedType, k]));
  const wanted = new Set(types === "*" ? CLOUDFLARE_KINDS.map((k) => k.listedType) : types.filter((t) => byType.has(t)));
  const unknown = types === "*" ? [] : types.filter((t) => !byType.has(t));
  const need = new Set<string>();
  // A wanted kind's ancestors, and the kinds its platform-made rule reads (and theirs).
  const roots = [...wanted, ...[...wanted].flatMap((t) => platformEvidenceKinds(byType.get(t)!))];
  for (const t of roots) {
    for (let k: CloudflareKind | undefined = byType.get(t); k; k = k.parent ? byType.get(k.parent) : undefined) need.add(k.listedType);
  }
  return { read: CLOUDFLARE_KINDS.filter((k) => need.has(k.listedType)), wanted, unknown };
}

export async function listCloudflare(ctx: ListerContext, target: CloudflareTarget, retryDelays?: readonly number[]): Promise<void> {
  const { scope } = ctx;
  const account = scope.scopeId;
  if (!ACCOUNT_ID.test(account)) throw new ListerConfigError(`cloudflare account ${JSON.stringify(account)} is not an account id`);
  if (!target.token) throw new ListerConfigError("cloudflare needs an API token (CLOUDFLARE_API_TOKEN); no configuration file is read");
  const base = (target.endpoint ?? CLOUDFLARE_API).replace(/\/+$/, "");
  const client = new Client(ctx, base, target.token, target.minIntervalMs ?? 250, retryDelays ?? [1000, 5000, 15000]);
  const { read, wanted, unknown } = kindsToRead(scope.types);
  const wantLocation = (l: string) => scope.locations === "*" || scope.locations.includes(l);
  noteTagFilter(ctx, "after the listing, to the tags Cloudflare returns (service tokens, Workers, DNS records)");

  for (const t of unknown) {
    ctx.coverage.push({ listedType: t, location: "*", verdict: "unsupported-kind", detail: "no Cloudflare list call for this kind" });
    ctx.notes.push({ code: "no-lister", listedType: t, message: `the Cloudflare lister has no kind ${t}; it lists ${CLOUDFLARE_KINDS.map((k) => k.listedType).join(", ")}` });
  }

  const items = new Map<string, Item[]>();
  /** Failures per kind, then per location (`*` when the location could not be known). */
  const failed = new Map<string, Map<string, Failure>>();
  const fail = (kind: string, location: string, f: Failure) => {
    const m = failed.get(kind) ?? new Map<string, Failure>();
    if (!m.has(location)) m.set(location, f);
    failed.set(kind, m);
  };
  let zonesRead = false;

  for (const kind of read) {
    if (kind.scope === "account" && !wantLocation(ACCOUNT_LOCATION)) continue;
    const found: Item[] = [];
    const parentFailed = kind.parent ? (failed.get(kind.parent) ?? new Map<string, Failure>()) : new Map<string, Failure>();
    for (const [loc, f] of parentFailed) fail(kind.listedType, loc, { verdict: "read-failed", detail: `its parent kind ${kind.parent} was not listed (${f.detail})` });
    const parents: Array<{ id?: string; location?: string }> = kind.parent
      ? (items.get(kind.parent) ?? []).filter((p) => !parentFailed.has(p.location) && !parentFailed.has("*")).map((p) => ({ id: p.id, location: p.location }))
      : [{}];
    for (const parent of parents) {
      const values: Record<string, string> = { account, ...(parent.id !== undefined ? { parent: parent.id } : {}) };
      const path = fillPath(kind.path, values);
      const query = Object.fromEntries(Object.entries(kind.query ?? {}).map(([k, v]) => [k, fill(v, values)]));
      const res = await client.read(kind, path, query);
      const where = parent.location ?? (kind.scope === "account" ? ACCOUNT_LOCATION : "*");
      if (!res.ok) {
        fail(kind.listedType, where, res.failure);
        const at = kind.parent ? ` under ${kind.parent} ${parent.id}` : "";
        ctx.notes.push({
          code: res.failure.verdict === "no-credentials" ? "no-credentials" : "read-failed",
          listedType: kind.listedType,
          ...(where !== "*" ? { location: where } : {}),
          message: res.notEnabled ? `${kind.listedType}: ${res.notEnabled} (${res.failure.detail})` : `${kind.listedType}${at} was not listed: ${res.failure.detail}`,
        });
        if (res.rateLimited) {
          ctx.notes.push({ code: "read-failed", message: "Cloudflare answered 429 (rate limited); the lister stopped, and every kind not yet read is read-failed. A 429 blocks the token's user for about five minutes; index again after that." });
        }
        continue;
      }
      if (kind.listedType === "zones") zonesRead = true;
      for (const raw of res.items) {
        if (kind.skip?.(raw)) continue;
        if (kind.shape === "singleton" && kind.present && !kind.present(raw)) continue;
        const id = "parent" in kind.id ? parent.id : raw[kind.id.field];
        if (typeof id !== "string" || id === "") continue;
        const nameValue = kind.nameField ? raw[kind.nameField] : undefined;
        const name = typeof nameValue === "string" ? nameValue : "parent" in kind.id ? id : undefined;
        const location = kind.scope === "account" ? ACCOUNT_LOCATION : (parent.location ?? name ?? id);
        found.push({ id, ...(name !== undefined ? { name } : {}), location, ...(parent.id !== undefined ? { parentId: parent.id } : {}), raw, observedAt: res.observedAt });
      }
    }
    // Only objects in a wanted location are kept, so only their children are read.
    items.set(kind.listedType, found.filter((i) => wantLocation(i.location)));
  }

  for (const kind of read) {
    if (!wanted.has(kind.listedType)) continue;
    const kindFailed = failed.get(kind.listedType) ?? new Map<string, Failure>();
    const wholeFailed = kindFailed.get("*");
    const madeBy = platformRule(kind, items, failed);
    if (madeBy.untold && (items.get(kind.listedType) ?? []).length > 0) {
      ctx.notes.push({ code: "read-failed", listedType: kind.listedType, message: `${kind.listedType}: which of these Cloudflare made was not told, because ${madeBy.untold}; none is marked platform-made` });
    }
    for (const item of items.get(kind.listedType) ?? []) {
      if (!wantLocation(item.location) || wholeFailed || kindFailed.has(item.location)) continue;
      const tags = cloudflareTags(kind, item.raw);
      if (scope.tagFilter && !Object.entries(scope.tagFilter).every(([k, v]) => tags[k] === v)) continue;
      let properties = item.raw;
      if (kind.detail) {
        const d = await client.detail(fillPath(kind.detail.path, { account, id: item.id }));
        if (d.failure) {
          ctx.notes.push({ code: "read-failed", listedType: kind.listedType, location: item.location, message: `${kind.listedType} ${item.id}: its ${kind.detail.as} were not read: ${d.failure}` });
        } else {
          properties = { ...properties, [kind.detail.as]: d.value };
        }
      }
      const values = { account, id: item.id, parent: item.parentId ?? "" };
      const nativeId = fill(kind.nativeId ?? "{id}", values);
      const cloudIds: CloudId[] = [{ kind: "provider-id", value: item.id }, ...(kind.importId ? [{ kind: "import-id" as const, value: fill(kind.importId, values) }] : [])];
      const platformMade = madeBy.test(item.raw);
      const markerValues = cloudflareMarkerValues(kind, item.raw);
      ctx.resources.push(
        buildResource(ctx, {
          listedType: kind.listedType,
          location: item.location,
          nativeId,
          cloudIds,
          tags,
          properties: maskBindings(properties) as Record<string, unknown>,
          observedAt: item.observedAt,
          labels: false,
          ...(kind.markerField ? { markerFields: [{ carrier: kind.markerField.carrier, values: markerValues }] } : {}),
          ...(platformMade ? { objectFacts: { platformMade } } : {}),
        }),
      );
    }
    pushCoverage(ctx.coverage, ctx, kind, kindFailed, items, zonesRead, wantLocation);
  }
}

/**
 * A row's platform-made rule, ready to test objects: the evidence sentence
 * for one that Cloudflare made, else undefined. `untold` says why the rule
 * could not be applied (a kind it reads was not listed).
 */
function platformRule(kind: CloudflareKind, items: Map<string, Item[]>, failed: Map<string, Map<string, Failure>>): { test: (o: Record<string, unknown>) => string | undefined; untold?: string } {
  const rule = kind.platformMade;
  if (!rule) return { test: () => undefined };
  if ("field" in rule) return { test: (o) => (o[rule.field] === rule.equals ? rule.evidence : undefined) };
  const missing = rule.hostOf.filter((h) => !items.has(h.listedType) || (failed.get(h.listedType)?.size ?? 0) > 0).map((h) => h.listedType);
  if (missing.length > 0) return { test: () => undefined, untold: `${missing.join(" and ")} ${missing.length === 1 ? "was" : "were"} not listed` };
  const hosts = rule.hostOf.map((h) => ({
    ...h,
    names: new Set((items.get(h.listedType) ?? []).map((i) => i.raw[h.field]).filter((v): v is string => typeof v === "string").map((v) => v.toLowerCase())),
  }));
  return {
    test: (o) => {
      const name = typeof o.name === "string" ? o.name.toLowerCase() : undefined;
      if (!name) return undefined;
      const h = hosts.find((x) => x.names.has(name) && x.recordTypes.includes(String(o.type)));
      return h ? `${h.evidence} ${name} (${h.listedType}); Cloudflare adds this record with the domain and removes it with the domain` : undefined;
    },
  };
}

function pushCoverage(
  coverage: CoverageEntry[],
  ctx: ListerContext,
  kind: CloudflareKind,
  kindFailed: Map<string, Failure>,
  items: Map<string, Item[]>,
  zonesRead: boolean,
  wantLocation: (l: string) => boolean,
): void {
  const { scope } = ctx;
  const entry = (location: string): CoverageEntry => {
    const f = kindFailed.get(location) ?? kindFailed.get("*");
    return { listedType: kind.listedType, location, ...(f ? { verdict: f.verdict, detail: f.detail } : listedVerdict(scope)) };
  };
  if (kind.scope === "account") {
    if (wantLocation(ACCOUNT_LOCATION)) coverage.push(entry(ACCOUNT_LOCATION));
    return;
  }
  // Zone kinds: one entry per zone asked for; with locations `*`, per zone
  // found, or one `*` entry when there is no zone or the zones were not read.
  if (scope.locations !== "*") {
    for (const l of scope.locations) if (l !== ACCOUNT_LOCATION) coverage.push(entry(l));
    return;
  }
  const zones = (items.get("zones") ?? []).map((z) => z.location);
  if (!zonesRead || zones.length === 0) {
    coverage.push(entry("*"));
    return;
  }
  for (const l of new Set(zones)) coverage.push(entry(l));
}
