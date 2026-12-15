/**
 * Cloud login with the pipeline's OIDC token (#5350).
 *
 * An Azure Pipelines job asks for an OIDC token through the Distributed Task
 * API: a POST to `$SYSTEM_OIDCREQUESTURI` with the job's access token
 * (`System.AccessToken`, which a script gets only when its step maps it) and
 * the id of a service connection the pipeline may use. The token Azure
 * DevOps issues has the issuer `https://vstoken.dev.azure.com/<organization
 * id>`, the audience `api://AzureADTokenExchange`, and the subject
 * `sc://<organization>/<project>/<service connection>`, so a cloud's trust
 * names that subject. Its audience is fixed, and a trade's `audience` is not
 * sent.
 *
 * The job's command step starts by requesting one token per cloud it trades
 * for, from `/` with `node -e` so no file of the checkout is in reach, into
 * the variable chant's trade reads first (`CHANT_ID_TOKEN_<CLOUD>`, as a
 * GitLab job's `id_tokens:`). Then it runs the trade, as a GitLab job does
 * (`gitlabTradeLines`): the trade's `export` lines are captured, the access
 * token, the request URL and the OIDC tokens are unset, and the captured
 * lines are evaluated. No file of credentials is written, and nothing after
 * the trade can request another token.
 */

import { idTokenVar, OIDC_REQUEST_VARS, tradedClouds, TRADE_SPEC_ENV, gitlabTradeLines, type CloudTradeSpec } from "@intentius/chant/ci-identity";
import type { AzureDevOpsPipelineSettings } from "@intentius/chant/lexicon";

/** The variables a job requests its OIDC token with; a step after the trade starts without them. */
export const ADO_OIDC_REQUEST_VARS = ["SYSTEM_ACCESSTOKEN", "SYSTEM_OIDCREQUESTURI"] as const;

/** The Distributed Task API's version the token request names. */
export const OIDC_TOKEN_API_VERSION = "7.1-preview.1";

/**
 * The token request, a script for `node -e`: argv 1 is the service
 * connection's id, and the token is printed on stdout. A value that holds
 * anything but printable ASCII with no space is refused.
 */
export const OIDC_REQUEST_JS = [
  "const id=process.argv[1];",
  'const fail=(m)=>{console.error("chant: the OIDC token request failed: "+m);process.exit(1)};',
  "const u=process.env.SYSTEM_OIDCREQUESTURI,k=process.env.SYSTEM_ACCESSTOKEN;",
  'if(!u||!k)fail("the step has no SYSTEM_OIDCREQUESTURI and SYSTEM_ACCESSTOKEN");',
  `fetch(u+(u.includes("?")?"&":"?")+"api-version=${OIDC_TOKEN_API_VERSION}&serviceConnectionId="+encodeURIComponent(id),{method:"POST",headers:{authorization:"Bearer "+k,"content-type":"application/json"}})`,
  '.then(async(r)=>{const t=await r.text();if(!r.ok)fail("Azure DevOps answered "+r.status+" for service connection "+id);let v;try{v=JSON.parse(t).oidcToken}catch{fail("Azure DevOps answered with no JSON")}',
  'if(typeof v!=="string"||!/^[\\x21-\\x7e]+$/.test(v))fail("Azure DevOps gave no token for service connection "+id);process.stdout.write(v)})',
  '.catch((e)=>fail(e&&e.message?e.message:String(e)));',
].join("");

/** Each cloud the trade names with its service connection, refused when the settings name none. */
export function tradeConnections(subject: string, spec: CloudTradeSpec, settings: AzureDevOpsPipelineSettings | undefined): Array<{ cloud: string; connection: string }> {
  return tradedClouds(spec).map((cloud) => {
    const connection = settings?.serviceConnections?.[cloud];
    if (!connection) {
      throw new Error(`${subject} trades for ${cloud}, and azureDevOps.serviceConnections names no service connection for ${cloud}; give the id of the service connection whose OIDC token the cloud's trust accepts`);
    }
    if (!/^[0-9a-fA-F-]{36}$/.test(connection)) throw new Error(`azureDevOps.serviceConnections.${cloud} is ${JSON.stringify(connection)}, and a service connection's id is a GUID`);
    return { cloud, connection };
  });
}

/**
 * The lines a command step starts with when its job trades: a token per
 * cloud, then the trade, which unsets every variable a token is requested
 * with before it evaluates what it got. `extraUnset` adds variables to drop.
 */
export function adoTradeLines(subject: string, spec: CloudTradeSpec, settings: AzureDevOpsPipelineSettings | undefined, extraUnset: readonly string[] = []): string[] {
  const lines = tradeConnections(subject, spec, settings).map(({ cloud, connection }) => {
    const v = idTokenVar(cloud as Parameters<typeof idTokenVar>[0]);
    return `${v}="$(cd / && node -e '${OIDC_REQUEST_JS}' ${connection})"; export ${v}`;
  });
  return [...lines, ...gitlabTradeLines([...ADO_OIDC_REQUEST_VARS, ...extraUnset])];
}

/** The command step's variables when its job trades: the job's access token, mapped, and the trade's spec. */
export function adoTradeEnv(spec: CloudTradeSpec): Record<string, string> {
  return { SYSTEM_ACCESSTOKEN: "$(System.AccessToken)", [TRADE_SPEC_ENV]: JSON.stringify(spec) };
}

/** Every variable the trade leaves unset after it, for a test or a product's own step. */
export const ADO_TRADE_UNSET: readonly string[] = [...ADO_OIDC_REQUEST_VARS, ...OIDC_REQUEST_VARS];
