/**
 * #5715 on GitLab: the lines of a job that run a change's code start without
 * the job's `id_tokens`. Each test runs a rendered script as GitLab does
 * (one shell, with the job's tokens in its environment). Every command is a
 * probe that writes the environment it got. Test values only. The temp
 * directories are left for the system to clear.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import type { ScheduledOpSpec } from "@intentius/chant/lexicon";
import type { OpWavesSpec } from "@intentius/chant/op/op-waves";
import { parseYAML } from "@intentius/chant/yaml";
import { generateGitlabOpPipeline } from "./generate-op-pipeline";
import { generateGitlabOpWavesPipeline } from "./generate-op-waves-pipeline";
import { generateGitlabProductPlanPipeline } from "./product-plan-pipeline";

type Job = { id_tokens?: Record<string, unknown>; script: string[]; after_script?: string[] };
const COMMANDS = ["chant", "warm", "warm-line", "product", "login", "report"];
const SECRETS = { CI_JOB_TOKEN: "job-secret-5715", CHANT_ID_TOKEN_AWS: "jwt-aws-5715", CLOUD_TOKEN: "jwt-own-5715" };

/** The probe under each command's name, written once: a system may check each new executable as it first runs. */
let bin: string;
beforeAll(() => {
  bin = mkdtempSync(join(tmpdir(), "chant-change-oidc-gitlab-bin-5715-"));
  writeFileSync(join(bin, "probe"), '#!/bin/sh\nenv >> "$SEEN/${0##*/}"\n');
  chmodSync(join(bin, "probe"), 0o755);
  for (const name of COMMANDS) symlinkSync("probe", join(bin, name));
});

/** Runs `lines` in one shell with the job token and `tokens` set. Returns what each command saw. */
function runScript(lines: string[], tokens: Record<string, string> = SECRETS): Record<string, string> {
  const top = mkdtempSync(join(tmpdir(), "chant-change-oidc-gitlab-5715-"));
  const [seen, work] = ["seen", "work"].map((d) => join(top, d)) as [string, string];
  for (const d of [seen, work]) mkdirSync(d);
  execFileSync("bash", ["-e"], { input: `${lines.join("\n")}\n`, cwd: work, env: { PATH: `${bin}:${process.env.PATH!}`, HOME: top, SEEN: seen, ...tokens } });
  return Object.fromEntries(COMMANDS.filter((c) => existsSync(join(seen, c))).map((c) => [c, readFileSync(join(seen, c), "utf8")]));
}
const holdsNone = (text: string | undefined): void => {
  expect(text).toBeDefined();
  for (const secret of Object.values(SECRETS)) expect(text).not.toContain(secret);
};

describe("a review job on GitLab (#5715)", () => {
  const spec: ScheduledOpSpec = { name: "pr-review", trigger: { kind: "pull_request" }, reviewAgent: true, permissions: { "id-token": "write" } };

  test("declares no id_tokens, and its script's commands hold no token", () => {
    const job = (parseYAML(generateGitlabOpPipeline([spec], { beforeScript: ["warm-line"] }).files[0]!.yaml) as Record<string, Job>)["pr-review"]!;
    expect(job.id_tokens).toBeUndefined();
    const seen = runScript(job.script, { CI_JOB_TOKEN: SECRETS.CI_JOB_TOKEN, CHANT_ID_TOKEN_AWS: SECRETS.CHANT_ID_TOKEN_AWS });
    holdsNone(seen["warm-line"]);
    holdsNone(seen.chant);
  });

  test("a token the spec names itself is refused by name", () => {
    expect(() => generateGitlabOpPipeline([{ ...spec, gitlab: { idTokens: { MY_TOKEN: { aud: "x" } } } }])).toThrow(/reviewAgent and gitlab\.idTokens \(MY_TOKEN\)/);
  });
});

describe("a product plan with its own idTokens on GitLab (#5715)", () => {
  const words = { product: "product", noun: ["root", "roots"] as [string, string], commands: { plan: "plan" as const }, approve: "product approve {gate} --plan {digest} {sign}", op: "w", gateName: "wave-{k}", approval: "per-wave" as const, bin: "product chant" };

  test("the setup lines hold no token, and the plan verb gets the one it asked for", () => {
    const { entries } = generateGitlabProductPlanPipeline("default", { words, beforeScript: ["warm-line"], productPlan: { command: "product plan", setup: [{ run: "warm" }], idTokens: { CLOUD_TOKEN: "sts.example.com" } } });
    const seen = runScript((entries.find(([k]) => k === "plan")![1] as Job).script);
    holdsNone(seen.warm);
    holdsNone(seen["warm-line"]);
    expect(seen.product).toContain(`CLOUD_TOKEN=${SECRETS.CLOUD_TOKEN}`);
    expect(seen.product).not.toContain(SECRETS.CI_JOB_TOKEN);
    expect(seen.product).not.toContain("_HELD=");
  });
});

