/**
 * #5715: a step that runs a change's code starts without the variables an
 * OIDC token is requested with, on GitHub and on Forgejo. Each test runs the
 * rendered steps as a runner does (`sh -e <file>`, with the request
 * variables and a forge token in the step's environment) against the local
 * emulator of the forge's token URL. Every command a step calls is a probe
 * that writes what its process sees and tries to request a token, so the
 * tests show which steps can. Test values only; no forge or cloud is
 * reached. The temp directories are left for the system to clear.
 */
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EMULATED_JWT_PREFIX, EMULATED_REQUEST_TOKEN, startOidcEmulator, type OidcEmulator } from "@intentius/chant/__fixtures__/oidc-emulator";
import { cloudIdentityWave } from "@intentius/chant/ci-identity";
import type { DriverComponent } from "@intentius/chant/components/driver";
import type { ScheduledOpSpec } from "@intentius/chant/lexicon";
import type { OpWavesSpec } from "@intentius/chant/op/op-waves";
import { parseYAML } from "@intentius/chant/yaml";
import { generateGithubOpPipeline } from "@intentius/chant-lexicon-github/components/generate-op-pipeline";
import { generateGithubOpWavesPipeline } from "@intentius/chant-lexicon-github/components/generate-op-waves-pipeline";
import { generateGithubPipeline } from "@intentius/chant-lexicon-github/components/generate-pipeline";
import { generateForgejoOpPipeline } from "./generate-op-pipeline";
import { generateForgejoOpWavesPipeline } from "./generate-op-waves-pipeline";
import { generateForgejoPipeline } from "./generate-pipeline";

const run = promisify(execFile);
const FORGES = ["github", "forgejo"] as const;
type Forge = (typeof FORGES)[number];
type Step = { name?: string; uses?: string; run?: string; env?: Record<string, string> };
type Job = { permissions?: Record<string, string>; "enable-openid-connect"?: boolean; steps: Step[] };
type Doc = { permissions?: Record<string, string>; "enable-openid-connect"?: boolean; jobs: Record<string, Job> };

const FORGE_SECRET = "forge-secret-5715";
const CLOUD = { aws: { role: "arn:aws:iam::111111111111:role/preview", region: "us-east-1", audience: "sts.amazonaws.com" } };
/** What a step's process sees, its shell's first environment where the system shows one, and what a token request answers. */
const PROBE = [
  "#!/bin/sh",
  'out="$SEEN/${0##*/}"',
  'env >> "$out"',
  'if [ -r "/proc/$PPID/environ" ]; then tr "\\0" "\\n" < "/proc/$PPID/environ" >> "$out"; fi',
  'if [ -z "$ACTIONS_ID_TOKEN_REQUEST_URL" ] || [ -z "$ACTIONS_ID_TOKEN_REQUEST_TOKEN" ]; then echo "request:none" >> "$out"; exit 0; fi',
  'echo "request:$(curl -sS -H "authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=x" 2>&1)" >> "$out"',
  "",
].join("\n");
const COMMANDS = ["chant", "npm", "warm", "warm-line", "product", "login", "extra", "report"];

let emu: OidcEmulator;
/** The probe under each command's name, written once: a system may check each new executable as it first runs. */
let bin: string;
beforeAll(async () => {
  emu = await startOidcEmulator();
  bin = mkdtempSync(join(tmpdir(), "chant-change-oidc-bin-5715-"));
  writeFileSync(join(bin, "probe"), PROBE);
  chmodSync(join(bin, "probe"), 0o755);
  for (const name of COMMANDS) symlinkSync("probe", join(bin, name));
});
afterAll(async () => {
  await emu.close();
});

/** Runs one rendered step with every token variable set. Returns what each command it called saw. */
async function runStep(step: Step): Promise<Record<string, string>> {
  const top = mkdtempSync(join(tmpdir(), "chant-change-oidc-5715-"));
  const [seen, work, temp] = ["seen", "work", "temp"].map((d) => join(top, d)) as [string, string, string];
  for (const d of [seen, work, temp]) mkdirSync(d);
  const file = join(top, "step.sh");
  writeFileSync(file, `${step.run!}\n`);
  await run("sh", ["-e", file], {
    cwd: work,
    env: { PATH: `${bin}:${process.env.PATH!}`, HOME: top, ...emu.requestEnv, GITHUB_TOKEN: FORGE_SECRET, RUNNER_TEMP: temp, GITHUB_ENV: join(top, "env"), GITHUB_OUTPUT: join(top, "output"), SEEN: seen },
  });
  return Object.fromEntries(COMMANDS.filter((c) => existsSync(join(seen, c))).map((c) => [c, readFileSync(join(seen, c), "utf8")]));
}

