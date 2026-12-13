/**
 * behold#1029: Azure, through Resource Graph: one KQL query per run, paged,
 * over the `Resources` table and, from `ResourceContainers`, the
 * subscription's resource groups and its own row
 * (`microsoft.resources/subscriptions`). A second query reads role
 * assignments from `AuthorizationResources`, the only table that holds them,
 * and keeps those scoped at or under a listed object ({@link listRoleAssignments}).
 * A third reads the custom role definitions from the same table and keeps
 * those assignable in the subscription ({@link listRoleDefinitions}).
 *
 * Resource Graph answers for every ARM type with one call shape, so coverage
 * is the scope's own types and locations, each `listed` (or `filtered` under
 * a tag filter, which goes into the query). Types are the lowercase ARM types
 * Resource Graph returns (`microsoft.storage/storageaccounts`).
 *
 * Every value that goes into the query (types, locations, tag keys and
 * values) is checked against a plain character set rather than escaped, so a
 * scope can never change the query's shape.
 *
 * The pinned floci-az (ghcr.io/lex00/floci-az, source 7f079c2) serves this
 * call: `POST /providers/Microsoft.ResourceGraph/resources`, the KQL subset
 * used here (`where`, `in~`, `union`, `project`, `order by`), and
 * `$top`/`$skipToken` paging (docs/services/resource-graph.md).
 */

import { buildResource, describeFailure, listedVerdict, noteTagFilter, withThrottleRetry, type ListerContext } from "./common";
import { resolveAzureToken, ListerConfigError, type CredentialChains } from "./credentials";
import { jsonBody, type TlsOptions, type WireResponse } from "./transport";
import type { CloudId } from "./types";

export interface AzureTarget {
  /** An emulator's ARM endpoint, e.g. `https://localhost:4577`. Absent means `https://management.azure.com`. */
  endpoint?: string;
  /** A bearer token for ARM. Required with an endpoint. */
  token?: string;
  tls?: TlsOptions;
}

export const RESOURCE_GRAPH_API_VERSION = "2022-10-01";
const RESOURCE_GROUP_TYPE = "microsoft.resources/subscriptions/resourcegroups";
/** The subscription's own row, from ResourceContainers. */
export const SUBSCRIPTION_TYPE = "microsoft.resources/subscriptions";
/** Role assignments live only in the AuthorizationResources table. */
export const ROLE_ASSIGNMENT_TYPE = "microsoft.authorization/roleassignments";
/** Role definitions live only in the AuthorizationResources table; custom ones are listed. */
export const ROLE_DEFINITION_TYPE = "microsoft.authorization/roledefinitions";
/** The types read from AuthorizationResources rather than Resources. */
const AUTHORIZATION_TYPES: ReadonlySet<string> = new Set([ROLE_ASSIGNMENT_TYPE, ROLE_DEFINITION_TYPE]);
const CONTAINER_TYPES = [RESOURCE_GROUP_TYPE, SUBSCRIPTION_TYPE];
const PAGE_SIZE = 1000;
const MAX_PAGES = 10_000;
const SAFE = /^[A-Za-z0-9._\-\/: ]+$/;
const PROJECTION = "| project id, name, type, kind, location, resourceGroup, subscriptionId, managedBy, tags, sku, plan, identity, zones, extendedLocation, properties";

function safe(what: string, value: string): string {
  if (!SAFE.test(value)) throw new ListerConfigError(`azure ${what} ${JSON.stringify(value)} has characters a Resource Graph query does not take from a flag`);
  return value;
}

function list(values: readonly string[], what: string): string {
  return values.map((v) => `'${safe(what, v)}'`).join(", ");
}

const wants = (scope: ListerContext["scope"], type: string): boolean => scope.types === "*" || scope.types.some((t) => t.toLowerCase() === type);

