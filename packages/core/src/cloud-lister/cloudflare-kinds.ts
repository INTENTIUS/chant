/**
 * The Cloudflare kinds the lister reads, one row each. Adding a kind is a
 * row here, not code in ./cloudflare.ts.
 *
 * Cloudflare has no single inventory API: every kind has its own list call
 * under `/accounts/{account}/` or `/zones/{zone}/`, and some kinds list only
 * under a parent (a Worker's cron triggers, a namespace's keys, a queue's
 * consumers, a list's items, a zone's DNS records). A row names its list
 * path, where the id and name are in each object, its parent, and how the
 * call pages.
 *
 * `measured: true` rows were listed against a real account and one of its
 * zones on 2026-12-13 (the small Cold Start estate, 14 account resources and
 * 16 in the zone, provider cloudflare/cloudflare 5.30.0), and every one of
 * their `importId` templates was imported with `terraform import` against
 * it, except the zone's own (the estate reads its zone as a data source).
 *
 * Ownership: almost nothing carries tags. Where an object has a field a
 * marker could be written in instead (a DNS record's `comment`, a list's
 * `description`, a KV key's `metadata`), the row names it in `markerField`.
 * Its values are read for markers only, never into `tags`, and the marker
 * fact says which field it came from (`carrier`), so a reader can tell a
 * marker in a comment from one in a tag.
 *
 * Objects Cloudflare makes itself (managed rulesets, the DNS record a Worker
 * or R2 custom domain adds for its host) are listed like any other and carry
 * `platformMade` in their facts, with the evidence; see {@link PlatformMade}.
 *
 * `listedType` is the list path with its parameters left out, as the API
 * names it (`workers/scripts`, `storage/kv/namespaces/keys`). `terraform`
 * is the provider v5 type the kind corresponds to; it is data for the
 * engine's join, and the lister does not use it (a v4 configuration names
 * some kinds differently).
 */

/** A field holding free text or a metadata object a marker could be written in, read for markers only. */
export interface CloudflareMarkerField {
  field: string;
  /** `text`: `key=value` pairs in free text. `map`: a `{k: v}` object. */
  shape: "text" | "map";
  /** What the field is, as the marker fact names it. */
  carrier: "comment" | "description" | "metadata";
}

/**
 * How the listing tells an object Cloudflare made from one a person made.
 *
 *  - `field`: the object says so itself (a ruleset's `kind` is `managed`).
 *  - `hostOf`: a DNS record whose name is the host of a listed custom domain
 *    and whose type is the one that domain adds. The record's own fields were
 *    not seen to say so, so the evidence is the domain; the kinds named are
 *    read whenever this row is, and when one of them was not listed the
 *    records are left unmarked and a note says so.
 */
export type PlatformMade =
  | { field: string; equals: string; evidence: string }
  | { hostOf: ReadonlyArray<{ listedType: string; field: string; recordTypes: readonly string[]; evidence: string }> };

/** Where one object's id comes from. */
export type CloudflareId =
  | { field: string }
  /** A singleton under a parent (a Worker's schedules): the parent's id. */
  | { parent: true };

