/**
 * `chant run <op> --on fly` on real Fly with a real AWS role (#5717). A person
 * runs it; it is skipped unless every variable below is set.
 *
 *   FLY_API_TOKEN=...            a token that can create an app in the organization
 *   CHANT_FLY_REAL_ORG=...       the organization's real slug (a personal one's is in the dashboard's URL)
 *   CHANT_FLY_REAL_AWS=us-east-2 the region to use; the aws CLI has to be signed in, with rights to IAM and CodeCommit
 *   CHANT_FLY_RUN_PACKS=...      packs of packages/core, lexicons/otel and lexicons/fly, as in runtime.docker.integration.test.ts
 *   CHANT_UNIT_TEST_BUDGET_MS=0 npx vitest run --project unit lexicons/fly/src/op/runtime.real.test.ts
 *
 * It makes, and deletes at the end: a Fly app `chant-op-rt-fly-<n>`, and in
 * AWS a CodeCommit repository and a role of the same name, and an IAM OIDC
 * provider for the organization's issuer unless there is one. The repository
 * is in CodeCommit so that the machine reaches it with its role alone.
 */

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createPublicKey, verify, type JsonWebKey } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AWS_AUDIENCE, AZURE_AUDIENCE, gcpAudience, IDENTITY_DIR } from "./identity";

const { FLY_API_TOKEN: TOKEN, CHANT_FLY_REAL_ORG: ORG, CHANT_FLY_REAL_AWS: REGION, CHANT_FLY_RUN_PACKS: PACKS } = process.env;
const NAME = `chant-op-rt-fly-${Date.now().toString(36)}`;
const IMAGE = "public.ecr.aws/sam/build-nodejs22.x:latest";
const GUEST = { cpu_kind: "shared", cpus: 1, memory_mb: 256 };
const PROVIDER = "projects/1/locations/global/workloadIdentityPools/p/providers/p";
const ISSUER = `oidc.fly.io/${ORG}`;

const exec = promisify(execFile);
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
// The unit project points the AWS config files at nothing (test/aws-credential-isolation.setup.ts).
// This test is the one that signs in: the aws CLI, and git's CodeCommit helper, read the real files.
if (TOKEN && ORG && REGION && PACKS) {
  delete process.env.AWS_CONFIG_FILE;
  delete process.env.AWS_SHARED_CREDENTIALS_FILE;
}
const aws = async (...args: string[]) => {
  const { stdout } = await exec("aws", ["--region", REGION!, "--output", "json", ...args]);
  return (stdout.trim() ? JSON.parse(stdout) : {}) as Record<string, never>;
};
const flaps = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`https://api.machines.dev/v1/apps${path}`, {
    method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: unknown;
  try { json = JSON.parse(text); } catch { /* an error page */ }
  return { status: res.status, text, json };
};
interface Live { id: string; name: string; state: string; config?: { restart?: unknown; metadata?: Record<string, string> }; events?: { type: string; request?: { exit_event?: Record<string, unknown> } }[] }
const machines = async (query = "") => ((await flaps("GET", `/${NAME}/machines${query}`)).json as Live[]).filter((m) => query || !/destroy/.test(m.state));

const op = (name: string, commands: string[]) => `import { Op, phase, shell } from "@intentius/chant/op";
export default Op({ name: "${name}", overview: "${name}", phases: [
${commands.map((c, i) => `  phase("P${i + 1}", [shell(${JSON.stringify(c)})]),`).join("\n")}
] });
`;

