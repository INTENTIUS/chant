/**
 * One rule for every generated pipeline that applies on an op runtime: the
 * credential that starts the machine reaches the applying job alone. The
 * cases are every forge, every way an apply is delivered and every form the
 * credential takes, so a new one is a row here.
 *
 * GitHub and Forgejo hand a job the secrets its file names, so there the
 * rule is about which job names it. On GitHub that job is in an environment,
 * where the secret can be kept. GitLab hands a variable to every job in its
 * scope, so there the applying job is alone in its environment, and every
 * other job ends with exit 9 when the variable reaches it.
 */

import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vitest";
import { startCredentialNames } from "@intentius/chant/ci-apply-stage";
import type { DriverComponent } from "@intentius/chant/components/driver";
import type { OpWaveRuntime, OpWavesSpec } from "@intentius/chant/op/op-waves";
import { asPipelineSpec } from "@intentius/chant/pipeline";
import { generatePipeline } from "@intentius/chant/pipeline/generate";
import { parseYAML } from "@intentius/chant/yaml";
import { generateGithubOpWavesPipeline } from "@intentius/chant-lexicon-github/components/generate-op-waves-pipeline";
import { generateGithubPipeline } from "@intentius/chant-lexicon-github/components/generate-pipeline";
import { generateProductPlanPipeline } from "@intentius/chant-lexicon-github/components/product-plan-pipeline";
import { githubPlugin } from "@intentius/chant-lexicon-github/plugin";
import { generateForgejoOpWavesPipeline } from "@intentius/chant-lexicon-forgejo/components/generate-op-waves-pipeline";
import { generateForgejoPipeline } from "@intentius/chant-lexicon-forgejo/components/generate-pipeline";
import { generateForgejoProductPlanPipeline } from "@intentius/chant-lexicon-forgejo/components/product-plan-pipeline";
import { forgejoPlugin } from "@intentius/chant-lexicon-forgejo/plugin";
import { generateGitlabOpWavesPipeline } from "@intentius/chant-lexicon-gitlab/components/generate-op-waves-pipeline";
import { generateGitlabPipeline } from "@intentius/chant-lexicon-gitlab/components/generate-pipeline";
import { generateGitlabProductPlanPipeline } from "@intentius/chant-lexicon-gitlab/components/product-plan-pipeline";
import { gitlabPlugin } from "@intentius/chant-lexicon-gitlab/plugin";

const FORGES = ["github", "forgejo", "gitlab"] as const;
type Forge = (typeof FORGES)[number];
interface Job {
  environment?: { name?: string };
  script?: string[];
}

const G = {
  github: { loop: generateGithubPipeline, product: generateProductPlanPipeline, waves: generateGithubOpWavesPipeline, plugin: githubPlugin },
  forgejo: { loop: generateForgejoPipeline, product: generateForgejoProductPlanPipeline, waves: generateForgejoOpWavesPipeline, plugin: forgejoPlugin },
  gitlab: { loop: generateGitlabPipeline, product: generateGitlabProductPlanPipeline, waves: generateGitlabOpWavesPipeline, plugin: gitlabPlugin },
};

const trade = (role: string) => ({ aws: { role: `arn:aws:iam::111111111111:role/${role}`, region: "us-east-1", audience: "sts.amazonaws.com" } });
const ref = (forge: Forge, name: string): string => (forge === "gitlab" ? `$${name}` : `\${{ secrets.${name} }}`);

/** Each form of the credential: the CI/CD secrets it is, or the role it trades for. */
const RUNTIMES: Record<string, (forge: Forge) => OpWaveRuntime> = {
  "Fly, a token": (f) => ({ name: "fly", profile: "prod", variables: { FLY_API_TOKEN: ref(f, "FLY_START") } }),
  "Kubernetes, a kubeconfig": (f) => ({ name: "k8s", variables: { KUBECONFIG: ref(f, "KUBE_START"), CHANT_GIT_READ_TOKEN: ref(f, "READS") } }),
  "AWS, static keys": (f) => ({ name: "aws", variables: { AWS_ACCESS_KEY_ID: ref(f, "START_ID"), AWS_SECRET_ACCESS_KEY: ref(f, "START_KEY"), AWS_REGION: "us-east-1" } }),
  "AWS, a role": () => ({ name: "aws", cloud: trade("starter") as never }),
};

