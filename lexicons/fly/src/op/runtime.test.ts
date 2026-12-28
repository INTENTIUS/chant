/** `chant run <op> --on fly` over the in-memory Machines API and run ledger. */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import type { ChantConfig } from "@intentius/chant/config";
import { opWaveMachines } from "@intentius/chant/cli/handlers/wave-host";
import type { OpConfig, OpWavesSpec, StepRecord } from "@intentius/chant/op";
import { memoryRunLedger } from "@intentius/chant/op/host/fake";
import { flyConfigSchema, resolveFlyProfile, type FlyProfile } from "../config";
import { flyPlugin } from "../plugin";
import { createMachinesFake } from "./activities/machines-fake";
import { AZURE_AUDIENCE, gcpAudience, gcpCredentialConfig, identityPreamble } from "./identity";
import { flyPoolMachineNames } from "./run-pool";
import { createFlyOpRuntime, flyRunTarget } from "./runtime";

const OP = { name: "deploy", overview: "Deploy", phases: [], labels: {} } as unknown as OpConfig;
const STEP: StepRecord = { phase: "Apply", fn: "shellCmd", status: "ok", durationMs: 5 };
const ENV = { FLY_API_TOKEN: "t" };
const PROVIDER = "projects/123/locations/global/workloadIdentityPools/fly/providers/fly";

function setup(opts: { output?: (runId: string) => string; exitCode?: number; hold?: boolean; profile?: Partial<FlyProfile> } = {}) {
  let text = "";
  const fake = createMachinesFake({
    onStart: (_app, m) => { text = opts.output?.(m.config.metadata!["chant/run-id"]) ?? ""; },
    exec: (app, m, command) => {
      const [offset, most] = command.slice(-2).map(Number);
      const part = Buffer.from(text).subarray(offset, offset + most);
      if (part.length === 0 && !opts.hold) fake.exit(app, m.id, { exit_code: opts.exitCode ?? 0 });
      return { exit_code: 0, stdout: `${opts.hold ? "running" : "ended"}\n${part.toString("base64")}` };
    },
  });
  fake.apps.add("acme-ops");
  const ledger = memoryRunLedger();
  const stderr: string[] = [];
  const git: Record<string, string> = { "remote get-url origin": "git@github.com:acme/infra.git", "rev-parse HEAD": "0".repeat(40) };
  const runtime = createFlyOpRuntime({
    config: { fly: { profiles: { prod: { app: "acme-ops", ...(opts.profile ?? { volume: { sizeGb: 20 } }) } }, defaultProfile: "prod" } } as ChantConfig,
    env: ENV,
    git: async (args) => git[args.join(" ")] ?? "",
    ledger,
    stderr: (c) => void stderr.push(c),
    tuning: { http: fake.http, pollMs: 1, detachMs: 50 },
  });
  return { fake, ledger, stderr, runtime };
}

describe("a run", () => {
  it("starts a machine, streams its steps, and leaves nothing behind", async () => {
    const { fake, ledger, stderr, runtime } = setup({
      output: (id) => `cloning\n${JSON.stringify(STEP)}\n${JSON.stringify({
        version: 1, id, op: "deploy", env: "prod", started: "2026-12-01T10:00:00.000Z", ended: "2026-12-01T10:01:00.000Z",
        status: "ok", labels: {}, outcomes: {}, phases: [{ name: "Apply", status: "ok", steps: [{ fn: "shellCmd", status: "ok", durationMs: 5 }] }],
      })}\n`,
    });
    const steps: StepRecord[] = [];
    const handle = await runtime.start(OP, { progress: (s) => void steps.push(s) });
    expect(await handle.result()).toMatchObject({ runId: handle.runId, state: "completed" });
    expect(steps).toEqual([STEP]);
    expect(stderr.join("")).toBe("cloning\n");
    // The machine could not push it, so this client did.
    expect(ledger.records.map((r) => r.id)).toEqual([handle.runId]);
    expect(fake.machines.get("acme-ops")).toEqual([]);
    expect(fake.volumes.get("acme-ops")).toEqual([]);
  });

  it("that could not be prepared says why", async () => {
    const { runtime } = setup({ output: () => "fly runtime: commit 000 is not on https://github.com/acme/infra.git; push it first\n", exitCode: 125 });
    const status = await (await runtime.start(OP, {})).result();
    expect(status).toMatchObject({ state: "failed", failure: { code: "setup-failed", exitCode: 125 }, error: expect.stringContaining("push it first") });
  });

  it("is running, busy and cancelled as the Machines API has it", async () => {
    const { runtime, fake } = setup({ hold: true });
    const handle = await runtime.start(OP, {});
    expect(await runtime.status("deploy")).toMatchObject({ state: "running", runId: handle.runId });
    await expect(runtime.start(OP, {})).rejects.toThrow("is running op");
    await runtime.cancel("deploy", { force: true });
    expect(await handle.result()).toMatchObject({ state: "cancelled" });
    expect(fake.machines.get("acme-ops")).toEqual([]);
  });
});