describe.skipIf(!TOKEN || !ORG || !REGION || !PACKS)("a run on a real Fly Machine", () => {
  let dir = "";
  /** How to undo each thing made, newest last. */
  const made: { what: string; undo: () => Promise<unknown> }[] = [];
  const git = (...args: string[]) => exec("git", args, { cwd: dir }).then((r) => r.stdout.trim());
  const chant = (args: string[], onLine?: (line: string) => void) => new Promise<{ code: number | null; text: string; lines: { at: number; text: string }[] }>((done) => {
    const env = { ...process.env };
    delete env.FLY_FLAPS_BASE_URL;
    const child: ChildProcess = spawn(join(dir, "node_modules/.bin/chant"), args, { cwd: dir, env });
    const lines: { at: number; text: string }[] = [];
    const read = (chunk: Buffer) => {
      for (const text of chunk.toString().split("\n").filter(Boolean)) { lines.push({ at: Date.now(), text }); onLine?.(text); }
    };
    child.stdout!.on("data", read);
    child.stderr!.on("data", read);
    child.on("close", (code) => done({ code, lines, text: lines.map((l) => l.text).join("\n") }));
  });
  /** Do `act` once, when the run's first step is back. */
  const onFirstStep = <T>(act: () => Promise<T>) => {
    const got: { value?: Promise<T> } = {};
    return { got, onLine: (line: string) => {
      if (got.value || !line.includes('"phase":"P1"')) return;
      got.value = act();
      got.value.catch(() => {});
    } };
  };

  beforeAll(async () => {
    const app = await flaps("POST", "", { app_name: NAME, org_slug: ORG });
    expect(app.status, app.text).toBe(201);
    made.push({ what: `fly app ${NAME}`, undo: async () => { const r = await flaps("DELETE", `/${NAME}?force=true`); if (r.status >= 300) throw new Error(r.text); } });

    const tag = "Key=chant:test,Value=op-runtime";
    const account = (await aws("sts", "get-caller-identity")).Account as string;
    const issuerArn = `arn:aws:iam::${account}:oidc-provider/${ISSUER}`;
    const providers = (await aws("iam", "list-open-id-connect-providers")).OpenIDConnectProviderList as { Arn: string }[];
    if (!providers.some((p) => p.Arn === issuerArn)) {
      await aws("iam", "create-open-id-connect-provider", "--url", `https://${ISSUER}`, "--client-id-list", AWS_AUDIENCE, "--tags", tag);
      made.push({ what: "aws OIDC provider", undo: () => aws("iam", "delete-open-id-connect-provider", "--open-id-connect-provider-arn", issuerArn) });
    }
    const repo = (await aws("codecommit", "create-repository", "--repository-name", NAME, "--tags", "chant:test=op-runtime")).repositoryMetadata as { Arn: string; cloneUrlHttp: string };
    made.push({ what: "aws CodeCommit repository", undo: () => aws("codecommit", "delete-repository", "--repository-name", NAME) });
    await aws("iam", "create-role", "--role-name", NAME, "--tags", tag, "--assume-role-policy-document", JSON.stringify({
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Principal: { Federated: issuerArn }, Action: "sts:AssumeRoleWithWebIdentity",
        Condition: { StringEquals: { [`${ISSUER}:aud`]: AWS_AUDIENCE }, StringLike: { [`${ISSUER}:sub`]: `${ORG}:${NAME}:*` } } }],
    }));
    made.push({ what: "aws role", undo: () => aws("iam", "delete-role", "--role-name", NAME) });
    await aws("iam", "put-role-policy", "--role-name", NAME, "--policy-name", "git", "--policy-document", JSON.stringify({
      Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: ["codecommit:GitPull", "codecommit:GitPush"], Resource: repo.Arn }],
    }));
    made.push({ what: "aws role policy", undo: () => aws("iam", "delete-role-policy", "--role-name", NAME, "--policy-name", "git") });

    dir = await mkdtemp(join(tmpdir(), "chant-fly-real-"));
    await mkdir(join(dir, "packs"));
    const dependencies: Record<string, string> = { tsx: "^4.0.0" };
    for (const file of await readdir(PACKS!)) {
      const name = /^intentius-(chant(?:-lexicon-(?:otel|fly))?)-\d/.exec(file)?.[1];
      if (!name) continue;
      await copyFile(join(PACKS!, file), join(dir, "packs", file));
      dependencies[`@intentius/${name}`] = `file:packs/${file}`;
    }
    const profile = {
      app: NAME, region: "iad", image: IMAGE, size: { cpus: 1, memoryMb: 2048 }, repo: repo.cloneUrlHttp,
      identity: { aws: { roleArn: `arn:aws:iam::${account}:role/${NAME}` }, gcp: { provider: PROVIDER }, azure: { clientId: "client", tenantId: "tenant" } },
      env: {
        AWS_REGION: REGION!,
        // Git takes this helper beside the runtime's own, so the clone and the push use the role.
        GIT_CONFIG_COUNT: "2",
        GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "!aws codecommit credential-helper $@",
        GIT_CONFIG_KEY_1: "credential.UseHttpPath", GIT_CONFIG_VALUE_1: "true",
      },
    };
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "fly-run", private: true, type: "module", dependencies }),
      ".gitignore": "node_modules\n",
      "chant.config.ts": `export default { lexicons: ["fly"], fly: { profiles: ${JSON.stringify({ real: profile, volume: { ...profile, volume: { sizeGb: 1 } } })}, defaultProfile: "real" } };\n`,
      "pass.op.ts": op("pass", [`aws sts get-caller-identity --query Arn --output text | grep -q ':assumed-role/${NAME}/'`, "sleep 15", "true"]),
      "fails.op.ts": op("fails", ["true", "exit 9"]),
      "slow.op.ts": op("slow", ["true", "sleep 300"]),
    };
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
    await exec("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir });
    await git("init", "--quiet", "-b", "main");
    for (const [key, value] of [["user.name", "chant"], ["user.email", "chant@localhost"], ["credential.useHttpPath", "true"], ["credential.helper", ""]]) await git("config", key, value);
    await git("config", "--add", "credential.helper", `!aws --region ${REGION} codecommit credential-helper $@`);
    await git("remote", "add", "origin", repo.cloneUrlHttp);
    await git("add", ".");
    await git("commit", "--quiet", "-m", "project");
    await git("push", "--quiet", "origin", "main");
    await pause(15_000); // IAM takes a while to know a new role everywhere.
  }, 600_000);

  afterAll(async () => {
    const left: string[] = [];
    for (const { what, undo } of made.reverse()) {
      await undo().then(() => console.log(`deleted ${what}`), (err: Error) => { left.push(what); console.error(`NOT deleted: ${what}: ${err.message}`); });
    }
    expect(left).toEqual([]);
  }, 300_000);

  it("takes the AWS role, streams its steps, records the run and removes the machine", async () => {
    const { got, onLine } = onFirstStep(async () => {
      const [m] = await machines();
      const { json } = await flaps("POST", `/${NAME}/machines/${m.id}/exec`, { command: ["bash", "-c", `cd ${IDENTITY_DIR}; for f in aws gcp azure; do cat $f-token; echo; done`] });
      return { machine: m, tokens: (json as { stdout: string }).stdout.trim().split("\n") };
    });
    const run = await chant(["run", "pass", "--on", "fly", "--progress-json"], onLine);
    expect(run.code, run.text).toBe(0);
    const steps = run.lines.filter((l) => l.text.startsWith("{") && l.text.includes('"fn"') && l.text.includes('"phase"'));
    expect(steps[2].at - steps[0].at).toBeGreaterThan(8_000);
    await git("fetch", "--quiet", "origin");
    expect(await git("log", "-p", "origin/chant/lifecycle")).toContain('"op":"pass"');
    expect(await machines()).toEqual([]);

    const { machine, tokens } = (await got.value)!;
    expect(machine.config?.restart).toMatchObject({ policy: "no" });
    expect(machine.config?.metadata?.["chant/run-op"]).toBe("pass");
    const { jwks_uri } = (await (await fetch(`https://${ISSUER}/.well-known/openid-configuration`)).json()) as { jwks_uri: string };
    const { keys } = (await (await fetch(jwks_uri)).json()) as { keys: (JsonWebKey & { kid: string })[] };
    const auds = tokens.map((token) => {
      const [head, body, signature] = token.split(".");
      const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString());
      const key = createPublicKey({ key: keys.find((k) => k.kid === json(head).kid)!, format: "jwk" });
      expect(verify("RSA-SHA256", Buffer.from(`${head}.${body}`), key, Buffer.from(signature, "base64url"))).toBe(true);
      expect(json(body).sub).toBe(`${ORG}:${NAME}:${machine.name}`);
      return json(body).aud as string;
    });
    expect(auds).toEqual([AWS_AUDIENCE, gcpAudience(PROVIDER), AZURE_AUDIENCE]);
  }, 600_000);

  it("reports a failing op", async () => {
    const run = await chant(["run", "fails", "--on", "fly"]);
    expect(run.code).not.toBe(0);
    expect((await chant(["run", "status", "fails", "--on", "fly"])).text).toContain("failed");
    expect(await machines()).toEqual([]);
  }, 600_000);

  it("runs on a volume and deletes it", async () => {
    const run = await chant(["run", "pass", "--on", "fly", "--profile", "volume"]);
    expect(run.code, run.text).toBe(0);
    const volumes = (await flaps("GET", `/${NAME}/volumes`)).json as { state: string }[];
    expect(volumes.filter((v) => !/destroy/.test(v.state))).toEqual([]);
  }, 600_000);

  it("refuses a second run, and stops the first", async () => {
    const { got, onLine } = onFirstStep(async () => {
      const busy = await chant(["run", "slow", "--on", "fly"]);
      await chant(["run", "cancel", "slow", "--on", "fly", "--force"]);
      return busy;
    });
    const first = await chant(["run", "slow", "--on", "fly", "--progress-json"], onLine);
    expect((await got.value)!.text).toContain("is running op");
    expect(first.code).not.toBe(0);
    expect(await machines()).toEqual([]);
  }, 600_000);

  it("reports a machine destroyed underneath as lost", async () => {
    const { onLine } = onFirstStep(async () => flaps("DELETE", `/${NAME}/machines/${(await machines())[0].id}?force=true`));
    const run = await chant(["run", "slow", "--on", "fly", "--progress-json"], onLine);
    expect(run.text).toContain("machine-lost");
  }, 600_000);

  /** Prints what Fly does where its docs leave room. Only what the runtime needs is asserted. */
  it("the Machines API facts the runtime rests on", async () => {
    const create = (name: string, script: string, config = {}) => flaps("POST", `/${NAME}/machines`, {
      name, region: "iad", config: { image: "public.ecr.aws/docker/library/debian:bookworm-slim", guest: GUEST, restart: { policy: "no" }, init: { exec: ["bash", "-c", script] }, ...config },
    });
    const a = (await create("fact", "sleep 5; exit 3")).json as Live;
    const twin = await create("fact", "true");
    console.log("a second machine of one name:", twin.status, twin.text.slice(0, 300));
    const waited = await flaps("GET", `/${NAME}/machines/${a.id}/wait?state=stopped&state=failed&state=destroyed&timeout=60`);
    const ended = (await flaps("GET", `/${NAME}/machines/${a.id}`)).json as Live;
    console.log("after exit 3: wait", waited.status, waited.text.slice(0, 200), "state", ended.state);
    expect(ended.events?.find((e) => e.type === "exit")?.request?.exit_event?.exit_code).toBe(3);

    const auto = (await create("auto", "sleep 2; exit 4", { auto_destroy: true })).json as Live;
    await pause(20_000);
    const after = await flaps("GET", `/${NAME}/machines/${auto.id}`);
    console.log("auto_destroy, 20 s later:", after.status, after.text.slice(0, 100), JSON.stringify((after.json as Live | undefined)?.events?.find((e) => e.type === "exit")));

    const big = (await create("big", "sleep 300", { stop_config: { signal: "SIGTERM", timeout: "90s" } })).json as Live;
    await flaps("GET", `/${NAME}/machines/${big.id}/wait?state=started&timeout=60`);
    for (const kb of [64, 256, 1024, 4096]) {
      const res = await flaps("POST", `/${NAME}/machines/${big.id}/exec`, { command: ["bash", "-c", `head -c ${kb * 1024} /dev/zero | tr '\\0' x`], timeout: 20 });
      console.log(`exec with ${kb} KB of output:`, res.status, res.status === 200 ? "" : res.text.slice(0, 200));
      if (kb === 64) expect(res.status).toBe(200);
      await pause(1_500);
    }
    console.log("stop_config reads back as", JSON.stringify((big.config as Record<string, unknown>).stop_config));
  }, 300_000);
});