/** The scope's types that the Resources and ResourceContainers query answers (role assignments and definitions are not there). */
function resourceTypes(scope: ListerContext["scope"]): readonly string[] | "*" {
  return scope.types === "*" ? "*" : scope.types.filter((t) => !AUTHORIZATION_TYPES.has(t.toLowerCase()));
}

/**
 * The KQL for a scope, or undefined when the scope names no type the
 * Resources and ResourceContainers tables hold. Exported for tests.
 */
export function resourceGraphQuery(scope: ListerContext["scope"]): string | undefined {
  const types = resourceTypes(scope);
  if (types !== "*" && types.length === 0) return undefined;
  const lines: string[] = [];
  const containers = CONTAINER_TYPES.filter((t) => types === "*" || types.some((x) => x.toLowerCase() === t));
  lines.push(containers.length > 0 ? `Resources | union (ResourceContainers | where type in~ (${list(containers, "type")}))` : "Resources");
  if (types !== "*") lines.push(`| where type in~ (${list(types, "type")})`);
  if (scope.locations !== "*") lines.push(`| where location in~ (${list(scope.locations, "location")})`);
  for (const [k, v] of Object.entries(scope.tagFilter ?? {})) {
    lines.push(`| where tags['${safe("tag key", k)}'] == '${safe("tag value", v)}'`);
  }
  lines.push(PROJECTION);
  lines.push("| order by id asc");
  return lines.join("\n");
}

/** The KQL for the subscription's role assignments. Exported for tests. */
export function roleAssignmentQuery(): string {
  return [`AuthorizationResources`, `| where type =~ '${ROLE_ASSIGNMENT_TYPE}'`, PROJECTION, "| order by id asc"].join("\n");
}

/**
 * The KQL for the custom role definitions. Built-in roles are the platform's
 * and stay out. Exported for tests.
 */
export function roleDefinitionQuery(): string {
  return [`AuthorizationResources`, `| where type =~ '${ROLE_DEFINITION_TYPE}'`, `| where properties.type =~ 'CustomRole'`, PROJECTION, "| order by id asc"].join("\n");
}

/**
 * An id as ARM spells it: every resource-type segment after
 * `/providers/<namespace>/` starts lowercase. The AuthorizationResources
 * table spells a role assignment `.../Microsoft.Authorization/RoleAssignments/<guid>`
 * where ARM, and an import, take `.../roleAssignments/<guid>`.
 */
export function armSpelling(id: string): string {
  const parts = id.split("/");
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].toLowerCase() !== "providers" || i + 1 >= parts.length) continue;
    // parts[i + 1] is the namespace; types and names alternate after it.
    for (let j = i + 2; j < parts.length; j += 2) {
      if (parts[j].toLowerCase() === "providers") break;
      parts[j] = parts[j].charAt(0).toLowerCase() + parts[j].slice(1);
    }
  }
  return parts.join("/");
}

export function resourceGraphUrl(target: AzureTarget): string {
  const base = target.endpoint ?? "https://management.azure.com";
  const url = new URL("/providers/Microsoft.ResourceGraph/resources", base);
  url.searchParams.set("api-version", RESOURCE_GRAPH_API_VERSION);
  return url.toString();
}

function azureError(res: WireResponse): { code: string; message: string } {
  const body = jsonBody(res) as { error?: { code?: string; message?: string } } | undefined;
  return { code: body?.error?.code ?? "", message: body?.error?.message ?? "" };
}

type Row = Record<string, unknown>;
type QueryAnswer = { rows: Array<{ row: Row; observedAt: string }> } | { failed: { verdict: "no-credentials" | "read-failed"; detail: string } };

