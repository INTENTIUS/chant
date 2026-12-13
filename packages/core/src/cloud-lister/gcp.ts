/**
 * behold#1029: GCP, through Cloud Asset Inventory's `searchAllResources` on
 * one project, paged.
 *
 * Nothing is enabled for the person. The Cloud Asset API has to be on before
 * a project can be searched, and turning it on changes the project. When the
 * search answers SERVICE_DISABLED, the lister lists nothing for the project,
 * marks every coverage entry `read-failed`, and puts the enable command in a
 * note for the person to run. The guard (packages/core/src/cloud-lister/guard.ts) admits no
 * Service Usage call at all, so the lister could not enable it if it tried.
 *
 * A second search, `searchAllIamPolicies` on the same project, reads the
 * IAM policies of the listed resources: member grants appear in no resource
 * listing. Each listed resource with a policy carries its bindings as
 * `facts.accessBindings`. The scope gains the project's id and number, read
 * off the results, because asset names use one or the other by type.
 *
 * Types go in `assetTypes`, a tag filter in the query as `labels.KEY=VALUE`
 * terms. Locations are filtered here, after the search, because floci-gcp's
 * query subset has no location term.
 *
 * The pinned floci-gcp (ghcr.io/lex00/floci-gcp, source 641e6e8) serves this
 * call under the path prefix `/cloudasset` (pass `http://localhost:4588/cloudasset`
 * as the endpoint), for project scopes only, over the assets of four
 * services (Compute, Cloud Storage, IAM, Pub/Sub), with SERVICE_DISABLED
 * answered as GCP answers it when its Service Usage enforcement is on.
 */

import { buildResource, describeFailure, listedVerdict, noteTagFilter, withThrottleRetry, type ListerContext } from "./common";
import { resolveGcpToken, ListerConfigError, type CredentialChains } from "./credentials";
import { jsonBody, type TlsOptions, type WireResponse } from "./transport";
import type { CloudId, ListedAccessBinding } from "./types";

export interface GcpTarget {
  /** An emulator's Cloud Asset base, e.g. `http://localhost:4588/cloudasset`. Absent means `https://cloudasset.googleapis.com`. */
  endpoint?: string;
  /** An OAuth access token; `null` sends none (an emulator with IAM enforcement off). Required with an endpoint. */
  token?: string | null;
  tls?: TlsOptions;
}

const PAGE_SIZE = 500;
const MAX_PAGES = 10_000;
const PROJECT = /^[A-Za-z0-9._:-]+$/;
const LABEL_PART = /^[A-Za-z0-9_\-]+$/;

export function enableCommand(project: string): string {
  return `gcloud services enable cloudasset.googleapis.com --project=${project}`;
}

export function searchUrl(
  target: GcpTarget,
  project: string,
  params: { assetTypes?: readonly string[]; query?: string; pageToken?: string },
  method: "searchAllResources" | "searchAllIamPolicies" = "searchAllResources",
): string {
  const base = (target.endpoint ?? "https://cloudasset.googleapis.com").replace(/\/+$/, "");
  const url = new URL(`${base}/v1/projects/${encodeURIComponent(project)}:${method}`);
  for (const t of params.assetTypes ?? []) url.searchParams.append("assetTypes", t);
  if (params.query) url.searchParams.set("query", params.query);
  url.searchParams.set("pageSize", String(PAGE_SIZE));
  if (params.pageToken) url.searchParams.set("pageToken", params.pageToken);
  return url.toString();
}

/** The `query` for a tag filter, or undefined. Exported for tests. */
export function labelQuery(filter: Readonly<Record<string, string>> | undefined): string | undefined {
  const entries = Object.entries(filter ?? {});
  if (entries.length === 0) return undefined;
  return entries
    .map(([k, v]) => {
      if (!LABEL_PART.test(k) || !LABEL_PART.test(v)) throw new ListerConfigError(`gcp label filter ${k}=${v} is not a plain label key and value`);
      return `labels.${k}=${v}`;
    })
    .join(" AND ");
}

interface GcpError {
  status: string;
  message: string;
  reasons: string[];
}

function gcpError(res: WireResponse): GcpError {
  const body = jsonBody(res) as
    | { error?: { status?: string; message?: string; details?: Array<{ reason?: string }>; errors?: Array<{ reason?: string }> } }
    | Array<{ error?: { status?: string; message?: string; details?: Array<{ reason?: string }> } }>
    | undefined;
  const e = Array.isArray(body) ? body[0]?.error : body?.error;
  const reasons = [...(e?.details ?? []), ...((e as { errors?: Array<{ reason?: string }> } | undefined)?.errors ?? [])]
    .map((d) => d.reason ?? "")
    .filter(Boolean);
  return { status: e?.status ?? "", message: e?.message ?? "", reasons };
}