export interface CloudflareKind {
  listedType: string;
  /** `account`: located at `account`. `zone`: located at the zone's name (a zone is located at its own name). */
  scope: "account" | "zone";
  /**
   * The list call's path. `{account}` is the scope's account id, `{parent}`
   * the parent object's id. Every path here is a GET, and the read-only guard
   * admits exactly these paths (./guard.ts).
   */
  path: string;
  /** Fixed query parameters: the tunnel row's `is_deleted=false`, the zone row's account filter. */
  query?: Readonly<Record<string, string>>;
  /** The parent kind's `listedType`: this kind is listed once per parent object. */
  parent?: string;
  /** `list` (the default): `result` (or `result[resultField]`) is an array. `singleton`: `result` is one object per parent. */
  shape?: "list" | "singleton";
  /** The array sits at `result[resultField]` rather than `result` (R2: `buckets`). */
  resultField?: string;
  id: CloudflareId;
  /** The field holding the name a person knows the object by. */
  nameField?: string;
  /** A singleton exists only when this holds (a Worker with no schedules has no cron trigger). */
  present?: (obj: Record<string, unknown>) => boolean;
  /** Objects to leave out: tombstones a list call still returns. */
  skip?: (obj: Record<string, unknown>) => boolean;
  /** `page`: `page` and `result_info.total_pages`. `cursor`: `cursor` and `result_info.cursor` (or `cursors.after`). `none`: one call. */
  paging: "page" | "cursor" | "none";
  /** Where the object keeps tags: a `{k: v}` map, or a list of `k=v` strings. */
  tags?: { field: string; shape: "map" | "list" };
  /** A field read for markers when the tags hold none. */
  markerField?: CloudflareMarkerField;
  /** How to tell an object Cloudflare made. */
  platformMade?: PlatformMade;
  /** One more GET per object, merged into its properties under `as` (a Worker's settings, which hold its bindings). */
  detail?: { path: string; as: string };
  /** The native id: `{id}` (the default), or `{parent}/{id}` where the id is unique only within the parent. */
  nativeId?: string;
  /**
   * The `terraform import` id. `{account}`, `{parent}` and `{id}` as above.
   * Absent when the list does not say which of two forms an object takes
   * (an Access application's import id is `zones/...` or `accounts/...` by
   * the scope it was made in, and the account's list returns both): the
   * consumer renders it from the configuration.
   */
  importId?: string;
  /** Cloudflare error codes that mean the product is not enabled on the account (not a permission refusal). */
  notEnabled?: { codes: readonly number[]; message: string };
  /** The provider v5 type, for the engine's join. Unused by the lister. */
  terraform: string;
  measured: boolean;
}

const deletedAt = (o: Record<string, unknown>) => o.deleted_at !== null && o.deleted_at !== undefined && o.deleted_at !== "";