/** Every page of one query. */
async function queryAll(ctx: ListerContext, url: string, token: string, query: string, retryDelays?: readonly number[]): Promise<QueryAnswer> {
  const rows: Array<{ row: Row; observedAt: string }> = [];
  let skipToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = JSON.stringify({
      subscriptions: [ctx.scope.scopeId],
      query,
      options: { $top: PAGE_SIZE, resultFormat: "objectArray", ...(skipToken ? { $skipToken: skipToken } : {}) },
    });
    const send = () =>
      ctx.transport.send({
        substrate: "azure",
        method: "POST",
        url,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body,
      });
    const res = await withThrottleRetry(send, (r) => r.status === 429, retryDelays);
    const observedAt = ctx.now().toISOString();
    if (res.status >= 400) {
      const err = azureError(res);
      return { failed: { verdict: res.status === 401 || res.status === 403 ? "no-credentials" : "read-failed", detail: describeFailure(res, err.code, err.message) } };
    }
    const parsed = jsonBody(res) as { data?: unknown; $skipToken?: string; resultTruncated?: unknown } | undefined;
    for (const row of Array.isArray(parsed?.data) ? (parsed!.data as Row[]) : []) rows.push({ row, observedAt });
    skipToken = parsed?.$skipToken || undefined;
    // Truncated with no token to page on: rows are missing and cannot be read.
    if (!skipToken && String(parsed?.resultTruncated ?? "").toLowerCase() === "true") {
      return { failed: { verdict: "read-failed", detail: "Resource Graph truncated the result and gave no $skipToken to page on" } };
    }
    if (!skipToken) return { rows };
  }
  return { failed: { verdict: "read-failed", detail: `stopped after ${MAX_PAGES} pages with more to read` } };
}

function toFound(row: Row, observedAt: string, armId?: boolean): Parameters<typeof buildResource>[1] | undefined {
  const id = typeof row.id === "string" ? row.id : undefined;
  if (!id) return undefined;
  const type = String(row.type ?? "").toLowerCase();
  const loc = String(row.location ?? "").toLowerCase() || "global";
  const tags: Record<string, string> = {};
  if (row.tags && typeof row.tags === "object") {
    for (const [k, v] of Object.entries(row.tags as Record<string, unknown>)) tags[k] = String(v ?? "");
  }
  const { tags: _tags, ...properties } = row;
  const cloudIds: CloudId[] = [
    { kind: "provider-id", value: id },
    { kind: "provider-id", value: id.toLowerCase() },
  ];
  // The id to import, on every row: ARM's spelling for the authorization table, whose own
  // spelling (`RoleAssignments`) a provider refuses; the id as returned for every other table.
  cloudIds.push({ kind: "import-id", value: armId ? armSpelling(id) : id });
  return { listedType: type, location: loc, nativeId: id, cloudIds, tags, properties, observedAt, labels: false };
}

/** Whether `scope` is one of `anchors` or sits under one (ids compared lowercase). */
function underListed(scope: string, anchors: ReadonlySet<string>): boolean {
  let s = scope.toLowerCase().replace(/\/+$/, "");
  while (s) {
    if (anchors.has(s)) return true;
    const cut = s.lastIndexOf("/");
    if (cut <= 0) return false;
    s = s.slice(0, cut);
  }
  return false;
}