describe("the plans job of a merge request on GitLab", () => {
  const cloud = (role: string) => ({ aws: { role: `arn:aws:iam::111111111111:role/${role}`, region: "us-east-1", audience: "sts.amazonaws.com" } });
  const plansJob = (recordPlans: Record<string, unknown>) => {
    const spec = { name: "w", op: "w", plan: ["product", "plan", "{target}", "--out", "{plan}"], apply: ["product", "apply", "{target}", "--plan", "{plan}"], waves: [{ name: "prod", runs: [{ target: "prod" }], approval: "pr-review", cloud: cloud("up") }] } as unknown as OpWavesSpec;
    const yaml = generateGitlabOpWavesPipeline(spec, { specFile: "waves.json", beforeScript: ["warm-line"], recordPlans: { before: [{ name: "Probe", run: ["login"] }], ...recordPlans } }).files[0]!.yaml;
    return (parseYAML(yaml) as Record<string, Job & { variables: Record<string, string> }>)["w-record-plans"]!;
  };

  test("with cloud it trades for that identity first, and the merge request's code gets none of the job's id tokens", () => {
    const job = plansJob({ cloud: cloud("preview"), idTokens: { CLOUD_TOKEN: "sts.example.com" } });
    expect(job.id_tokens).toEqual({ CLOUD_TOKEN: { aud: "sts.example.com" }, CHANT_ID_TOKEN_AWS: { aud: "sts.amazonaws.com" } });
    expect(JSON.parse(job.variables.CHANT_CLOUD_TRADE!)).toEqual(cloud("preview"));
    expect(JSON.stringify(job)).not.toContain("role/up");
    expect(job.script[0]).toMatch(/^CHANT_CLOUD_TRADE_VARS=/);
    // From the unset on: the trade itself needs a cloud.
    const seen = runScript(job.script.slice(1), { CHANT_ID_TOKEN_AWS: SECRETS.CHANT_ID_TOKEN_AWS, CLOUD_TOKEN: SECRETS.CLOUD_TOKEN });
    for (const command of ["warm-line", "login", "chant"]) holdsNone(seen[command]);
  });

  test("without cloud it declares no id_tokens and trades nothing", () => {
    const job = plansJob({});
    expect(job.id_tokens).toBeUndefined();
    expect(job.variables.CHANT_CLOUD_TRADE).toBeUndefined();
  });
});

describe("a before-merge wave's plan and apply jobs on GitLab (#5715)", () => {
  const spec = { name: "w", op: "w", plan: ["product", "plan", "{target}", "--out", "{plan}"], apply: ["product", "apply", "{target}", "--plan", "{plan}"], waves: [{ name: "prod", runs: [{ target: "prod" }], setup: [{ run: "warm" }], idTokens: { CLOUD_TOKEN: "sts.example.com" } }] } as unknown as OpWavesSpec;
  const doc = parseYAML(
    generateGitlabOpWavesPipeline(spec, { specFile: "waves.json", bin: "product", beforeMerge: { merge: "manual" }, beforeScript: ["warm-line"], waveJobs: { prod: { before: [{ name: "Log in", run: ["login"] }], report: { name: "Report", run: ["report"] } } } }).files[0]!.yaml,
  ) as Record<string, Job>;

  test.each(["wave-1-prod-plan", "wave-1-prod"])("%s: the setup lines and the report hold no token; the login and the command get the wave's own", (name) => {
    const job = doc[name]!;
    // From the first hold on: the lines before it are the guard and the checkout, which need a forge.
    const seen = runScript(job.script.slice(job.script.findIndex((l) => l.startsWith("CLOUD_TOKEN_HELD="))));
    holdsNone(seen.warm);
    holdsNone(seen["warm-line"]);
    for (const command of ["login", "product"]) {
      expect(seen[command]).toContain(`CLOUD_TOKEN=${SECRETS.CLOUD_TOKEN}`);
      expect(seen[command]).not.toContain(SECRETS.CI_JOB_TOKEN);
    }
    // after_script is a shell of its own, which GitLab gives the job's tokens again.
    holdsNone(runScript(job.after_script!).report);
  });
});
