/**
 * A local stand-in for the one endpoint the azurerm provider contacts while it
 * is configured for the Checkov fixture replay (#5679): the managed identity
 * token endpoint.
 *
 * The replay configures azurerm with `use_msi = true`, `use_cli = false`,
 * `skip_provider_registration = true` and the built-in `public` environment, and
 * points `ARM_MSI_ENDPOINT` at this server on 127.0.0.1. With
 * `ARM_PROVIDER_ENHANCED_VALIDATION=false` the provider then makes one request
 * while it is configured: a token, whose claims it reads for the caller's object
 * id. This server answers that request with an unsigned JWT (`alg: none`) whose
 * claims are placeholders. Nothing can use it as a credential: it has no
 * signature, and the replay's proxy guard stops every request that is not for
 * 127.0.0.1.
 *
 * Every request is recorded. Any other request gets a 404, so a provider that
 * wants more than the token fails the plan instead of being answered.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const MSI_PATH = "/msi/token";
const ZERO = "00000000-0000-0000-0000-000000000000";

export interface StandinRequest {
  method: string;
  url: string;
  served: boolean;
}

export interface AzureStandin {
  /** The value for `ARM_MSI_ENDPOINT`. */
  msiEndpoint: string;
  /** Every request received, in order. */
  requests: StandinRequest[];
  close(): Promise<void>;
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** An unsigned JWT with placeholder claims for `resource`. */
export function placeholderToken(resource: string, now = Math.floor(Date.now() / 1000)): string {
  const claims = { aud: resource, iss: "chant-placeholder", iat: now, nbf: now, exp: now + 3600, oid: ZERO, tid: ZERO, appid: ZERO, sub: ZERO, idtyp: "app" };
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(claims)}.`;
}

/** Start the stand-in on a free port of 127.0.0.1. */
export function startAzureStandin(): Promise<AzureStandin> {
  const requests: StandinRequest[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const served = req.method === "GET" && url.pathname === MSI_PATH && req.headers.metadata === "true";
    requests.push({ method: req.method ?? "", url: req.url ?? "", served });
    if (!served) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "chant's Azure stand-in serves only the managed identity token" }));
      return;
    }
    const resource = url.searchParams.get("resource") ?? "";
    const now = Math.floor(Date.now() / 1000);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ access_token: placeholderToken(resource, now), token_type: "Bearer", resource, expires_in: "3600", expires_on: String(now + 3600) }));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        msiEndpoint: `http://127.0.0.1:${port}${MSI_PATH}`,
        requests,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