export async function listAzure(
  ctx: ListerContext,
  target: AzureTarget,
  chains: CredentialChains,
  retryDelays?: readonly number[],
): Promise<void> {
  const { scope } = ctx;
  safe("subscription", scope.scopeId);
  const query = resourceGraphQuery(scope);
  const token = await resolveAzureToken(target, chains);
  const url = resourceGraphUrl(target);
  noteTagFilter(ctx, "in the Resource Graph query");

  const types = resourceTypes(scope);
  const typesCovered = types === "*" ? ["*"] : [...types].map((t) => t.toLowerCase());
  const locationsCovered = scope.locations === "*" ? ["*"] : [...scope.locations].map((l) => l.toLowerCase());
  const found: Parameters<typeof buildResource>[1][] = [];
  if (query !== undefined) {
    const answer = await queryAll(ctx, url, token, query, retryDelays);
    if ("failed" in answer) {
      const { verdict, detail } = answer.failed;
      for (const t of typesCovered) for (const l of locationsCovered) ctx.coverage.push({ listedType: t, location: l, verdict, detail });
      ctx.notes.push({ code: verdict, message: `Resource Graph query on subscription ${scope.scopeId} failed: ${detail}` });
      if (wants(scope, ROLE_ASSIGNMENT_TYPE)) {
        ctx.coverage.push({ listedType: ROLE_ASSIGNMENT_TYPE, location: "*", verdict, detail: "role assignments are kept by the resources they are scoped to, and those were not listed" });
      }
      if (wants(scope, ROLE_DEFINITION_TYPE)) {
        ctx.coverage.push({ listedType: ROLE_DEFINITION_TYPE, location: "*", verdict, detail: `the Resource Graph query that runs before this one failed: ${detail}` });
      }
      return;
    }
    for (const { row, observedAt } of answer.rows) {
      const r = toFound(row, observedAt);
      if (r) found.push(r);
    }
    for (const t of typesCovered) for (const l of locationsCovered) ctx.coverage.push({ listedType: t, location: l, ...listedVerdict(scope) });
    if (found.length > 0) {
      ctx.notes.push({
        code: "needs-parent",
        message:
          "Resource Graph has no row for many child types (a storage account's containers, a Service Bus namespace's queues), so objects under a listed parent can be missing from this listing; with the azure lexicon installed, typing names those child types per parent and marks each unsupported-kind in the coverage",
      });
    }
  }

  if (wants(scope, ROLE_ASSIGNMENT_TYPE)) await listRoleAssignments(ctx, url, token, found, retryDelays);
  if (wants(scope, ROLE_DEFINITION_TYPE)) await listRoleDefinitions(ctx, url, token, found, retryDelays);
  for (const r of found) ctx.resources.push(buildResource(ctx, r));
}

/**
 * The role assignments scoped at or under an object this run listed (a
 * resource, a resource group, or the subscription's own row), read from the
 * AuthorizationResources table. The id is kept as the table spells it, and
 * ARM's spelling is an `import-id` beside it when the two differ.
 *
 * Coverage: when the subscription's row was listed, every assignment in the
 * subscription is under it, and the `"*"` entry covers role assignments as
 * it covers every type. Otherwise an exact `filtered` entry says that an
 * assignment on an object outside the listing was not kept.
 */
async function listRoleAssignments(
  ctx: ListerContext,
  url: string,
  token: string,
  found: Parameters<typeof buildResource>[1][],
  retryDelays?: readonly number[],
): Promise<void> {
  const { scope } = ctx;
  const answer = await queryAll(ctx, url, token, roleAssignmentQuery(), retryDelays);
  if ("failed" in answer) {
    const { verdict, detail } = answer.failed;
    ctx.coverage.push({ listedType: ROLE_ASSIGNMENT_TYPE, location: "*", verdict, detail });
    ctx.notes.push({ code: verdict, listedType: ROLE_ASSIGNMENT_TYPE, message: `the AuthorizationResources query for role assignments on subscription ${scope.scopeId} failed: ${detail}` });
    return;
  }
  const anchors = new Set(found.map((r) => r.nativeId.toLowerCase()));
  const before = found.length;
  const subscriptionId = `/subscriptions/${scope.scopeId}`.toLowerCase();
  let kept = 0;
  let left = 0;
  for (const { row, observedAt } of answer.rows) {
    const props = (row.properties ?? {}) as { scope?: unknown };
    const at = typeof props.scope === "string" ? props.scope : undefined;
    if (!at || !underListed(at, anchors)) {
      left++;
      continue;
    }
    const r = toFound(row, observedAt, true);
    if (r) {
      found.push(r);
      kept++;
    }
  }
  if (found.length > before) {
    ctx.notes.push({
      code: "import-id",
      listedType: ROLE_ASSIGNMENT_TYPE,
      message: `import a role assignment by its import-id cloud id (ARM's spelling, .../providers/Microsoft.Authorization/roleAssignments/<guid>); its native id keeps the authorization table's RoleAssignments spelling, which a provider refuses (${found.length - before} role assignments)`,
    });
  }
  const whole = anchors.has(subscriptionId) && !(scope.tagFilter && Object.keys(scope.tagFilter).length > 0);
  if (whole && scope.types === "*") return;
  if (whole) {
    ctx.coverage.push({ listedType: ROLE_ASSIGNMENT_TYPE, location: "*", ...listedVerdict(scope) });
    return;
  }
  ctx.coverage.push({
    listedType: ROLE_ASSIGNMENT_TYPE,
    location: "*",
    verdict: "filtered",
    detail: `only role assignments scoped at or under a listed resource, resource group or subscription are kept (${kept} kept, ${left} on objects outside this listing); list ${SUBSCRIPTION_TYPE} with every location to keep them all`,
  });
}