const WORDS = { product: "product", bin: "product", commands: { plan: "plan" as const, apply: "apply" as const } };
const ESTATE: DriverComponent[] = [{ name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "terraform-apply", root: "net" }] }] }];
const spec = (runtime: OpWaveRuntime, environment?: string): OpWavesSpec =>
  ({ name: "up", op: "up", plan: ["product", "plan", "{target}", "{plan}"], apply: ["product", "apply", "{target}", "{plan}"], waves: [{ name: "prod", runs: [{ target: "a" }, { target: "b" }], shares: 2, runtime, cloud: trade("plan"), ...(environment ? { environment: { name: environment } } : {}) }] }) as unknown as OpWavesSpec;
const loop = (runtime: OpWaveRuntime) => ({ identity: { plan: trade("plan"), apply: trade("up") }, prEnvironment: true, prEnvPlanIdentity: trade("plan"), prEnvIdentity: trade("review"), applyBeforeMerge: true, applyRuntime: runtime, checkJob: true, words: WORDS });
const PLAN_VERB = { command: "product plan --out {output}", replan: { reply: true }, pending: true, recordOnMerge: true };

/** A delivery: the files it renders, the jobs that start a machine in them, and the environment those are in when the forge has them. */
interface Delivery {
  files: (forge: Forge, runtime: OpWaveRuntime) => string[] | Promise<string[]>;
  starts: RegExp;
  environment: string;
  /** GitLab's, where another job reads the variables of the environment above. */
  onGitlab?: string;
}
const waves = (environment?: string, more: object = {}): Delivery["files"] => (f, r) => G[f].waves(spec(r, environment), { specFile: "waves.json", words: WORDS, ...more } as never).files.map((x) => x.yaml);
const promoted = (forgeEnvironment?: string): Delivery["files"] => async (f, runtime) => {
  const at = (target: string, extra: object = {}) => ({ name: target, runs: [{ target }], ...extra });
  const s = asPipelineSpec({
    name: "shop",
    defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" } },
    promote: { through: "waves" },
    recheck: { schedule: "0 * * * *" },
    stages: [{ name: "dev", waves: [at("dev")] }, { name: "prod", waves: [at("eu", { runtime })], publish: { url: { member: "eu", output: "url" } }, ...(forgeEnvironment ? { forgeEnvironment: { name: forgeEnvironment } } : {}) }],
  } as never);
  const out = await generatePipeline(s, f, { identity: { aws: { region: "us-east-1", rules: [{ plan: trade("plan").aws.role, apply: trade("up").aws.role }] } } as never }, G[f].plugin as never);
  if (out.error) throw new Error(out.error);
  return out.files!.filter((x) => x.name.startsWith("shop-promote.")).map((x) => x.yaml);
};
const DELIVERIES: Record<string, Delivery> = {
  "waves after merge": { files: waves(), starts: /^wave-1-prod-share-[12]$/, environment: "product-apply" },
  "waves after merge, in an environment": { files: waves("production"), starts: /^wave-1-prod-share-[12]$/, environment: "production" },
  "waves before merge": { files: waves(undefined, { beforeMerge: { merge: "manual" } }), starts: /^wave-1-prod-share-[12]$/, environment: "product-apply" },
  "waves before merge, in an environment": { files: waves("production", { beforeMerge: { merge: "auto", mergeTokenSecret: "MERGES" } }), starts: /^wave-1-prod-share-[12]$/, environment: "production" },
  "the pull request loop, before merge": { files: (f, r) => [G[f].loop(ESTATE, { env: "prod", prLoop: loop(r) } as never).yaml], starts: /^apply$/, environment: "product-apply" },
  "a product plan, before merge": { files: (f, r) => [G[f].product("prod", { productPlan: PLAN_VERB, ...loop(r), ...(f === "gitlab" ? { noteCommands: true } : {}) } as never).yaml], starts: /^apply$/, environment: "product-apply" },
  "a promoted stage": { files: promoted(), starts: /^promote-prod-wave-1-eu-share-1$/, environment: "chant-apply" },
  "a promoted stage, in an environment": { files: promoted("production"), starts: /^promote-prod-wave-1-eu-share-1$/, environment: "production", onGitlab: "production-apply" },
};