export const CLOUDFLARE_KINDS: readonly CloudflareKind[] = [
  {
    listedType: "workers/scripts",
    scope: "account",
    path: "/accounts/{account}/workers/scripts",
    id: { field: "id" },
    nameField: "id",
    paging: "none",
    tags: { field: "tags", shape: "list" },
    detail: { path: "/accounts/{account}/workers/scripts/{id}/settings", as: "settings" },
    importId: "{account}/{id}",
    terraform: "cloudflare_workers_script",
    measured: true,
  },
  {
    listedType: "workers/scripts/schedules",
    scope: "account",
    path: "/accounts/{account}/workers/scripts/{parent}/schedules",
    parent: "workers/scripts",
    shape: "singleton",
    id: { parent: true },
    present: (o) => Array.isArray(o.schedules) && o.schedules.length > 0,
    paging: "none",
    importId: "{account}/{id}",
    terraform: "cloudflare_workers_cron_trigger",
    measured: true,
  },
  {
    listedType: "workers/scripts/subdomain",
    scope: "account",
    path: "/accounts/{account}/workers/scripts/{parent}/subdomain",
    parent: "workers/scripts",
    shape: "singleton",
    id: { parent: true },
    present: (o) => o.enabled === true || o.previews_enabled === true,
    paging: "none",
    importId: "{account}/{id}",
    terraform: "cloudflare_workers_script_subdomain",
    measured: true,
  },
  {
    listedType: "storage/kv/namespaces",
    scope: "account",
    path: "/accounts/{account}/storage/kv/namespaces",
    id: { field: "id" },
    nameField: "title",
    paging: "page",
    importId: "{account}/{id}",
    terraform: "cloudflare_workers_kv_namespace",
    measured: true,
  },
  {
    listedType: "storage/kv/namespaces/keys",
    scope: "account",
    path: "/accounts/{account}/storage/kv/namespaces/{parent}/keys",
    parent: "storage/kv/namespaces",
    id: { field: "name" },
    nameField: "name",
    paging: "cursor",
    markerField: { field: "metadata", shape: "map", carrier: "metadata" },
    nativeId: "{parent}/{id}",
    importId: "{account}/{parent}/{id}",
    terraform: "cloudflare_workers_kv",
    measured: true,
  },
  {
    listedType: "d1/database",
    scope: "account",
    path: "/accounts/{account}/d1/database",
    id: { field: "uuid" },
    nameField: "name",
    paging: "page",
    importId: "{account}/{id}",
    terraform: "cloudflare_d1_database",
    measured: true,
  },
  {
    listedType: "queues",
    scope: "account",
    path: "/accounts/{account}/queues",
    id: { field: "queue_id" },
    nameField: "queue_name",
    paging: "page",
    importId: "{account}/{id}",
    terraform: "cloudflare_queue",
    measured: true,
  },
  {
    listedType: "queues/consumers",
    scope: "account",
    path: "/accounts/{account}/queues/{parent}/consumers",
    parent: "queues",
    id: { field: "consumer_id" },
    nameField: "script",
    paging: "page",
    importId: "{account}/{parent}/{id}",
    terraform: "cloudflare_queue_consumer",
    measured: true,
  },
  {
    listedType: "r2/buckets",
    scope: "account",
    path: "/accounts/{account}/r2/buckets",
    resultField: "buckets",
    id: { field: "name" },
    nameField: "name",
    paging: "cursor",
    importId: "{account}/{id}/default",
    notEnabled: { codes: [10042], message: "R2 is not enabled on the account; it is enabled in the Cloudflare dashboard, and chant enables nothing" },
    terraform: "cloudflare_r2_bucket",
    measured: true,
  },
  {
    // A bucket's custom domains: `result.domains`, keyed by the host, with no id of their own.
    listedType: "r2/buckets/domains/custom",
    scope: "account",
    path: "/accounts/{account}/r2/buckets/{parent}/domains/custom",
    parent: "r2/buckets",
    resultField: "domains",
    id: { field: "domain" },
    nameField: "domain",
    paging: "none",
    nativeId: "{parent}/{id}",
    importId: "{account}/{parent}/{id}",
    terraform: "cloudflare_r2_custom_domain",
    measured: true,
  },
  {
    listedType: "access/groups",
    scope: "account",
    path: "/accounts/{account}/access/groups",
    id: { field: "id" },
    nameField: "name",
    paging: "page",
    importId: "accounts/{account}/{id}",
    terraform: "cloudflare_zero_trust_access_group",
    measured: true,
  },
  {
    listedType: "access/service_tokens",
    scope: "account",
    path: "/accounts/{account}/access/service_tokens",
    id: { field: "id" },
    nameField: "name",
    paging: "page",
    tags: { field: "tags", shape: "map" },
    importId: "accounts/{account}/{id}",
    terraform: "cloudflare_zero_trust_access_service_token",
    measured: true,
  },
  {
    // The account's list returned an application made with a zone_id too, and
    // says nothing of the scope it was made in, so no import id is emitted.
    listedType: "access/apps",
    scope: "account",
    path: "/accounts/{account}/access/apps",
    id: { field: "id" },
    nameField: "name",
    paging: "page",
    terraform: "cloudflare_zero_trust_access_application",
    measured: true,
  },
  {
    listedType: "rules/lists",
    scope: "account",
    path: "/accounts/{account}/rules/lists",
    id: { field: "id" },
    nameField: "name",
    paging: "none",
    markerField: { field: "description", shape: "text", carrier: "description" },
    importId: "{account}/{id}",
    terraform: "cloudflare_list",
    measured: true,
  },
  {
    listedType: "rules/lists/items",
    scope: "account",
    path: "/accounts/{account}/rules/lists/{parent}/items",
    parent: "rules/lists",
    id: { field: "id" },
    paging: "cursor",
    importId: "{account}/{parent}/{id}",
    terraform: "cloudflare_list_item",
    measured: true,
  },
  {
    listedType: "cfd_tunnel",
    scope: "account",
    path: "/accounts/{account}/cfd_tunnel",
    query: { is_deleted: "false" },
    skip: deletedAt,
    id: { field: "id" },
    nameField: "name",
    paging: "page",
    importId: "{account}/{id}",
    terraform: "cloudflare_zero_trust_tunnel_cloudflared",
    measured: true,
  },
  {
    // Located at the account, though each names its zone (`zone_id`, `zone_name`).
    listedType: "workers/domains",
    scope: "account",
    path: "/accounts/{account}/workers/domains",
    id: { field: "id" },
    nameField: "hostname",
    paging: "page",
    importId: "{account}/{id}",
    terraform: "cloudflare_workers_custom_domain",
    measured: true,
  },
  {
    listedType: "zones",
    scope: "zone",
    path: "/zones",
    query: { "account.id": "{account}" },
    id: { field: "id" },
    nameField: "name",
    paging: "page",
    // Listed; the import id was not tried (the estate reads its zone as a data source).
    importId: "{id}",
    terraform: "cloudflare_zone",
    measured: true,
  },
  {
    listedType: "zones/dns_records",
    scope: "zone",
    path: "/zones/{parent}/dns_records",
    parent: "zones",
    id: { field: "id" },
    nameField: "name",
    paging: "page",
    // Tags are refused on the Free plan (error 9300, a quota of 0); `comment` is free text on every plan.
    tags: { field: "tags", shape: "list" },
    markerField: { field: "comment", shape: "text", carrier: "comment" },
    platformMade: {
      hostOf: [
        { listedType: "workers/domains", field: "hostname", recordTypes: ["AAAA"], evidence: "the host of Worker custom domain" },
        { listedType: "r2/buckets/domains/custom", field: "domain", recordTypes: ["CNAME"], evidence: "the host of R2 custom domain" },
      ],
    },
    importId: "{parent}/{id}",
    terraform: "cloudflare_dns_record",
    measured: true,
  },
  {
    listedType: "zones/workers/routes",
    scope: "zone",
    path: "/zones/{parent}/workers/routes",
    parent: "zones",
    id: { field: "id" },
    nameField: "pattern",
    paging: "none",
    importId: "{parent}/{id}",
    terraform: "cloudflare_workers_route",
    measured: true,
  },
  {
    // Cloudflare's managed rulesets are listed beside the zone's own; `kind` tells them apart.
    listedType: "zones/rulesets",
    scope: "zone",
    path: "/zones/{parent}/rulesets",
    parent: "zones",
    id: { field: "id" },
    nameField: "name",
    paging: "none",
    platformMade: { field: "kind", equals: "managed", evidence: "its kind is managed: Cloudflare made it and keeps it" },
    importId: "zones/{parent}/{id}",
    terraform: "cloudflare_ruleset",
    measured: true,
  },
];

/** The kinds a row's platform-made rule reads its evidence from. */
export function platformEvidenceKinds(kind: CloudflareKind): string[] {
  const p = kind.platformMade;
  return p && "hostOf" in p ? p.hostOf.map((h) => h.listedType) : [];
}

/** Query parameters a list call may carry: paging and the rows' fixed filters. */
export const CLOUDFLARE_QUERY_PARAMS: readonly string[] = ["page", "per_page", "cursor", ...new Set(CLOUDFLARE_KINDS.flatMap((k) => Object.keys(k.query ?? {})))];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Every path the lister may GET, as patterns: each row's list path and
 * detail path, a parameter matching one path segment. Matched at the end of
 * the URL's path, so a base path in front (`/client/v4`, a mock's prefix)
 * does not matter.
 */
export const CLOUDFLARE_READ_PATHS: readonly RegExp[] = CLOUDFLARE_KINDS.flatMap((k) => [k.path, ...(k.detail ? [k.detail.path] : [])]).map(
  (p) => new RegExp(`${p.split(/\{[a-z]+\}/).map(escapeRegExp).join("[^/]+")}$`),
);
