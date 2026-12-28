/**
 * Reading a registry's release catalog (chant#4599, terragucci#1289 bundle
 * B): `catalog/index.json` beside the registry's files, read by core's
 * `readReleaseCatalog` (`@intentius/chant/lifecycle/release-catalog-read`).
 *
 * The request carries the token the CLIs would send the host (chant#4563,
 * `readToken` in ./reader.ts), so a registry behind the edge function's
 * `auth: token` check answers it. Per ruling B (2026-10-27) this reader is
 * how a token-protected catalog is read; the edge function gains no cookie
 * and no open path, and a browser reaches the catalog over the
 * network-private path.
 */
import { credentialsHost, tokenVariable } from "@intentius/chant/terraform/credentials";
import type { ReleaseCatalog } from "@intentius/chant/lifecycle/release-catalog";
import { CatalogReadError, readReleaseCatalog } from "@intentius/chant/lifecycle/release-catalog-read";
import { readToken, RegistryError, type RegistryReadOptions } from "./reader";

export { CATALOG_PATH, catalogUrl } from "@intentius/chant/lifecycle/release-catalog-read";

/**
 * Fetch and validate a registry's catalog. Throws `RegistryError` when the
 * request fails or is refused (naming where a token goes, never a value),
 * and when the answer is not a valid catalog. A registry with no catalog
 * (404) gives null.
 */
export async function readRegistryCatalog(registry: string, options: RegistryReadOptions = {}): Promise<ReleaseCatalog | null> {
  try {
    return await readReleaseCatalog(registry, {
      token: (host) => readToken(host, options),
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(options.scheme ? { scheme: options.scheme } : {}),
    });
  } catch (e) {
    if (!(e instanceof CatalogReadError)) throw e;
    if (e.code !== "token-wanted") throw new RegistryError(e.message);
    const host = new URL(e.url).host.toLowerCase();
    const variable = tokenVariable(host);
    const where = variable ? `${variable} or a credentials "${credentialsHost(host)}" block` : `a credentials "${credentialsHost(host) ?? host}" block in credentials.tfrc.json`;
    throw new RegistryError(`${e.message}; set ${where}`);
  }
}
