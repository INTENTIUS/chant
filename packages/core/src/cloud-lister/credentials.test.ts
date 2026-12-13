/**
 * The real-cloud credential chains over a fake package importer: Azure takes
 * DefaultAzureCredential (which holds the `az login` session) when
 * @azure/identity is installed, and says in one sentence what to install or
 * set when it is not. A static token still wins over any chain.
 */
import { describe, expect, it } from "vitest";
import { listCloud } from "./index";
import { credentialChains, ListerConfigError, MISSING_CREDENTIAL_PACKAGE, NO_AZURE_SIGN_IN, type PeerImporter } from "./credentials";
import { fakeFetcher, json, refusingChains, steppingClock } from "./fakes";

const SUB = "00000000-0000-0000-0000-000000000001";

function identityPackage(getToken: (scope: string) => Promise<{ token: string } | null>): { load: PeerImporter; asked: string[] } {
  const asked: string[] = [];
  const load: PeerImporter = async (name) => {
    asked.push(name);
    if (name !== "@azure/identity") return undefined;
    return {
      DefaultAzureCredential: class {
        getToken(scope: string) {
          return getToken(scope);
        }
      },
    };
  };
  return { load, asked };
}

describe("the azure credential chain", () => {
  it("takes DefaultAzureCredential's ARM token when @azure/identity is installed", async () => {
    const scopes: string[] = [];
    const { load } = identityPackage(async (scope) => {
      scopes.push(scope);
      return { token: "from-az-login" };
    });
    const fake = fakeFetcher(() => json(200, { data: [] }));
    await listCloud(
      { substrate: "azure", scopeId: SUB, types: "*", locations: "*" },
      { substrate: "azure", azure: {} },
      { fetcher: fake.fetcher, chains: credentialChains(load), now: steppingClock(), retryDelays: [] },
    );
    expect(scopes).toEqual(["https://management.azure.com/.default"]);
    expect(fake.calls[0].url.startsWith("https://management.azure.com/providers/Microsoft.ResourceGraph/resources")).toBe(true);
    expect(fake.calls.every((c) => c.headers.authorization === "Bearer from-az-login")).toBe(true);
  });

  it("names the package to install and the token to set when @azure/identity is absent", async () => {
    const chains = credentialChains(async () => undefined);
    const err = await chains.azure().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ListerConfigError);
    expect((err as Error).message).toBe(MISSING_CREDENTIAL_PACKAGE.azure);
    expect((err as Error).message).toMatch(/npm install @azure\/identity/);
    expect((err as Error).message).toMatch(/az login/);
    expect((err as Error).message).toMatch(/CHANT_AZURE_TOKEN/);
    // One sentence: no full stop inside it.
    expect((err as Error).message).not.toMatch(/\.\s/);
  });

  it("says to run az login when the chain finds no sign-in", async () => {
    const { load } = identityPackage(async () => {
      throw new Error("DefaultAzureCredential failed to retrieve a token from the included credentials.\nAzureCliCredential: Please run 'az login'");
    });
    const err = await credentialChains(load).azure().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ListerConfigError);
    expect((err as Error).message.startsWith(NO_AZURE_SIGN_IN)).toBe(true);
  });

  it("never loads the package when a token is given", async () => {
    const { load, asked } = identityPackage(async () => ({ token: "unused" }));
    const fake = fakeFetcher(() => json(200, { data: [] }));
    await listCloud(
      { substrate: "azure", scopeId: SUB, types: "*", locations: "*" },
      { substrate: "azure", azure: { token: "raw-token" } },
      { fetcher: fake.fetcher, chains: credentialChains(load), now: steppingClock(), retryDelays: [] },
    );
    expect(asked).toEqual([]);
    expect(fake.calls[0].headers.authorization).toBe("Bearer raw-token");
  });

  it("still refuses every chain with an endpoint", async () => {
    const chains = refusingChains();
    await expect(
      listCloud({ substrate: "azure", scopeId: SUB, types: "*", locations: "*" }, { substrate: "azure", azure: { endpoint: "https://localhost:4577" } }, { fetcher: fakeFetcher(() => undefined).fetcher, chains }),
    ).rejects.toThrow(/needs a static bearer token/);
    expect(chains.count.azure).toBe(0);
  });
});

describe("the other chains when their package is absent", () => {
  it("names the package and the variables for aws and gcp", async () => {
    const chains = credentialChains(async () => undefined);
    await expect(chains.aws()).rejects.toThrow(MISSING_CREDENTIAL_PACKAGE.aws);
    await expect(chains.gcp()).rejects.toThrow(MISSING_CREDENTIAL_PACKAGE.gcp);
  });
});