export function isServiceDisabled(res: WireResponse): boolean {
  if (res.status !== 403) return false;
  const err = gcpError(res);
  return err.reasons.includes("SERVICE_DISABLED") || err.reasons.includes("accessNotConfigured") || /has not been used in project|is disabled/i.test(err.message);
}

export async function listGcp(
  ctx: ListerContext,
  target: GcpTarget,
  chains: CredentialChains,
  retryDelays?: readonly number[],
): Promise<void> {
  const { scope } = ctx;
  if (!PROJECT.test(scope.scopeId)) throw new ListerConfigError(`gcp project ${JSON.stringify(scope.scopeId)} is not a project id`);
  const token = await resolveGcpToken(target, chains);
  const query = labelQuery(scope.tagFilter);
  let assetTypes = scope.types === "*" ? undefined : [...scope.types];
  const wantLocations = scope.locations === "*" ? undefined : new Set(scope.locations.map((l) => l.toLowerCase()));
  let typesCovered = scope.types === "*" ? ["*"] : [...scope.types];
  const locationsCovered = scope.locations === "*" ? ["*"] : [...scope.locations].map((l) => l.toLowerCase());
  noteTagFilter(ctx, "as labels terms in the Cloud Asset query");

  const found: Parameters<typeof buildResource>[1][] = [];
  const searched = new Set<string>();
  const parents = new Map<string, { name: string; assetType: string }>();
  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = searchUrl(target, scope.scopeId, { assetTypes, query, pageToken });
    const headers: Record<string, string> = { accept: "application/json" };
    if (token !== null) headers.authorization = `Bearer ${token}`;
    const res = await withThrottleRetry(
      () => ctx.transport.send({ substrate: "gcp", method: "GET", url, headers }),
      (r) => r.status === 429,
      retryDelays,
    );
    const observedAt = ctx.now().toISOString();
    if (res.status >= 400) {
      const err = gcpError(res);
      const detail = describeFailure(res, err.status, err.message);
      if (isServiceDisabled(res)) {
        const why = `Cloud Asset API is disabled on project ${scope.scopeId}`;
        for (const t of typesCovered) for (const l of locationsCovered) ctx.coverage.push({ listedType: t, location: l, verdict: "read-failed", detail: why });
        ctx.notes.push({
          code: "api-disabled",
          message: `${why}, so nothing was listed for it. chant never enables an API; enabling it changes the project. To list it, run the command yourself and index again.`,
          command: enableCommand(scope.scopeId),
        });
        return;
      }
      // A named type the search does not serve fails the whole call: mark it, and search again without it.
      const unsupported = page === 0 && assetTypes ? unsupportedTypes(res, assetTypes) : [];
      if (unsupported.length > 0) {
        for (const t of unsupported) {
          for (const l of locationsCovered) ctx.coverage.push({ listedType: t, location: l, verdict: "unsupported-kind", detail });
          ctx.notes.push({ code: "no-lister", listedType: t, message: `Cloud Asset search does not serve ${t}, so it is not listed: ${detail}` });
        }
        assetTypes = assetTypes!.filter((t) => !unsupported.includes(t));
        typesCovered = typesCovered.filter((t) => !unsupported.includes(t));
        if (assetTypes.length === 0) return;
        page = -1;
        continue;
      }
      const verdict = res.status === 401 || res.status === 403 ? "no-credentials" : "read-failed";
      for (const t of typesCovered) for (const l of locationsCovered) ctx.coverage.push({ listedType: t, location: l, verdict, detail });
      ctx.notes.push({ code: verdict === "no-credentials" ? "no-credentials" : "read-failed", message: `searchAllResources on project ${scope.scopeId} failed: ${detail}` });
      return;
    }
    const parsed = jsonBody(res) as { results?: Array<Record<string, unknown>>; nextPageToken?: string } | undefined;
    for (const r of parsed?.results ?? []) {
      const name = typeof r.name === "string" ? r.name : undefined;
      const assetType = typeof r.assetType === "string" ? r.assetType : undefined;
      if (!name || !assetType) continue;
      searched.add(name);
      if (typeof r.parentFullResourceName === "string" && typeof r.parentAssetType === "string") {
        parents.set(name, { name: r.parentFullResourceName, assetType: r.parentAssetType });
      }
      const location = (typeof r.location === "string" && r.location ? r.location : "global").toLowerCase();
      if (wantLocations && !wantLocations.has(location)) continue;
      const tags: Record<string, string> = {};
      if (r.labels && typeof r.labels === "object") {
        for (const [k, v] of Object.entries(r.labels as Record<string, unknown>)) tags[k] = String(v ?? "");
      }
      const cloudIds: CloudId[] = [{ kind: "provider-id", value: name }];
      const attrs = r.additionalAttributes as Record<string, unknown> | undefined;
      if (attrs && typeof attrs.selfLink === "string") cloudIds.push({ kind: "self-link", value: attrs.selfLink });
      const { labels: _labels, ...properties } = r;
      learnProject(ctx, r);
      found.push({ listedType: assetType, location, nativeId: name, cloudIds, tags, properties, observedAt, labels: true });
    }
    pageToken = parsed?.nextPageToken || undefined;
    if (!pageToken) break;
    if (page === MAX_PAGES - 1) {
      const detail = `searchAllResources stopped after ${MAX_PAGES} pages with more to read`;
      for (const t of typesCovered) for (const l of locationsCovered) ctx.coverage.push({ listedType: t, location: l, verdict: "read-failed", detail });
      ctx.notes.push({ code: "read-failed", message: `${detail} on project ${scope.scopeId}; nothing was kept` });
      return;
    }
  }
  const live = dropOrphans(ctx, found, searched, parents, assetTypes);
  if (live.length > 0) await attachIamPolicies(ctx, target, token, assetTypes, live, retryDelays);
  for (const r of live) ctx.resources.push(buildResource(ctx, r));
  for (const t of typesCovered) for (const l of locationsCovered) ctx.coverage.push({ listedType: t, location: l, ...listedVerdict(scope) });
  if (scope.types === "*") {
    ctx.notes.push({
      code: "no-lister",
      message:
        "searchAllResources serves only Cloud Asset's searchable asset types, so an object of any other type is in no listing although the coverage reads listed; name the types with --types and a type the search does not serve is marked unsupported-kind",
    });
  }
}

