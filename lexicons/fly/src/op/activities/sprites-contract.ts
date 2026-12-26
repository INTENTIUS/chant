/**
 * Hand-authored Fly Sprites API contract (#808 T3).
 *
 * The Fly Machines API ships a machine-readable OpenAPI (docs.machines.dev) that
 * the fly resource surface generates + drift-checks against. The Sprites API
 * has one description per version at `https://api.sprites.dev/openapi.json`
 * (`?version=2026-12-01` for Sprites 2), which nothing here diffs. This module
 * is the exact endpoint set the fly sprite activities (lifecycle, filesystem,
 * config, tasks) depend on, maintained by hand from those and
 * https://docs.sprites.dev. Neither description has the tasks endpoints.
 *
 * It anchors two fidelity checks:
 *   1. Coverage — every endpoint here must be served by the pinned spritzer
 *      emulator (its `/_spritzer/health` enumerates implemented paths). If an
 *      activity ever calls something spritzer doesn't model, the docker-gated
 *      contract test fails instead of silently passing against a partial fake.
 *   2. Drift anchor — when the Sprites API changes, a human updates this file;
 *      reviewers see exactly which activity/endpoint moved.
 *
 * Path params are written with names matching ./sprites.ts (`{id}`, `{cp}`);
 * the coverage check normalizes param names before comparing, since spritzer
 * spells the checkpoint id `{cid}`.
 *
 * #2711 adds the imperative Services activities (`./sprite-services.ts`).
 * Several of them share a physical endpoint with `spriteApplyServices`'s own
 * calls (one `PUT`/one `GET .../services`/one `.../start` — the reconcile
 * activity and the single-service primitives are two callers of the same
 * REST surface), so one row lists every activity that calls it, comma
 * separated, rather than one row per activity — `contractKeys()` stays one
 * key per physical endpoint. `spriteServiceDelete` and `spriteServiceLogs`
 * are deliberately absent: spritzer's interpreter mode (the coverage test's
 * oracle) doesn't implement them, only its container-mode agent does, which
 * has no per-verb entry in `/_spritzer/health` (real.go reports the whole
 * `/v1/sprites/{id}/services/...` proxy as one wildcard line — nothing to
 * normalize-compare against a specific verb). They're exercised instead by
 * `sprite-services.docker.integration.e2e.test.ts` against real container-mode
 * spritzer. `spriteUrl` is absent for the same reason, plus its target
 * (`/s/{name}/...`) isn't under `/v1/sprites` at all.
 *
 * Each row also says how the call stands on Sprites 2 (#5721); see
 * {@link SpritesEndpoint.sprites2}.
 */

/** One endpoint the fly sprite activities call. */
export interface SpritesEndpoint {
  /** HTTP method, or "WS" for the control-WebSocket exec channel. */
  method: "GET" | "POST" | "PUT" | "DELETE" | "WS";
  /** Path template under the Sprites base, e.g. `/v1/sprites/{id}/checkpoint`. */
  path: string;
  /** The fly activity/activities that call it (comma-separated when more than one shares the endpoint). */
  activity: string;
  /**
   * How the call stands on Sprites 2:
   *  - `served`: Sprites 2 has it, in the shape the activity sends.
   *  - `exec`: Sprites 2 dropped it, and the activity runs a command instead.
   *  - `earlier`: the activity sends the 2026-01-09 shape and always names that
   *    version; the 2026-12-01 API has another shape, or no such call.
   */
  sprites2: "served" | "exec" | "earlier";
}

/**
 * The Sprites endpoints the fly sprite activities depend on, across the lifecycle
 * (./sprites.ts), filesystem (./sprite-fs.ts), config reconcile
 * (./sprite-config.ts), and keep-alive tasks (./sprite-tasks.ts) modules. Keep in
 * sync with the activity implementations — the unit test asserts every sprite
 * activity is represented, and the coverage test asserts the pinned spritzer
 * serves each one.
 */