const cannotRequest = (text: string | undefined, forgeToken = false): void => {
  expect(text).toContain("request:none");
  expect(text).not.toMatch(/ACTIONS_ID_TOKEN_REQUEST_(URL|TOKEN)=/);
  expect(text).not.toContain(EMULATED_REQUEST_TOKEN);
  expect(text).not.toContain(EMULATED_JWT_PREFIX);
  if (!forgeToken) expect(text).not.toContain(FORGE_SECRET);
};
const calls = (job: Job, command: string): Step => {
  const step = job.steps.find((s) => s.run?.split("\n").some((l) => l === command || l.startsWith(`${command} `)));
  if (!step) throw new Error(`no step calls ${command}`);
  return step;
};
const opDoc = (forge: Forge, spec: ScheduledOpSpec): Doc =>
  parseYAML((forge === "github" ? generateGithubOpPipeline : generateForgejoOpPipeline)([spec], { beforeScript: ["warm-line"] }).files[0]!.yaml) as unknown as Doc;

describe("the probe itself", () => {
  test("a step that drops nothing can request a token, so request:none means something", async () => {
    const { chant } = await runStep({ run: "chant" });
    expect(chant).not.toContain("request:none");
    expect(chant).toContain(EMULATED_REQUEST_TOKEN);
    // The emulator minted a token for it.
    expect(chant).toContain(EMULATED_JWT_PREFIX);
  });
});

describe("a review job (#5715)", () => {
  const spec: ScheduledOpSpec = { name: "pr-review", trigger: { kind: "pull_request" }, reviewAgent: true, setup: [{ run: "warm" }], permissions: { "id-token": "write" } };

  test.each(FORGES)("%s: the setup, the before-script and the Op cannot request a token", async (forge) => {
    const job = opDoc(forge, spec).jobs["pr-review"]!;
    for (const command of ["warm", "warm-line", "chant run"]) cannotRequest((await runStep(calls(job, command)))[command.split(" ")[0]!]);
  });

  test.each(FORGES)("%s: no login action, so the job asks for no token", (forge) => {
    const doc = opDoc(forge, spec);
    expect(JSON.stringify([doc.permissions, doc.jobs["pr-review"]!.permissions])).not.toContain("id-token");
    expect(JSON.stringify(doc)).not.toContain("enable-openid-connect");
  });

  test("a cloud's login action keeps the job's id-token, and the steps after it still cannot request one", async () => {
    const doc = opDoc("github", { ...spec, setup: [{ uses: "aws-actions/configure-aws-credentials@0123456789012345678901234567890123456789" }, { run: "warm" }] });
    expect(doc.permissions).toEqual({ contents: "read", "id-token": "write" });
    const job = doc.jobs["pr-review"]!;
    for (const command of ["warm", "chant run"]) cannotRequest((await runStep(calls(job, command)))[command.split(" ")[0]!]);
  });
});

describe("a pull request Op with a cloud identity (#5715)", () => {
  test.each(FORGES)("%s: after the trade, its command keeps the job's token and cannot request another cloud token", async (forge) => {
    const job = opDoc(forge, { name: "check", trigger: { kind: "pull_request" }, cloud: CLOUD }).jobs.check!;
    const { chant } = await runStep(calls(job, "chant run"));
    cannotRequest(chant, true);
    expect(chant).toContain(FORGE_SECRET);
  });
});

