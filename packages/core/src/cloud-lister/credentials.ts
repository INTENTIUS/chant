/**
 * behold#1029: where the lister's credentials come from.
 *
 * The goal's hard rule: against an emulator the lister takes explicit
 * endpoints and static credentials only, and never the AWS SDK's default
 * provider chain, Azure's DefaultAzureCredential or google-auth's
 * application-default credentials. So:
 *
 *  - a target that names an `endpoint` must carry its credentials (a static
 *    AWS key pair, an Azure bearer token, a GCP token or an explicit `null`
 *    for an anonymous emulator). Without them the run is refused with
 *    {@link ListerConfigError}, and no chain is loaded;
 *  - only a target with no endpoint (a real cloud, which the maintainer runs)
 *    may fall back to a cloud SDK's chain. Those SDKs are optional peers,
 *    imported lazily by name, so chant's install and bundle do not grow for
 *    people who never index; their absence is one sentence naming the
 *    package to install and the token variable to set instead
 *    ({@link MISSING_CREDENTIAL_PACKAGE}). Azure's chain is
 *    `DefaultAzureCredential`, which takes the `az login` session.
 *
 * The lister itself reads no environment variable. `chant index` (chant#4532)
 * turns its flags into these targets.
 */

export class ListerConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ListerConfigError";
  }
}

export interface AwsStaticCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

/** The SDK chains a real-cloud run may use; replaced in tests so a test can prove none was touched. */
export interface CredentialChains {
  aws(): Promise<AwsStaticCredentials>;
  azure(): Promise<string>;
  gcp(): Promise<string>;
}

/** Loads an optional package by name, or returns undefined when it is not installed. */
export type PeerImporter = (name: string) => Promise<Record<string, unknown> | undefined>;

/** Imports a module by a name the bundler and the type checker do not follow. */
const importPeer: PeerImporter = async (name) => {
  const specifier = name;
  try {
    return (await import(specifier)) as Record<string, unknown>;
  } catch {
    return undefined;
  }
};

/**
 * What a run with neither the credential package nor a token is told, one
 * sentence per substrate: what to install, and what to set instead.
 */
export const MISSING_CREDENTIAL_PACKAGE: Readonly<Record<"aws" | "azure" | "gcp", string>> = {
  aws: "listing AWS without AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY needs the package @aws-sdk/credential-providers installed beside chant (it reads profiles, SSO and instance roles), or set those two variables",
  azure:
    "listing Azure needs the package @azure/identity installed beside chant (npm install @azure/identity), which signs in through `az login`, environment variables or a managed identity, or else CHANT_AZURE_TOKEN set to the output of `az account get-access-token --resource https://management.azure.com/ --query accessToken -o tsv`",
  gcp: "listing Google Cloud needs the package google-auth-library installed beside chant (npm install google-auth-library), which reads `gcloud auth application-default login`, or else CHANT_GCP_TOKEN set to the output of `gcloud auth print-access-token`",
};

/**
 * Azure's message when the credential chain found no sign-in. The chain is
 * `DefaultAzureCredential`: environment variables, workload identity,
 * managed identity, then the `az` CLI login, Azure PowerShell and the Azure
 * Developer CLI.
 */
export const NO_AZURE_SIGN_IN =
  "no Azure sign-in was found (DefaultAzureCredential tried environment variables, managed identity and the az CLI): run `az login`, or set CHANT_AZURE_TOKEN";

type AnyFn = (...args: unknown[]) => unknown;

/** The real-cloud chains over a package importer; {@link sdkCredentialChains} uses the real one, tests a fake. */
export function credentialChains(load: PeerImporter = importPeer): CredentialChains {
  const peer = async (name: string, substrate: "aws" | "azure" | "gcp") => {
    const mod = await load(name);
    if (!mod) throw new ListerConfigError(MISSING_CREDENTIAL_PACKAGE[substrate]);
    return mod;
  };
  return {
    async aws() {
      const mod = await peer("@aws-sdk/credential-providers", "aws");
      const chain = (mod.fromNodeProviderChain as AnyFn)() as () => Promise<AwsStaticCredentials>;
      const c = await chain();
      return { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, ...(c.sessionToken ? { sessionToken: c.sessionToken } : {}) };
    },
    async azure() {
      const mod = await peer("@azure/identity", "azure");
      const Ctor = mod.DefaultAzureCredential as new () => { getToken(scope: string): Promise<{ token: string } | null> };
      let t: { token: string } | null;
      try {
        t = await new Ctor().getToken("https://management.azure.com/.default");
      } catch (e) {
        const why = String((e as Error)?.message ?? e).split("\n")[0].slice(0, 200);
        throw new ListerConfigError(`${NO_AZURE_SIGN_IN} (${why})`);
      }
      if (!t) throw new ListerConfigError(NO_AZURE_SIGN_IN);
      return t.token;
    },
    async gcp() {
      const mod = await peer("google-auth-library", "gcp");
      const Ctor = mod.GoogleAuth as new (o: { scopes: string[] }) => { getAccessToken(): Promise<string | null | undefined> };
      const t = await new Ctor({ scopes: ["https://www.googleapis.com/auth/cloud-platform.read-only"] }).getAccessToken();
      if (!t) throw new ListerConfigError("google-auth returned no access token");
      return t;
    },
  };
}

export const sdkCredentialChains: CredentialChains = credentialChains();

export async function resolveAwsCredentials(
  target: { endpoint?: string; credentials?: AwsStaticCredentials },
  chains: CredentialChains,
): Promise<AwsStaticCredentials> {
  if (target.credentials) return target.credentials;
  if (target.endpoint !== undefined) {
    throw new ListerConfigError(`aws endpoint ${target.endpoint} needs static credentials (accessKeyId and secretAccessKey); the default provider chain is never used with an endpoint`);
  }
  return chains.aws();
}

export async function resolveAzureToken(
  target: { endpoint?: string; token?: string },
  chains: CredentialChains,
): Promise<string> {
  if (target.token !== undefined) return target.token;
  if (target.endpoint !== undefined) {
    throw new ListerConfigError(`azure endpoint ${target.endpoint} needs a static bearer token; DefaultAzureCredential is never used with an endpoint`);
  }
  return chains.azure();
}

/** `null` is an explicit anonymous call (floci-gcp with IAM enforcement off). */
export async function resolveGcpToken(
  target: { endpoint?: string; token?: string | null },
  chains: CredentialChains,
): Promise<string | null> {
  if (target.token !== undefined) return target.token;
  if (target.endpoint !== undefined) {
    throw new ListerConfigError(`gcp endpoint ${target.endpoint} needs a static token, or token: null for an anonymous emulator; application-default credentials are never used with an endpoint`);
  }
  return chains.gcp();
}