export const SPRITES_CONTRACT: readonly SpritesEndpoint[] = [
  // Lifecycle (./sprites.ts)
  { method: "POST", path: "/v1/sprites", activity: "spriteCreate", sprites2: "served" },
  { method: "WS", path: "/v1/sprites/{id}/exec", activity: "spriteExec", sprites2: "served" },
  { method: "POST", path: "/v1/sprites/{id}/checkpoint", activity: "spriteCheckpoint", sprites2: "served" },
  { method: "GET", path: "/v1/sprites/{id}/checkpoints", activity: "listCheckpoints", sprites2: "served" },
  { method: "POST", path: "/v1/sprites/{id}/checkpoints/{cp}/restore", activity: "spriteRestore", sprites2: "served" },
  { method: "DELETE", path: "/v1/sprites/{id}", activity: "spriteDestroy, spriteDelete", sprites2: "served" },
  // Filesystem (./sprite-fs.ts)
  { method: "PUT", path: "/v1/sprites/{id}/fs/write", activity: "spriteWriteFile", sprites2: "served" },
  { method: "GET", path: "/v1/sprites/{id}/fs/read", activity: "spriteReadFile", sprites2: "exec" },
  { method: "GET", path: "/v1/sprites/{id}/fs/list", activity: "spriteListDir", sprites2: "exec" },
  { method: "DELETE", path: "/v1/sprites/{id}/fs/delete", activity: "spriteRemove", sprites2: "exec" },
  // Network policy (./sprite-config.ts)
  { method: "GET", path: "/v1/sprites/{id}/policy/network", activity: "spriteApplyNetworkPolicy", sprites2: "served" },
  { method: "POST", path: "/v1/sprites/{id}/policy/network", activity: "spriteApplyNetworkPolicy", sprites2: "served" },
  // Services (./sprite-config.ts, ./sprite-services.ts)
  { method: "GET", path: "/v1/sprites/{id}/services", activity: "spriteApplyServices, spriteServiceList", sprites2: "earlier" },
  { method: "GET", path: "/v1/sprites/{id}/services/{svc}", activity: "spriteServiceGet", sprites2: "earlier" },
  { method: "PUT", path: "/v1/sprites/{id}/services/{svc}", activity: "spriteApplyServices, spriteServiceCreate", sprites2: "earlier" },
  { method: "POST", path: "/v1/sprites/{id}/services/{svc}/start", activity: "spriteApplyServices, spriteServiceStart", sprites2: "earlier" },
  { method: "POST", path: "/v1/sprites/{id}/services/{svc}/stop", activity: "spriteServiceStop", sprites2: "earlier" },
  // Keep-alive tasks (./sprite-tasks.ts)
  { method: "POST", path: "/v1/sprites/{id}/tasks", activity: "spriteTaskCreate", sprites2: "earlier" },
  { method: "PUT", path: "/v1/sprites/{id}/tasks/{name}", activity: "spriteTaskRefresh", sprites2: "earlier" },
  { method: "DELETE", path: "/v1/sprites/{id}/tasks/{name}", activity: "spriteTaskRelease", sprites2: "earlier" },
] as const;

/**
 * Normalize a `METHOD path` key for comparison across sources: collapse every
 * `{param}` to `{}` (so `{cp}` and `{cid}` match) and treat the WebSocket exec
 * channel as a `GET` (spritzer registers it as `GET .../exec`).
 */
export function normalizeEndpoint(method: string, path: string): string {
  const m = method === "WS" ? "GET" : method.toUpperCase();
  const p = path.replace(/\{[^}]+\}/g, "{}");
  return `${m} ${p}`;
}

/** The contract as a set of normalized `METHOD path` keys. */
export function contractKeys(): Set<string> {
  return new Set(SPRITES_CONTRACT.map((e) => normalizeEndpoint(e.method, e.path)));
}