/** Whether a scope is the subscription or sits under it (ids compared lowercase). */
function inSubscription(at: string, subscriptionId: string): boolean {
  const s = at.toLowerCase().replace(/\/+$/, "");
  return s === subscriptionId || s.startsWith(`${subscriptionId}/`);
}

/**
 * The custom role definitions assignable in the subscription: an assignable
 * scope is the subscription or a scope under it (a resource group, a
 * resource). Built-in roles are the platform's and are left to it; the query
 * asks for custom roles and the rows are checked again here. The id is kept as
 * the table spells it (`.../RoleDefinitions/<guid>`), with ARM's spelling
 * (`roleDefinitions`) as the `import-id`.
 *
 * Coverage: an exact entry for the type when the query ran, `listed` (or
 * `filtered` under a tag filter, which keeps none, since role definitions
 * carry no tags), and the query's failure verdict when it was refused.
 */
async function listRoleDefinitions(
  ctx: ListerContext,
  url: string,
  token: string,
  found: Parameters<typeof buildResource>[1][],
  retryDelays?: readonly number[],
): Promise<void> {
  const { scope } = ctx;
  if (scope.tagFilter && Object.keys(scope.tagFilter).length > 0) {
    ctx.coverage.push({ listedType: ROLE_DEFINITION_TYPE, location: "*", verdict: "filtered", detail: `tag filter ${JSON.stringify(scope.tagFilter)} matches tagged objects, and role definitions carry no tags` });
    return;
  }
  const answer = await queryAll(ctx, url, token, roleDefinitionQuery(), retryDelays);
  if ("failed" in answer) {
    const { verdict, detail } = answer.failed;
    ctx.coverage.push({ listedType: ROLE_DEFINITION_TYPE, location: "*", verdict, detail });
    ctx.notes.push({ code: verdict, listedType: ROLE_DEFINITION_TYPE, message: `the AuthorizationResources query for custom role definitions on subscription ${scope.scopeId} failed: ${detail}` });
    return;
  }
  const subscriptionId = `/subscriptions/${scope.scopeId}`.toLowerCase();
  for (const { row, observedAt } of answer.rows) {
    if (String(row.type ?? "").toLowerCase() !== ROLE_DEFINITION_TYPE) continue;
    const props = (row.properties ?? {}) as { type?: unknown; assignableScopes?: unknown };
    if (String(props.type ?? "").toLowerCase() !== "customrole") continue;
    const scopes = Array.isArray(props.assignableScopes) ? props.assignableScopes.filter((s): s is string => typeof s === "string") : [];
    if (!scopes.some((s) => inSubscription(s, subscriptionId))) continue;
    const r = toFound(row, observedAt, true);
    if (r) found.push(r);
  }
  ctx.coverage.push({ listedType: ROLE_DEFINITION_TYPE, location: "*", verdict: "listed" });
}
