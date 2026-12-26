/**
 * Cloud roles from a Fly Machine's OIDC token (#5717), as the bash a run
 * starts with.
 *
 * Fly's token is valid for ten minutes, and each cloud's SDK reads it from a
 * file whenever it needs new credentials. So the token is written to a file
 * per cloud and written again every {@link TOKEN_REFRESH_S} for as long as the
 * machine lives. Fly writes one for AWS itself when `AWS_ROLE_ARN` is set, but
 * its docs do not say it is renewed, so AWS gets the same treatment.
 *
 * `/.fly/api` belongs to root, so the image has to run as root.
 */

import { shellQuote } from "@intentius/chant/op/host";
import type { FlyProfile } from "../config";

export type FlyIdentity = NonNullable<FlyProfile["identity"]>;

/** Where the token files are on the machine. */
export const IDENTITY_DIR = "/run/chant-identity";
export const TOKEN_REFRESH_S = 240;

/** What each cloud expects in the token's `aud`. */
export const AWS_AUDIENCE = "sts.amazonaws.com";
export const AZURE_AUDIENCE = "api://AzureADTokenExchange";
export const gcpAudience = (provider: string): string => `https://iam.googleapis.com/${provider}`;

// Node rather than curl: the image has it. No single quotes, since the shell adds them.
const FETCH_JS = [
  `const http = require("node:http"), fs = require("node:fs");`,
  `const [file, aud] = process.argv.slice(1);`,
  `const fail = (why) => { console.error("fly runtime: no OIDC token from /.fly/api: " + why + (/EACCES/.test(why) ? "; the image has to run as root" : "")); process.exit(1); };`,
  `const req = http.request({ socketPath: "/.fly/api", path: "/v1/tokens/oidc", method: "POST", timeout: 10000, headers: { "content-type": "application/json" } }, (res) => {`,
  `  let text = ""; res.on("data", (c) => { text += c; }); res.on("end", () => {`,
  `    if (res.statusCode !== 200 || !text.trim()) fail("status " + res.statusCode + " " + text.slice(0, 200));`,
  `    fs.writeFileSync(file + ".new", text.trim(), { mode: 0o600 }); fs.renameSync(file + ".new", file);`,
  `  });`,
  `});`,
  `req.on("timeout", () => req.destroy(new Error("timed out"))); req.on("error", (err) => fail(err.message)); req.end(JSON.stringify({ aud }));`,
].join("\n");

/** The credential configuration Google's SDKs read from `GOOGLE_APPLICATION_CREDENTIALS`. It holds no secret. */
export function gcpCredentialConfig(gcp: NonNullable<FlyIdentity["gcp"]>, tokenFile: string): Record<string, unknown> {
  return {
    type: "external_account",
    audience: `//iam.googleapis.com/${gcp.provider}`,
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    token_url: "https://sts.googleapis.com/v1/token",
    credential_source: { file: tokenFile },
    ...(gcp.serviceAccount
      ? { service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${gcp.serviceAccount}:generateAccessToken` }
      : {}),
  };
}

/** The entrypoint preamble that gives the run its cloud roles, or `undefined` when the profile names none. */
export function identityPreamble(identity: FlyIdentity | undefined, dir: string = IDENTITY_DIR): string | undefined {
  const { aws, gcp, azure } = identity ?? {};
  const files: { file: string; aud: string }[] = [];
  const exports: string[] = [];
  const set = (name: string, value: string) => exports.push(`export ${name}=${shellQuote(value)}`);
  if (aws) {
    files.push({ file: `${dir}/aws-token`, aud: AWS_AUDIENCE });
    set("AWS_ROLE_ARN", aws.roleArn);
    set("AWS_WEB_IDENTITY_TOKEN_FILE", `${dir}/aws-token`);
    exports.push('export AWS_ROLE_SESSION_NAME="${AWS_ROLE_SESSION_NAME:-chant-${FLY_MACHINE_ID:-run}}"');
  }
  if (gcp) {
    files.push({ file: `${dir}/gcp-token`, aud: gcpAudience(gcp.provider) });
    exports.push(`printf '%s\\n' ${shellQuote(JSON.stringify(gcpCredentialConfig(gcp, `${dir}/gcp-token`)))} > ${dir}/gcp-credentials.json`);
    set("GOOGLE_APPLICATION_CREDENTIALS", `${dir}/gcp-credentials.json`);
  }
  if (azure) {
    files.push({ file: `${dir}/azure-token`, aud: AZURE_AUDIENCE });
    set("AZURE_CLIENT_ID", azure.clientId);
    set("AZURE_TENANT_ID", azure.tenantId);
    set("AZURE_FEDERATED_TOKEN_FILE", `${dir}/azure-token`);
  }
  if (files.length === 0) return undefined;
  return [
    `mkdir -p ${dir} && chmod 700 ${dir}`,
    `fly_token() { node -e '${FETCH_JS}' "$1" "$2"; }`,
    ...files.map(({ file, aud }) => `fly_token ${shellQuote(file)} ${shellQuote(aud)} || { sleep 2; fly_token ${shellQuote(file)} ${shellQuote(aud)}; }`),
    ...exports,
    // Its own output is closed, or the entrypoint's tee would wait for it at the end.
    `( while sleep ${TOKEN_REFRESH_S}; do ${files.map(({ file, aud }) => `fly_token ${shellQuote(file)} ${shellQuote(aud)} || true`).join("; ")}; done ) >/dev/null 2>&1 3>&- 4>&- &`,
  ].join("\n");
}
