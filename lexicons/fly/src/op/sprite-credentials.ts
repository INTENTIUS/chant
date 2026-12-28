/**
 * Cloud credentials for a run on a Sprite.
 *
 * A Fly Machine proves who it is with an OIDC token (./identity.ts). Fly
 * documents no such token for a Sprite, so a cloud has nothing to trust there
 * and the run is handed a credential of the caller's. It goes over the exec
 * socket's stdin into the run's environment, for that run alone, and is
 * written to no file. Since a Sprite outlives the run, a credential that does
 * not expire is refused: {@link refuseLongLived}.
 */

import { execFile } from "node:child_process";

/** How long the profile's credentials command may take. */
const COMMAND_TIMEOUT_MS = 120_000;

/**
 * The variables in a command's output: one `NAME=value` a line, with an
 * optional `export` before it and quotes around the value. Other lines are
 * passed over. Pure.
 */
export function parseCredentialLines(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    const value = m[2].trim();
    out[m[1]] = /^(["']).*\1$/.test(value) ? value.slice(1, -1) : value;
  }
  return out;
}

/** Run the profile's credentials command here, on the caller's machine. Its output is in no error. */
export async function commandCredentials(command: readonly string[], env: NodeJS.ProcessEnv, now: Date = new Date()): Promise<Record<string, string>> {
  const [file, ...args] = command;
  const stdout = await new Promise<string>((done, reject) => {
    execFile(file, args, { env, timeout: COMMAND_TIMEOUT_MS, maxBuffer: 1024 * 1024 }, (err, out, stderr) => {
      if (!err) return done(out);
      const why = stderr.trim() || (err as NodeJS.ErrnoException).code || "it failed";
      reject(new Error(`sprites runtime: the profile's credentials command (${file}) failed: ${why}`));
    });
  });
  const found = parseCredentialLines(stdout);
  if (Object.keys(found).length === 0) throw new Error(`sprites runtime: the profile's credentials command (${file}) printed no NAME=value line.`);
  const until = Date.parse(found.AWS_CREDENTIAL_EXPIRATION ?? "");
  if (until <= now.getTime()) throw new Error(`sprites runtime: the credentials from the profile's command expired at ${found.AWS_CREDENTIAL_EXPIRATION}. Sign in again.`);
  return found;
}

/** Throw for a cloud credential that does not expire. The error names the variable and never its value. */
export function refuseLongLived(env: Readonly<Record<string, string>>): void {
  const refuse = (name: string, what: string): never => {
    throw new Error(
      `sprites runtime: ${name} holds ${what}, which does not expire, and a Sprite outlives the run. ` +
        "Hand the run a short-lived credential, such as the output of `aws configure export-credentials --format env-no-export` for a role, as the profile's `credentials.command`.",
    );
  };
  for (const [name, value] of Object.entries(env)) {
    if (/^AKIA[A-Z0-9]{12,}$/.test(value)) refuse(name, "an AWS access key");
    if (/"private_key"\s*:/.test(value)) refuse(name, "a Google service account key");
    if (name === "ARM_CLIENT_SECRET" || name === "AZURE_CLIENT_SECRET") refuse(name, "an Azure client secret");
  }
  if (env.AWS_SECRET_ACCESS_KEY && !env.AWS_SESSION_TOKEN) refuse("AWS_SECRET_ACCESS_KEY", "an AWS key without a session token");
}