/** The named asset types an INVALID_ARGUMENT answer says the search does not serve. */
export function unsupportedTypes(res: WireResponse, named: readonly string[]): string[] {
  if (res.status !== 400) return [];
  const m = /No supported asset type matches:\s*(.+?)\.(?:\s|$)/.exec(gcpError(res).message);
  if (!m) return [];
  const said = m[1]!.split(/[,\s]+/).filter(Boolean);
  return named.filter((t) => said.includes(t));
}

/** The note code for child rows dropped because their parent is not in the listing. */
export const ORPHANED_NOTE = "orphaned-child";

/**
 * The listed rows less those whose parent is absent from the same search.
 * Cloud Asset keeps a deleted parent's children for a long while after the
 * parent itself is gone (a deleted secret's versions), so such a row is not
 * a live object. A parent is judged absent only when it is in the project
 * and the search covered its asset type (every type, or the type named);
 * otherwise the row stays. Asset
 * names spell the project by id or by number, so both sides are compared
 * with the id turned into the number. One `orphaned-child` note per type
 * gives the count and an example.
 */
function dropOrphans(
  ctx: ListerContext,
  found: Found[],
  searched: ReadonlySet<string>,
  parents: ReadonlyMap<string, { name: string; assetType: string }>,
  assetTypes: readonly string[] | undefined,
): Found[] {
  const { projectId, projectNumber } = ctx.scope;
  // Under a label filter an unlabelled parent is missing from the search without being gone.
  if (ctx.scope.tagFilter && Object.keys(ctx.scope.tagFilter).length > 0) return found;
  const canon = (n: string) => (projectId && projectNumber ? n.split(`/projects/${projectId}/`).join(`/projects/${projectNumber}/`).replace(new RegExp(`/projects/${projectId}$`), `/projects/${projectNumber}`) : n);
  const present = new Set([...searched].map(canon));
  const ids = [projectNumber, projectId, ctx.scope.scopeId].filter((x): x is string => !!x);
  const inProject = (n: string) => ids.some((id) => n.includes(`/projects/${id}/`) || n.endsWith(`/projects/${id}`));
  const dropped = new Map<string, string[]>();
  const live = found.filter((r) => {
    const parent = parents.get(r.nativeId);
    if (!parent) return true;
    if (assetTypes && !assetTypes.includes(parent.assetType)) return true;
    const p = canon(parent.name);
    // A parent outside the project (its folder or organization) is never in a project's search.
    if (!inProject(p)) return true;
    if (present.has(p)) return true;
    const list = dropped.get(r.listedType) ?? [];
    list.push(r.nativeId);
    dropped.set(r.listedType, list);
    return false;
  });
  for (const [type, names] of [...dropped].sort(([a], [b]) => (a < b ? -1 : 1))) {
    ctx.notes.push({
      code: ORPHANED_NOTE,
      listedType: type,
      message: `${names.length} ${type} row(s) were left out because their parent is not in this listing (the inventory keeps a deleted parent's children for a while), for example ${names[0]}`,
    });
  }
  return live;
}