describe("a run on a pool", () => {
  const POOL = { pool: { size: 1 } };
  const [NAME] = flyPoolMachineNames({ size: 1, profile: "prod" }, "https://github.com/acme/infra.git");

  it("streams, ends and leaves a stopped machine named after the profile", async () => {
    const { fake, runtime, stderr } = setup({ profile: POOL, output: () => "hi\n" });
    expect(NAME).toMatch(/^chant-prod-[0-9a-f]{8}-pool-1$/);
    for (let i = 0; i < 2; i++) {
      const status = await (await runtime.start(OP, {})).result();
      expect(status).toMatchObject({ state: "completed" });
    }
    expect(stderr.filter((line) => !line.startsWith("fly: ")).join("")).toBe("hi\nhi\n");
    expect(fake.machines.get("acme-ops")!.map((m) => [m.name, m.state])).toEqual([[NAME, "stopped"]]);
  });

  it("lists the pool's machines for every share of a wave, and none for a profile without a pool", async () => {
    const repo = "https://github.com/acme/infra.git";
    const config = { fly: { profiles: { prod: { app: "acme-ops", pool: { size: 2 } }, own: { app: "acme-ops", pool: { size: 1 }, repo: "https://github.com/acme/other" }, plain: { app: "acme-ops" } }, defaultProfile: "prod" } } as ChantConfig;
    const names = (profile?: string) => createFlyOpRuntime().machineNames!({ repo, config, ...(profile ? { profile } : {}) });
    const pool = flyPoolMachineNames({ size: 2, profile: "prod" }, repo);
    expect([names(), names("prod"), names("plain")]).toEqual([pool, pool, undefined]);
    // The profile's own repository is the one its machines clone.
    expect(names("own")).toEqual(flyPoolMachineNames({ size: 1, profile: "own" }, "https://github.com/acme/other"));

    const spec = { name: "notes", op: "note", base: "HEAD", plan: ["plan", "{plan}"], apply: ["apply", "{plan}"], waves: [{ name: "live", runs: [{ target: "a" }, { target: "b" }], shares: 2, runtime: { name: "fly", profile: "prod" } }] } as unknown as OpWavesSpec;
    const listed = opWaveMachines(spec, repo, { kept: (runtime, r) => flyPlugin.opRuntime!.machineNames!({ repo: r, config, profile: runtime.profile }) });
    expect(listed.map((m) => [m.share, m.machine, m.kept])).toEqual([1, 2].flatMap((share) => pool.map((name) => [share, name, true])));
  });

  it("checks the decision of a share on the machine, with the script a machine of its own gets", async () => {
    const command = { unit: "wave-1-share-1", line: "chant run wave --share 1", files: { "waves.json": "{}" }, check: { target: "main" } };
    const scriptOn = async (profile: Partial<FlyProfile>) => {
      const { fake, runtime } = setup({ profile, hold: true });
      await runtime.start(OP, { command, runId: "run-1" });
      const [m] = fake.machines.get("acme-ops")!;
      const { metadata: _run, ...config } = m.config as Record<string, unknown>;
      return { name: m.name, config };
    };
    const [pooled, own] = [await scriptOn(POOL), await scriptOn({})];
    expect(pooled.name).toBe(NAME);
    expect(pooled.config).toEqual(own.config);
    const script = (pooled.config.init as { exec: string[] }).exec.at(-1)!;
    const [install, check, identity, apply] = ["npm ci", "CHANT_HOSTED_CHECK=\"", 'eval "$held_env"; held_env=', "exec chant run wave --share 1 ) &"].map((text) => script.lastIndexOf(text));
    expect(script.indexOf("npm ci")).toBeLessThan(check);
    expect(Math.min(install, check)).toBeGreaterThan(0);
    expect(identity).toBeGreaterThan(Math.max(install, check));
    expect(apply).toBeGreaterThan(identity);
  });

  it("is busy and cancelled like any other, and recorded as cancelled", async () => {
    const { fake, runtime, ledger } = setup({ profile: POOL, hold: true });
    const handle = await runtime.start(OP, {});
    expect(await runtime.status("deploy")).toMatchObject({ state: "running", runId: handle.runId });
    await expect(runtime.start(OP, {})).rejects.toThrow("is running op");
    await runtime.cancel("deploy", { force: true });
    expect(await handle.result()).toMatchObject({ state: "cancelled" });
    expect(ledger.records).toMatchObject([{ id: handle.runId, failure: { code: "cancelled" } }]);
    expect(await runtime.status("deploy")).toMatchObject({ state: "cancelled" });
    expect(fake.machine("acme-ops", NAME)!.state).toBe("stopped");
  });

  it("says that it waits for a machine, and can be cancelled then", async () => {
    const { runtime, stderr } = setup({ profile: POOL, hold: true });
    await runtime.start(OP, {});
    const cancel = new AbortController();
    const waiting = runtime.start({ ...OP, name: "migrate" }, { signal: cancel.signal });
    await expect.poll(() => stderr.join("")).toContain(`fly: every pool machine is in use: ${NAME} (deploy). Waiting for one.`);
    cancel.abort();
    expect(await (await waiting).result()).toMatchObject({ op: "migrate", state: "cancelled" });
  });
});