function jobsOf(forge: Forge, files: string[]): Array<[string, Job]> {
  return files.flatMap((text) => {
    const doc = parseYAML(text) as Record<string, unknown>;
    return Object.entries((forge === "gitlab" ? doc : doc.jobs) as Record<string, Job>).filter(([, j]) => forge !== "gitlab" || Array.isArray(j?.script));
  });
}

const cases = FORGES.flatMap((forge) => Object.keys(DELIVERIES).flatMap((delivery) => Object.keys(RUNTIMES).map((runtime) => [forge, delivery, runtime] as const)));

describe("only the applying job can read what starts the machine", () => {
  test.each(cases)("on %s, %s: %s", async (forge, delivery, form) => {
    const runtime = RUNTIMES[form]!(forge);
    const { files, starts, environment, onGitlab } = DELIVERIES[delivery]!;
    const jobs = jobsOf(forge, await files(forge, runtime));
    const secrets = startCredentialNames(runtime.variables);
    expect(secrets.length > 0 || runtime.cloud !== undefined).toBe(true);
    expect(secrets).not.toContain("READS");

    // A GitLab refusal line names the variables too, to end on them.
    const uses = (job: Job): boolean => {
      const text = JSON.stringify({ ...job, ...(job.script ? { script: job.script.filter((l) => !l.startsWith("chant_start=")) } : {}) });
      return text.includes("role/starter") || secrets.some((s) => new RegExp(`\\b${s}\\b`).test(text));
    };
    const starting = jobs.filter(([name]) => starts.test(name));
    expect(starting.length).toBeGreaterThan(0);
    expect(jobs.filter(([, job]) => uses(job)).map(([name]) => name)).toEqual(starting.map(([name]) => name));

    if (forge === "forgejo") {
      expect(jobs.every(([, job]) => job.environment === undefined)).toBe(true);
      return;
    }
    const scope = forge === "gitlab" ? (onGitlab ?? environment) : environment;
    expect(starting.map(([, job]) => job.environment?.name)).toEqual(starting.map(() => scope));
    if (forge !== "gitlab") return;
    expect(jobs.filter(([, job]) => job.environment?.name === scope).map(([name]) => name)).toEqual(starting.map(([name]) => name));
    if (secrets.length === 0) return;
    for (const [name, job] of jobs) {
      const line = job.script!.find((l) => l.startsWith("chant_start="));
      if (starts.test(name)) {
        expect(line, name).toBeUndefined();
        continue;
      }
      // Nothing but the job guard comes before it.
      expect(job.script!.indexOf(line!), name).toBeLessThanOrEqual(1);
      const run = (env: Record<string, string>) => spawnSync("sh", ["-eu", "-c", `${line}\necho ran`], { env: { PATH: process.env.PATH ?? "", ...env }, encoding: "utf8" });
      for (const secret of secrets) {
        const r = run({ [secret]: "s3cret" });
        expect(r, name).toMatchObject({ status: 9, stdout: "" });
        expect(r.stderr).toContain(`to the environment ${scope}`);
        expect(r.stderr).not.toContain("s3cret");
      }
      expect(run({}), name).toMatchObject({ status: 0, stdout: "ran\n" });
    }
  }, 60_000);
});

test.each(["github", "gitlab"] as const)("on %s, a plan in the environment the applying job takes by default is refused", (forge) => {
  const s = spec(RUNTIMES["Fly, a token"]!(forge));
  const planned = { ...s, waves: [{ ...s.waves[0]!, planEnvironment: { name: "product-apply" } }] };
  for (const more of [{}, { beforeMerge: { merge: "manual" } }]) {
    expect(() => G[forge].waves(planned, { specFile: "waves.json", words: WORDS, ...more } as never)).toThrow('its planEnvironment is "product-apply"');
  }
});

test("the names that start a machine are the secrets a runtime's variables read, without git tokens and the forge's own", () => {
  expect(startCredentialNames({ A: "$FLY", B: "${KUBE}", C: "literal", D: "$$NOT", E: "$CI_PROJECT_ID", CHANT_GIT_TOKEN: "$PUSHES", F: "$CHANT_FORGE_TOKEN", G: "$ID:$KEY" })).toEqual(["FLY", "KUBE", "ID", "KEY"]);
  expect(startCredentialNames({ A: "${{ secrets.FLY }}", B: "${{ github.token }}", C: "${{ secrets.GITHUB_TOKEN }}" })).toEqual(["FLY"]);
  expect(startCredentialNames(undefined)).toEqual([]);
});
