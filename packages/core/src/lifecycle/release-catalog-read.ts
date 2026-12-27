/**
 * Reading a release catalog back over HTTP: `catalog/index.json` under the
 * root a product publishes to, the document `renderCatalogSite` writes
 * (./release-catalog-site.ts).
 *
 * The caller passes the token, since where it comes from is the engine's or
 * the product's own rule: the terraform lexicon's `readRegistryCatalog` looks
 * up the one Terraform would send the host. It goes in the `Authorization`
 * header and nowhere else, and no error carries it.
 */
import { parseReleaseCatalog, ReleaseCatalogError, type ReleaseCatalog } from "./release-catalog";

/** Where the catalog sits under the root it is published to. */
export const CATALOG_PATH = "catalog/index.json";

/** The fetch the reader calls: the global fetch's shape. */
export type CatalogFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Why a catalog could not be read. */
export type CatalogReadErrorCode = "unreachable" | "token-wanted" | "token-refused" | "bad-status" | "not-a-catalog";

/** A catalog that could not be read. `url` and `status` let a caller say it in its own words. */
export class CatalogReadError extends Error {
  constructor(
    public readonly code: CatalogReadErrorCode,
    public readonly url: string,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "CatalogReadError";
  }
}

export interface CatalogReadOptions {
  /** The bearer token to send: the value, or a lookup by the catalog's host (`modules.acme.dev`, with a port when it has one). */
  token?: string | ((host: string) => string | undefined);
  /** Default: the global fetch. */
  fetch?: CatalogFetch;
  /** The scheme of a registry named by its host alone. Default https. */
  scheme?: "https" | "http";
}

/** The catalog URL for a registry: a host (`modules.acme.dev`) or a base URL (`https://modules.acme.dev/` or `https://cdn.acme.dev/registry/`). */
export function catalogUrl(registry: string, scheme: "https" | "http" = "https"): string {
  const base = registry.includes("://") ? registry : `${scheme}://${registry}`;
  return new URL(CATALOG_PATH, base.endsWith("/") ? base : `${base}/`).toString();
}

/**
 * Fetch and validate a registry's catalog. A registry with no catalog (404)
 * gives null; anything else that is not a valid catalog throws
 * {@link CatalogReadError}.
 */
export async function readReleaseCatalog(registry: string, options: CatalogReadOptions = {}): Promise<ReleaseCatalog | null> {
  const url = catalogUrl(registry, options.scheme);
  const host = new URL(url).host.toLowerCase();
  const token = typeof options.token === "function" ? options.token(host) : options.token;
  const fetchFn: CatalogFetch = options.fetch ?? ((u, init) => fetch(u, init));
  let res: Response;
  try {
    res = await fetchFn(url, { method: "GET", redirect: "follow", headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  } catch (e) {
    throw new CatalogReadError("unreachable", url, `${url}: ${(e as Error).message}`);
  }
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) {
    throw token
      ? new CatalogReadError("token-refused", url, `${url} answered ${res.status}: the registry refused the token for ${host}`, res.status)
      : new CatalogReadError("token-wanted", url, `${url} answered ${res.status}: the catalog wants a token`, res.status);
  }
  if (!res.ok) throw new CatalogReadError("bad-status", url, `${url} answered ${res.status}`, res.status);
  try {
    return parseReleaseCatalog(await res.text());
  } catch (e) {
    if (e instanceof ReleaseCatalogError) throw new CatalogReadError("not-a-catalog", url, `${url} is not a release catalog: ${e.problems.slice(0, 3).join("; ")}`);
    throw e;
  }
}