describe("a before-merge wave's plan and apply jobs (#5715)", () => {
  const waves = (forge: Forge, wave: Record<string, unknown>): Doc => {
    const spec = { name: "w", op: "w", plan: ["product", "plan", "{target}", "--out", "{plan}"], apply: ["product", "apply", "{target}", "--plan", "{plan}"], waves: [{ name: "prod", runs: [{ target: "prod" }], setup: [{ run: "warm" }], ...wave }] } as unknown as OpWavesSpec;
    const options = {
      specFile: "waves.json",
      bin: "product",
      beforeMerge: { merge: "manual" as const },
      beforeScript: ["warm-line"],
      extraScript: ["extra"],
      waveJobs: { prod: { before: [{ name: "Log in", run: ["login"] }], report: { name: "Report", run: ["report"] } } },
    };
    return parseYAML((forge === "github" ? generateGithubOpWavesPipeline : generateForgejoOpWavesPipeline)(spec, options).files[0]!.yaml) as unknown as Doc;
  };
  // One job per test: each step it runs starts several processes.
  const JOBS = FORGES.flatMap((forge) => ["wave-1-prod-plan", "wave-1-prod"].map((name) => [forge, name] as const));

  test.each(JOBS)("%s %s: with no idTokens no step can request a token", async (forge, name) => {
    const job = waves(forge, {}).jobs[name]!;
    for (const command of ["warm", "warm-line", "login", "product", "extra", "report"]) cannotRequest((await runStep(calls(job, command)))[command]);
  });

  test.each(JOBS)("%s %s: with the wave's own idTokens the login and the command request them, and no other step can", async (forge, name) => {
    const { jobs } = waves(forge, { idTokens: { CLOUD_TOKEN: "sts.example.com/apply" }, planIdTokens: { CLOUD_TOKEN: "sts.example.com" } });
    const job = jobs[name]!;
    for (const command of ["warm", "warm-line", "extra", "report"]) cannotRequest((await runStep(calls(job, command)))[command]);
    // On Forgejo the plan job may ask for no token: its identity job asks for the one the plan reads.
    if (forge === "forgejo" && name === "wave-1-prod-plan") {
      expect(job["enable-openid-connect"]).toBeUndefined();
      expect(jobs[`${name}-identity`]!["enable-openid-connect"]).toBe(true);
      expect(jobs[`${name}-identity`]!.steps.at(-1)!.env).toEqual({ CHANT_PLAN_ID_TOKENS: '{"CLOUD_TOKEN":"sts.example.com"}' });
      return;
    }
    for (const command of ["login", "product"]) {
      const seen = (await runStep(calls(job, command)))[command]!;
      expect(seen, command).toContain(EMULATED_REQUEST_TOKEN);
      expect(seen, command).not.toContain(FORGE_SECRET);
    }
  });

  test("forgejo refuses a wave whose plan and apply ask for one audience, and GitHub tells them apart by their environment", () => {
    expect(() => waves("forgejo", { idTokens: { CLOUD_TOKEN: "sts.example.com" } })).toThrow(/wave "prod" plans a pull request's code with the id token CLOUD_TOKEN, whose audience "sts\.example\.com" its apply asks for too.*planIdTokens/);
    expect(() => waves("github", { idTokens: { CLOUD_TOKEN: "sts.example.com" } })).not.toThrow();
  });
});

describe("the plans job of a pull request", () => {
  const plansJob = (forge: Forge, recordPlans: Record<string, unknown>): Job => {
    const spec = { name: "w", op: "w", plan: ["product", "plan", "{target}", "--out", "{plan}"], apply: ["product", "apply", "{target}", "--plan", "{plan}"], waves: [{ name: "prod", runs: [{ target: "prod" }], approval: "pr-review", cloud: APPLY, setup: [{ run: "warm" }] }] } as unknown as OpWavesSpec;
    const { files } = (forge === "github" ? generateGithubOpWavesPipeline : generateForgejoOpWavesPipeline)(spec, { specFile: "waves.json", beforeScript: ["warm-line"], recordPlans: { before: [{ name: "Probe", run: ["login"] }], ...recordPlans } });
    const doc = parseYAML(files.find((f) => f.name === "w-plans.yml")!.yaml) as unknown as Doc;
    return doc.jobs["record-plans"]!;
  };
  const APPLY = { aws: { role: "arn:aws:iam::111111111111:role/up", region: "us-east-1", audience: "sts.amazonaws.com" } };
  const asksForToken = (job: Job): boolean => job.permissions?.["id-token"] === "write" || job["enable-openid-connect"] === true;

  test.each(FORGES)("%s: with cloud it trades for that identity before the checkout, and no step after it can request a token", async (forge) => {
    const job = plansJob(forge, { cloud: CLOUD });
    expect(asksForToken(job)).toBe(true);
    const [trade, checkout] = job.steps;
    expect(JSON.parse(trade!.env!.CHANT_CLOUD_TRADE!)).toEqual(CLOUD);
    expect(checkout!.env).toHaveProperty("CHANT_CHECKOUT_TOKEN");
    expect(JSON.stringify(job)).not.toContain(APPLY.aws.role);
    for (const command of ["warm", "warm-line", "login", "chant run"]) cannotRequest((await runStep(calls(job, command)))[command.split(" ")[0]!]);
  });

  test.each(FORGES)("%s: without cloud it asks for no token", (forge) => {
    const job = plansJob(forge, {});
    expect(asksForToken(job)).toBe(false);
    expect(job.steps.filter((s) => s.env?.CHANT_CLOUD_TRADE !== undefined)).toEqual([]);
  });
});

describe("a job group no identity rule covers", () => {
  const decl = { aws: { rules: [{ targets: ["shop/*"], plan: "arn:aws:iam::123456789012:role/shop-plan", apply: "arn:aws:iam::123456789012:role/shop-apply" }] } };
  const spec: OpWavesSpec = { name: "ship", op: "ship", plan: ["true", "{plan}"], apply: ["true"], waves: [{ name: "all", runs: [{ target: "shop/prod" }, { target: "docs/site" }], gate: "always", ...cloudIdentityWave(decl, "prod", undefined, ["shop/prod", "docs/site"]) }] };

  test.each(FORGES.flatMap((forge) => (["on merge", "before merge"] as const).map((when) => [forge, when] as const)))("%s, %s: its job trades for nothing, and the deciding job's identities stay in the deciding job", (forge, when) => {
    const options = { specFile: "waves.json", ...(when === "before merge" ? { beforeMerge: { merge: "manual" as const } } : {}) };
    const yaml = (forge === "github" ? generateGithubOpWavesPipeline : generateForgejoOpWavesPipeline)(spec, options).files.map((f) => f.yaml);
    const jobs = Object.assign({}, ...yaml.map((y) => (parseYAML(y) as unknown as Doc).jobs)) as Record<string, Job & { permissions?: Record<string, string>; "enable-openid-connect"?: boolean }>;
    const uncovered = Object.entries(jobs).filter(([name]) => /-default(-|$)/.test(name));
    expect(uncovered.length).toBeGreaterThan(0);
    for (const [name, job] of uncovered) {
      expect(job.steps.filter((s) => s.env?.CHANT_CLOUD_TRADE !== undefined), name).toEqual([]);
      expect(JSON.stringify(job), name).not.toContain("role/");
      expect(job.permissions?.["id-token"], name).toBeUndefined();
      expect(job["enable-openid-connect"], name).toBeUndefined();
    }
    expect(Object.entries(jobs).some(([name, job]) => !/-default(-|$)/.test(name) && JSON.stringify(job).includes("role/shop-apply"))).toBe(true);
  });
});

describe("the pull request loop's jobs that trade (#5715)", () => {
  const ESTATE: DriverComponent[] = [{ name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "terraform-apply", root: "net" }] }] }];

  test.each(FORGES)("%s apply before merge: after its trade no step can request a token, and the trade still can", (forge) => {
    const yaml = (forge === "github" ? generateGithubPipeline : generateForgejoPipeline)(ESTATE, { env: "prod", prLoop: { applyBeforeMerge: true, identity: { plan: CLOUD, apply: CLOUD } } }).yaml;
    const { jobs } = parseYAML(yaml) as unknown as Doc;
    for (const name of ["apply-plan", "apply"]) {
      const [trade, checkout, ...rest] = jobs[name]!.steps;
      // On Forgejo the job that plans the head may ask for no token at all: its identity job trades.
      expect(trade!.name, name).toMatch(forge === "forgejo" && name === "apply-plan" ? /^Take the cloud credentials/ : /^Trade the job's OIDC token/);
      expect(trade!.run, name).not.toContain("CHANT_NO_OIDC_REQUEST");
      // The checkout runs git alone, before any of the change's code.
      expect(checkout!.name, name).toBe("Check out the pull request's head");
      startsWithoutRequest(rest);
    }
    for (const name of ["apply-check", "apply-gate", "apply-record"]) expect(JSON.stringify(jobs[name]), name).not.toMatch(/CHANT_CLOUD_TRADE|id-token|openid/);
  });

  test.each(FORGES)("%s apply before merge: the steps of the plan and the apply that run the change's code see no token", async (forge) => {
    const yaml = (forge === "github" ? generateGithubPipeline : generateForgejoPipeline)(ESTATE, { env: "prod", beforeScript: ["warm-line"], extraScript: ["extra"], prLoop: { applyBeforeMerge: true, identity: { plan: CLOUD, apply: CLOUD } } }).yaml;
    const { jobs } = parseYAML(yaml) as unknown as Doc;
    for (const name of ["apply-plan", "apply"]) {
      cannotRequest((await runStep(calls(jobs[name]!, "warm-line")))["warm-line"]);
      const seen = await runStep(calls(jobs[name]!, "chant components"));
      cannotRequest(seen.chant);
      if (name === "apply") cannotRequest(seen.extra);
    }
  });

  const words = { product: "product", noun: ["stack", "stacks"] as [string, string], commands: { plan: "plan" as const, apply: "apply" as const, action: "action" as const }, approve: "product approve {gate} --plan {digest} {sign}", op: "w", gateName: "wave-{k}", approval: "per-wave" as const, bin: "product" };
  const sideJobs = (forge: Forge): Record<string, Job> => {
    const prLoop = { identity: { plan: CLOUD, apply: CLOUD }, prEnvironment: true, prEnvPlanIdentity: CLOUD, prEnvIdentity: CLOUD, actionJob: true, applyOnMerge: true, words };
    return (parseYAML((forge === "github" ? generateGithubPipeline : generateForgejoPipeline)(ESTATE, { env: "prod", beforeScript: ["warm-line"], extraScript: ["extra"], prLoop }).yaml) as unknown as Doc).jobs;
  };

  test.each(FORGES.flatMap((forge) => ["record", "apply", "env-down", "env-sweep", "action"].map((name) => [forge, name] as const)))("%s %s: after its trade no step can request a token, and its command keeps the job's token", async (forge, name) => {
    const [trade, ...rest] = sideJobs(forge)[name]!.steps;
    expect(trade!.env).toHaveProperty("CHANT_CLOUD_TRADE");
    expect(trade!.run).not.toContain("CHANT_NO_OIDC_REQUEST");
    startsWithoutRequest(rest);
    cannotRequest((await runStep(calls({ steps: rest }, "warm-line")))["warm-line"], true);
    // The record's and the apply's own lines need a repository; the other commands run as they are.
    if (name === "record" || name === "apply") return;
    const command = name === "action" ? "product" : "chant";
    const seen = (await runStep(calls({ steps: rest }, command)))[command];
    cannotRequest(seen, true);
    expect(seen).toContain(FORGE_SECRET);
  });

  test.each(FORGES)("%s: the environment's plan and apply run the change's code with no token after their trade, and the check between them trades for nothing", async (forge) => {
    const jobs = sideJobs(forge);
    for (const name of ["env-plan", "env-up"]) {
      // On Forgejo each has its identity job trade for it.
      expect(jobs[forge === "forgejo" ? `${name}-identity` : name]!.steps[0]!.env, name).toHaveProperty("CHANT_CLOUD_TRADE");
      cannotRequest((await runStep(calls(jobs[name]!, "warm-line")))["warm-line"]);
    }
    expect(JSON.stringify(jobs["env-check"])).not.toMatch(/CHANT_CLOUD_TRADE|id-token|openid/);
    expect((jobs["env-up"] as Job & { needs: string[] }).needs).toEqual(["env-check", ...(forge === "forgejo" ? ["env-up-identity"] : [])]);
  });
});

function startsWithoutRequest(steps: Step[]): void {
  const runs = steps.filter((s) => s.run !== undefined);
  expect(runs.length).toBeGreaterThan(0);
  for (const step of runs) expect(step.run!.split("\n")[0], step.name).toMatch(/exec env (-u \w+ )*-u ACTIONS_ID_TOKEN_REQUEST_TOKEN -u ACTIONS_ID_TOKEN_REQUEST_URL/);
}