describe("the profile", () => {
  const profile = (over: Partial<FlyProfile> = {}): FlyProfile => ({ app: "acme-ops", ...over });

  it("is on the plugin, validated, and never falls back to another", () => {
    expect(flyPlugin.opRuntime?.name).toBe("fly");
    expect(flyPlugin.configSchema).toBe(flyConfigSchema);
    expect(flyConfigSchema.safeParse({ profiles: { a: { app: "x", gitToken: "literal" } } }).success).toBe(false);
    expect(flyConfigSchema.safeParse({ profiles: { a: { app: "x", identity: { gcp: { provider: "fly" } } } } }).success).toBe(false);
    const fly = { profiles: { a: profile() }, defaultProfile: "a" };
    expect(resolveFlyProfile({ fly })).toBe(fly.profiles.a);
    expect(() => resolveFlyProfile({ fly }, "b")).toThrow('no profile "b"');
    expect(() => resolveFlyProfile({})).toThrow("Declare fly.profiles");
  });

  it("needs a token for the real API and none for an emulator", () => {
    expect(() => flyRunTarget(profile(), {})).toThrow("FLY_API_TOKEN is not set");
    expect(() => flyRunTarget(profile(), { FLY_FLAPS_BASE_URL: "http://127.0.0.1:4280" })).not.toThrow();
    expect(() => flyRunTarget(profile({ apiUrl: "http://127.0.0.1:4280", apiToken: { env: "OPS_FLY" } }), ENV)).toThrow("OPS_FLY is not set");
  });

  it("puts the clone and TMPDIR on the volume", () => {
    expect(flyRunTarget(profile(), ENV)).not.toHaveProperty("preamble");
    expect(flyRunTarget(profile({ volume: { sizeGb: 20 } }), ENV)).toMatchObject({ dir: "/chant/run", beforeClone: "mkdir -p /chant/tmp", env: { TMPDIR: "/chant/tmp" } });
  });

  it("takes a pool, and refuses one with a volume", () => {
    const pool = (over: object) => flyConfigSchema.safeParse({ profiles: { a: { app: "x", pool: over } } }).success;
    expect([pool({ size: 2 }), pool({ size: 2, whenFull: "machine" }), pool({ size: 0 }), pool({}), pool({ size: 1, whenFull: "fail" })]).toEqual([true, true, false, false, false]);
    expect(() => flyRunTarget(profile({ pool: { size: 1 }, volume: { sizeGb: 20 } }), ENV)).toThrow("a `pool` or a `volume`, not both");
  });

  it("sets AWS_ROLE_ARN in the machine's environment, beside its own", () => {
    const roleArn = "arn:aws:iam::123456789012:role/ops";
    expect(flyRunTarget(profile({ env: { AWS_REGION: "eu-central-1" }, identity: { aws: { roleArn } } }), ENV).env).toEqual({ AWS_REGION: "eu-central-1", AWS_ROLE_ARN: roleArn });
  });
});

