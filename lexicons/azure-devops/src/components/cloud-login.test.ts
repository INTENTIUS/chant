import { describe, expect, test } from "vitest";
import { createServer, type IncomingMessage } from "node:http";
import { execFile } from "node:child_process";
import type { AddressInfo } from "node:net";
import { adoTradeEnv, adoTradeLines, ADO_TRADE_UNSET, OIDC_REQUEST_JS, tradeConnections } from "./cloud-login";

const CONNECTION = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
const AZURE = { azure: { clientId: "11111111-2222-3333-4444-555555555555", tenantId: "contoso.onmicrosoft.com", audience: "api://AzureADTokenExchange" } };

/** A stand-in for the Distributed Task oidctoken endpoint: records each request and answers with `reply`. */
async function fakeOidcEndpoint(reply: (req: IncomingMessage) => { status: number; body: string }) {
  const seen: Array<{ method?: string; url?: string; authorization?: string }> = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization });
    const { status, body } = reply(req);
    res.writeHead(status, { "content-type": "application/json" }).end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/acme/proj/_apis/distributedtask/hubs/build/plans/p1/jobs/j1/oidctoken`;
  return { url, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}

/** Run a script line in bash with `env`, the way the generated step runs it. */
function bash(script: string, env: Record<string, string>): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile("bash", ["-c", script], { env: { PATH: process.env.PATH ?? "", ...env } }, (err, stdout, stderr) => {
      resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, stdout, stderr });
    });
  });
}

describe("OIDC login with the pipeline's token", () => {
  test("the request posts to the oidctoken endpoint with the job's access token and prints the token", async () => {
    const fake = await fakeOidcEndpoint(() => ({ status: 200, body: JSON.stringify({ oidcToken: "eyJ.header.sig" }) }));
    try {
      const out = await bash(`node -e '${OIDC_REQUEST_JS}' ${CONNECTION}`, { SYSTEM_OIDCREQUESTURI: fake.url, SYSTEM_ACCESSTOKEN: "job-token" });
      expect(out).toMatchObject({ code: 0, stdout: "eyJ.header.sig" });
      expect(fake.seen).toEqual([{ method: "POST", url: `${new URL(fake.url).pathname}?api-version=7.1-preview.1&serviceConnectionId=${CONNECTION}`, authorization: "Bearer job-token" }]);
    } finally {
      await fake.close();
    }
  });

  test("the request fails the step on a refusal, an answer with no token, or a missing request variable", async () => {
    const fake = await fakeOidcEndpoint((req) => (req.url!.includes("serviceConnectionId=" + CONNECTION) ? { status: 200, body: "{}" } : { status: 401, body: "{}" }));
    try {
      const empty = await bash(`node -e '${OIDC_REQUEST_JS}' ${CONNECTION}`, { SYSTEM_OIDCREQUESTURI: fake.url, SYSTEM_ACCESSTOKEN: "t" });
      expect(empty.code).toBe(1);
      expect(empty.stderr).toContain("gave no token for service connection " + CONNECTION);
      const refused = await bash(`node -e '${OIDC_REQUEST_JS}' 00000000-0000-0000-0000-000000000000`, { SYSTEM_OIDCREQUESTURI: fake.url, SYSTEM_ACCESSTOKEN: "t" });
      expect(refused.stderr).toContain("Azure DevOps answered 401");
      const missing = await bash(`node -e '${OIDC_REQUEST_JS}' ${CONNECTION}`, {});
      expect(missing.stderr).toContain("the step has no SYSTEM_OIDCREQUESTURI and SYSTEM_ACCESSTOKEN");
    } finally {
      await fake.close();
    }
  });

  test("the step's token line exports CHANT_ID_TOKEN_<CLOUD> for the trade, and stops the step when the request fails", async () => {
    const fake = await fakeOidcEndpoint(() => ({ status: 200, body: JSON.stringify({ oidcToken: "tok-azure" }) }));
    try {
      const [line] = adoTradeLines("Op drift", AZURE, { serviceConnections: { azure: CONNECTION } });
      const ok = await bash(`set -e\n${line}\nprintf %s "$CHANT_ID_TOKEN_AZURE"`, { SYSTEM_OIDCREQUESTURI: fake.url, SYSTEM_ACCESSTOKEN: "t" });
      expect(ok).toMatchObject({ code: 0, stdout: "tok-azure" });
      const failed = await bash(`set -e\n${line}\necho after`, {});
      expect(failed.code).not.toBe(0);
      expect(failed.stdout).not.toContain("after");
    } finally {
      await fake.close();
    }
  });

  test("the trade unsets the request variables and every token before chant runs, and the env maps the access token", () => {
    const lines = adoTradeLines("Op drift", AZURE, { serviceConnections: { azure: CONNECTION } });
    expect(lines).toHaveLength(4);
    expect(lines[2]).toMatch(/^unset SYSTEM_ACCESSTOKEN SYSTEM_OIDCREQUESTURI /);
    for (const v of ADO_TRADE_UNSET) expect(lines[2]).toContain(v);
    expect(adoTradeEnv(AZURE)).toEqual({ SYSTEM_ACCESSTOKEN: "$(System.AccessToken)", CHANT_CLOUD_TRADE: JSON.stringify(AZURE) });
    expect(OIDC_REQUEST_JS).not.toContain("'");
  });

  test("a traded cloud needs a service connection id, a GUID", () => {
    expect(() => tradeConnections("Op drift", AZURE, undefined)).toThrow(/names no service connection for azure/);
    expect(() => tradeConnections("Op drift", AZURE, { serviceConnections: { azure: "my-connection" } })).toThrow(/is a GUID/);
    expect(tradeConnections("Op drift", AZURE, { serviceConnections: { azure: CONNECTION } })).toEqual([{ cloud: "azure", connection: CONNECTION }]);
  });
});
