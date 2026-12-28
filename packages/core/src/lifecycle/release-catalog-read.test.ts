/** Reading a release catalog over HTTP, with the token the caller passes. */
import { describe, expect, test } from "vitest";
import { buildReleaseCatalog } from "./release-catalog";
import { CatalogReadError, catalogUrl, readReleaseCatalog } from "./release-catalog-read";

const catalog = buildReleaseCatalog(
  { releases: [{ version: 1, component: "network", env: "packages", digest: `sha256:${"a".repeat(64)}`, releaseVersion: "1.2.0", gitSha: "b".repeat(40), runId: "1", timestamp: "2026-12-01T00:00:00.000Z", actor: "ana" }] },
  { generatedAt: "2026-12-01T00:00:00.000Z" },
);
const answers = (status: number, body = "") => async () => new Response(body, { status });
const codeOf = async (p: Promise<unknown>) => {
  const e = await p.then(() => undefined, (x: unknown) => x);
  expect(e).toBeInstanceOf(CatalogReadError);
  return e as CatalogReadError;
};

describe("readReleaseCatalog", () => {
  test("a 200 is the catalog, and the token is looked up by host", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const got = await readReleaseCatalog("Packages.acme.dev", {
      token: (host) => (host === "packages.acme.dev" ? "t0k" : undefined),
      fetch: async (url, init) => {
        seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
        return new Response(JSON.stringify(catalog));
      },
    });
    expect(got).toEqual(catalog);
    expect(seen).toEqual([{ url: "https://packages.acme.dev/catalog/index.json", auth: "Bearer t0k" }]);
  });

  test("with no token no Authorization header is sent", async () => {
    let auth: string | null = "unset";
    await readReleaseCatalog("packages.acme.dev", { fetch: async (_u, init) => ((auth = new Headers(init?.headers).get("authorization")), new Response(JSON.stringify(catalog))) });
    expect(auth).toBeNull();
  });

  test("a 404 is a registry with no catalog", async () => {
    expect(await readReleaseCatalog("https://cdn.acme.dev/registry", { fetch: answers(404) })).toBeNull();
  });

  test("a 401 says whether a token was sent, and never the token", async () => {
    expect(await codeOf(readReleaseCatalog("packages.acme.dev", { fetch: answers(401) }))).toMatchObject({ code: "token-wanted", status: 401 });
    const refused = await codeOf(readReleaseCatalog("packages.acme.dev", { token: "secret-value", fetch: answers(401) }));
    expect(refused.code).toBe("token-refused");
    expect(refused.message).not.toContain("secret-value");
  });

  test("a failed request, another status and a body that is no catalog each have a code", async () => {
    expect((await codeOf(readReleaseCatalog("a.dev", { fetch: async () => Promise.reject(new Error("no route")) }))).code).toBe("unreachable");
    expect(await codeOf(readReleaseCatalog("a.dev", { fetch: answers(503) }))).toMatchObject({ code: "bad-status", status: 503 });
    expect((await codeOf(readReleaseCatalog("a.dev", { fetch: answers(200, '{"contract":1}') }))).message).toMatch(/is not a release catalog/);
    expect((await codeOf(readReleaseCatalog("a.dev", { fetch: answers(200, "<html>") }))).code).toBe("not-a-catalog");
  });

  test("catalogUrl takes a host or a base URL", () => {
    expect(catalogUrl("https://cdn.acme.dev/registry")).toBe("https://cdn.acme.dev/registry/catalog/index.json");
    expect(catalogUrl("localhost:8080", "http")).toBe("http://localhost:8080/catalog/index.json");
  });
});