const NUMBER = /^\d+$/;

/**
 * Fills the scope's project id and number from a search result: every result
 * names its project by number (`project: "projects/123456789012"`), and the
 * project's own asset carries its id (`additionalAttributes.projectId`). The
 * scope id is whichever the run was given.
 */
function learnProject(ctx: ListerContext, r: Record<string, unknown>): void {
  const scope = ctx.scope;
  if (NUMBER.test(scope.scopeId)) scope.projectNumber ??= scope.scopeId;
  else scope.projectId ??= scope.scopeId;
  const project = typeof r.project === "string" ? /^projects\/(\d+)$/.exec(r.project)?.[1] : undefined;
  if (project && !scope.projectNumber) scope.projectNumber = project;
  if (r.assetType === "cloudresourcemanager.googleapis.com/Project") {
    const id = (r.additionalAttributes as Record<string, unknown> | undefined)?.projectId;
    if (typeof id === "string" && id && !scope.projectId) scope.projectId = id;
  }
}

type Found = Parameters<typeof buildResource>[1];

/**
 * The IAM policy of every listed resource that has one, from Cloud Asset's
 * `searchAllIamPolicies` on the same project: each binding's role and
 * members, kept on the resource as `accessBindings`. A member grant is in no
 * resource listing, only here. A policy on a resource this run did not list
 * is dropped. When the search fails, a note says the grants were not read,
 * so a resource without bindings is not read as having none.
 */
async function attachIamPolicies(
  ctx: ListerContext,
  target: GcpTarget,
  token: string | null,
  assetTypes: readonly string[] | undefined,
  found: Found[],
  retryDelays?: readonly number[],
): Promise<void> {
  const { scope } = ctx;
  const byName = new Map(found.map((r) => [r.nativeId, r]));
  const bindings = new Map<string, ListedAccessBinding[]>();
  let pageToken: string | undefined;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) {
      ctx.notes.push({ code: "read-failed", message: `searchAllIamPolicies on project ${scope.scopeId} stopped after ${MAX_PAGES} pages with more to read; access bindings are incomplete` });
      break;
    }
    const url = searchUrl(target, scope.scopeId, { assetTypes, pageToken }, "searchAllIamPolicies");
    const headers: Record<string, string> = { accept: "application/json" };
    if (token !== null) headers.authorization = `Bearer ${token}`;
    const res = await withThrottleRetry(() => ctx.transport.send({ substrate: "gcp", method: "GET", url, headers }), (r) => r.status === 429, retryDelays);
    if (res.status >= 400) {
      const err = gcpError(res);
      const detail = describeFailure(res, err.status, err.message);
      ctx.notes.push({
        code: res.status === 401 || res.status === 403 ? "no-credentials" : "read-failed",
        message: `searchAllIamPolicies on project ${scope.scopeId} failed (${detail}), so no resource carries access bindings; that says nothing about its grants`,
      });
      return;
    }
    const parsed = jsonBody(res) as { results?: Array<Record<string, unknown>>; nextPageToken?: string } | undefined;
    for (const r of parsed?.results ?? []) {
      const resource = typeof r.resource === "string" ? r.resource : undefined;
      if (!resource || !byName.has(resource)) continue;
      const policy = r.policy as { bindings?: Array<{ role?: unknown; members?: unknown; condition?: { expression?: unknown } }> } | undefined;
      for (const b of policy?.bindings ?? []) {
        if (typeof b.role !== "string" || !Array.isArray(b.members)) continue;
        const members = b.members.filter((m): m is string => typeof m === "string").sort();
        const condition = typeof b.condition?.expression === "string" ? b.condition.expression : undefined;
        const list = bindings.get(resource) ?? [];
        list.push({ role: b.role, members, ...(condition ? { condition } : {}) });
        bindings.set(resource, list);
      }
    }
    pageToken = parsed?.nextPageToken || undefined;
    if (!pageToken) break;
  }
  for (const [name, list] of bindings) {
    list.sort((a, b) => (a.role !== b.role ? (a.role < b.role ? -1 : 1) : (a.condition ?? "").localeCompare(b.condition ?? "")));
    byName.get(name)!.objectFacts = { accessBindings: list };
  }
}