describe("the identity preamble", () => {
  it("is absent without an identity", () => {
    expect(identityPreamble(undefined)).toBeUndefined();
    expect(identityPreamble({})).toBeUndefined();
  });

  it("writes each cloud's token and sets what its SDK reads", async () => {
    // Under /tmp: a unix socket's path has to be short.
    const dir = await mkdtemp("/tmp/cfly-");
    const asked: string[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; }).on("end", () => {
        asked.push(`${req.method} ${req.url} ${JSON.parse(body).aud}`);
        res.end(`token-for-${JSON.parse(body).aud}\n`);
      });
    });
    await new Promise<void>((done) => server.listen(join(dir, "api"), done));
    try {
      const gcp = { provider: PROVIDER, serviceAccount: "ops@acme.iam.gserviceaccount.com" };
      const preamble = identityPreamble({ aws: { roleArn: "arn:aws:iam::123456789012:role/ops" }, gcp, azure: { clientId: "c", tenantId: "t" } }, `${dir}/id`)!
        .replaceAll("/.fly/api", join(dir, "api"));
      const { stdout } = await promisify(execFile)("bash", ["-c", `set -euo pipefail\n${preamble}\nkill $!\nenv`], { env: { PATH: process.env.PATH, FLY_MACHINE_ID: "m1" } });
      const env = Object.fromEntries(stdout.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
      expect(env).toMatchObject({
        AWS_ROLE_ARN: "arn:aws:iam::123456789012:role/ops", AWS_ROLE_SESSION_NAME: "chant-m1", AWS_WEB_IDENTITY_TOKEN_FILE: `${dir}/id/aws-token`,
        GOOGLE_APPLICATION_CREDENTIALS: `${dir}/id/gcp-credentials.json`,
        AZURE_CLIENT_ID: "c", AZURE_TENANT_ID: "t", AZURE_FEDERATED_TOKEN_FILE: `${dir}/id/azure-token`,
      });
      expect(asked).toEqual(["sts.amazonaws.com", gcpAudience(PROVIDER), AZURE_AUDIENCE].map((aud) => `POST /v1/tokens/oidc ${aud}`));
      expect(await readFile(env.AWS_WEB_IDENTITY_TOKEN_FILE, "utf8")).toBe("token-for-sts.amazonaws.com");
      expect((await stat(env.AZURE_FEDERATED_TOKEN_FILE)).mode & 0o777).toBe(0o600);
      expect(JSON.parse(await readFile(env.GOOGLE_APPLICATION_CREDENTIALS, "utf8"))).toEqual(gcpCredentialConfig(gcp, `${dir}/id/gcp-token`));
    } finally {
      server.close();
    }
  });
});
