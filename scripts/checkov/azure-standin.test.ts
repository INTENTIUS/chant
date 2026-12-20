import { describe, expect, test } from "vitest";
import { MSI_PATH, placeholderToken, startAzureStandin } from "./azure-standin";

describe("Azure stand-in for the Checkov fixture replay", () => {
  test("the placeholder token is an unsigned JWT with placeholder claims", () => {
    const [header, claims, signature] = placeholderToken("https://management.azure.com", 1000).split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({ alg: "none", typ: "JWT" });
    const c = JSON.parse(Buffer.from(claims!, "base64url").toString());
    expect(c).toMatchObject({ aud: "https://management.azure.com", iss: "chant-placeholder", oid: "00000000-0000-0000-0000-000000000000", exp: 4600 });
    expect(signature).toBe("");
  });

  test("serves the managed identity token on 127.0.0.1, refuses anything else, and records every request", async () => {
    const s = await startAzureStandin();
    try {
      expect(s.msiEndpoint).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+${MSI_PATH}$`));
      const ok = await fetch(`${s.msiEndpoint}?api-version=2018-02-01&resource=https%3A%2F%2Fgraph.microsoft.com`, { headers: { Metadata: "true" } });
      expect(ok.status).toBe(200);
      const body = (await ok.json()) as { access_token: string; resource: string; token_type: string };
      expect(body.resource).toBe("https://graph.microsoft.com");
      expect(body.token_type).toBe("Bearer");
      expect(body.access_token.endsWith(".")).toBe(true);

      const noHeader = await fetch(`${s.msiEndpoint}?resource=x`);
      expect(noHeader.status).toBe(404);
      const other = await fetch(s.msiEndpoint.replace(MSI_PATH, "/subscriptions/0/providers"), { headers: { Metadata: "true" } });
      expect(other.status).toBe(404);

      expect(s.requests.map((r) => r.served)).toEqual([true, false, false]);
    } finally {
      await s.close();
    }
  });
});
