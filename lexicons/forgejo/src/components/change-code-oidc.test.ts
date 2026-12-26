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
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { EMULATED_JWT_PREFIX, EMULATED_REQUEST_TOKEN, startOidcEmulator, type OidcEmulator } from "@intentius/chant/__fixtures__/oidc-emulator";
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
  'out="$SEEN/$(basename "$0")"',
  'env >> "$out"',
  'if [ -r "/proc/$PPID/environ" ]; then tr "\\0" "\\n" < "/proc/$PPID/environ" >> "$out"; fi',
  `node -e 'const u=process.env.ACTIONS_ID_TOKEN_REQUEST_URL,k=process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;if(!u||!k){console.log("request:none");process.exit(0)}fetch(u+"&audience=x",{headers:{authorization:"bearer "+k}}).then(r=>r.text()).then(t=>console.log("request:"+t))' >> "$out"`,
  "",
].join("\n");
const COMMANDS = ["chant", "npm", "warm", "warm-line", "product", "login", "extra", "report"];

let emu: OidcEmulator;
beforeAll(async () => {
  emu = await startOidcEmulator();
});
afterAll(async () => {
  await emu.close();
});

/** Runs one rendered step with every token variable set. Returns what each command it called saw. */
async function runStep(step: Step): Promise<Record<string, string>> {
  const top = mkdtempSync(join(tmpdir(), "chant-change-oidc-5715-"));
  const [bin, seen, work, temp] = ["bin", "seen", "work", "temp"].map((d) => join(top, d)) as [string, string, string, string];
  for (const d of [bin, seen, work, temp]) mkdirSync(d);
  for (const name of COMMANDS) {
    writeFileSync(join(bin, name), PROBE);
    chmodSync(join(bin, name), 0o755);
  }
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
  const JOBS = ["wave-1-prod-plan", "wave-1-prod"];

  test.each(FORGES)("%s: with no idTokens no step can request a token", async (forge) => {
    const doc = waves(forge, {});
    for (const name of JOBS) for (const command of ["warm", "warm-line", "login", "product", "extra", "report"]) cannotRequest((await runStep(calls(doc.jobs[name]!, command)))[command]);
  });

  test.each(FORGES)("%s: with the wave's own idTokens the login and the command request them, and no other step can", async (forge) => {
    const doc = waves(forge, { idTokens: { CLOUD_TOKEN: "sts.example.com" } });
    for (const name of JOBS) {
      const job = doc.jobs[name]!;
      for (const command of ["warm", "warm-line", "extra", "report"]) cannotRequest((await runStep(calls(job, command)))[command]);
      for (const command of ["login", "product"]) {
        const seen = (await runStep(calls(job, command)))[command]!;
        expect(seen, `${name}: ${command}`).toContain(EMULATED_REQUEST_TOKEN);
        expect(seen, `${name}: ${command}`).not.toContain(FORGE_SECRET);
      }
    }
  });
});

describe("the pull request loop's apply before merge (#5715)", () => {
  const ESTATE: DriverComponent[] = [{ name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "terraform-apply", root: "net" }] }] }];

  test.each(FORGES)("%s: after its trade no step can request a token, and the trade still can", (forge) => {
    const yaml = (forge === "github" ? generateGithubPipeline : generateForgejoPipeline)(ESTATE, { env: "prod", prLoop: { applyBeforeMerge: true, identity: { plan: CLOUD, apply: CLOUD } } }).yaml;
    const [trade, ...rest] = (parseYAML(yaml) as unknown as Doc).jobs.apply!.steps;
    expect(trade!.name).toMatch(/^Trade the job's OIDC token/);
    expect(trade!.run).not.toContain("CHANT_NO_OIDC_REQUEST");
    const runs = rest.filter((s) => s.run !== undefined);
    expect(runs.length).toBeGreaterThan(0);
    for (const step of runs) expect(step.run!.split("\n")[0], step.name).toContain("exec env -u ACTIONS_ID_TOKEN_REQUEST_TOKEN -u ACTIONS_ID_TOKEN_REQUEST_URL");
  });
});
