/**
 * One rule for every generated job that runs a pull request's code, on
 * GitHub, Forgejo and GitLab: the checkout keeps no token, the job asks for
 * no scope that writes, and no step after the checkout starts with a forge
 * token, an OIDC request or an id token it did not ask for.
 *
 * `RUNS_CHANGE` names the jobs, so the file reads as the list of them. A
 * second test finds the jobs of a pull request's own pipeline from the
 * generated documents, and fails for one that is not on the list and does
 * not check out the base commit first.
 *
 * On GitLab the same jobs drop the model keys the pipeline names
 * (`modelKeys`), which GitLab hands every job as project variables. The
 * agent's job keeps the key of the model it runs.
 *
 * With `wave-refused: summary` no job that runs the change's code holds the
 * summary's key on any forge.
 *
 * The rule has no exception. A job that runs a pull request's code before the
 * merge holds the identity that applies only where a gate job, which runs the
 * target branch's code, has decided that commit and its plan first. With a
 * runtime no job that runs the change's code holds it at all.
 */

import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vitest";
import { FORGE_TOKEN_VARS } from "@intentius/chant/ci-handover";
import { contractTrust, pipelineContract } from "@intentius/chant/forge-check";
import type { DriverComponent } from "@intentius/chant/components/driver";
import { productPipelineJobs } from "@intentius/chant/components/product-pipeline";
import type { ScheduledOpSpec } from "@intentius/chant/lexicon";
import type { OpWavesSpec } from "@intentius/chant/op/op-waves";
import { parseYAML } from "@intentius/chant/yaml";
import { generateGithubOpPipeline } from "@intentius/chant-lexicon-github/components/generate-op-pipeline";
import { generateGithubOpWavesPipeline } from "@intentius/chant-lexicon-github/components/generate-op-waves-pipeline";
import { generateGithubPipeline } from "@intentius/chant-lexicon-github/components/generate-pipeline";
import { generateProductPlanPipeline } from "@intentius/chant-lexicon-github/components/product-plan-pipeline";
import { generateForgejoProductPlanPipeline } from "@intentius/chant-lexicon-forgejo/components/product-plan-pipeline";
import { generateForgejoOpPipeline }from "@intentius/chant-lexicon-forgejo/components/generate-op-pipeline";
import { generateForgejoOpWavesPipeline } from "@intentius/chant-lexicon-forgejo/components/generate-op-waves-pipeline";
import { generateForgejoPipeline } from "@intentius/chant-lexicon-forgejo/components/generate-pipeline";
import { generateGitlabOpPipeline } from "@intentius/chant-lexicon-gitlab/components/generate-op-pipeline";
import { generateGitlabOpWavesPipeline } from "@intentius/chant-lexicon-gitlab/components/generate-op-waves-pipeline";
import { generateGitlabPipeline } from "@intentius/chant-lexicon-gitlab/components/generate-pipeline";
import { generateGitlabProductPlanPipeline } from "@intentius/chant-lexicon-gitlab/components/product-plan-pipeline";

const FORGES = ["github", "forgejo", "gitlab"] as const;
type Forge = (typeof FORGES)[number];
interface Step { name?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> }
interface Job { if?: string; needs?: Array<string | { job: string }>; permissions?: Record<string, string>; "enable-openid-connect"?: boolean; id_tokens?: Record<string, { aud: string | string[] }>; env?: Record<string, string>; steps: Step[]; script: string[]; rules?: Array<{ if?: string; when?: string }>; variables?: Record<string, unknown>; environment?: { name?: string; action?: string } }

const CLOUD = { aws: { role: "arn:aws:iam::111111111111:role/preview", region: "us-east-1", audience: "sts.amazonaws.com" } };
/** The identity that applies, which no job holds beside a pull request's code before that commit and its plan are approved. */
const UP = { aws: { ...CLOUD.aws, role: "arn:aws:iam::111111111111:role/up" } };
const ESTATE: DriverComponent[] = [{ name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "terraform-apply", root: "net" }] }] }];
const LINES = { beforeScript: ["npm ci"] };
const LOOP = { env: "prod", ...LINES, prLoop: { identity: { plan: CLOUD, apply: UP }, prEnvironment: true, prEnvPlanIdentity: CLOUD, prEnvIdentity: UP, applyBeforeMerge: true, checkJob: true } };
const PRODUCT_WORDS = { product: "product", bin: "product", commands: { plan: "plan" as const, apply: "apply" as const } };
/** The pull request loop, whose plan a comment runs again. */
const PREVIEWED = { ...LOOP, prLoop: { ...LOOP.prLoop, words: PRODUCT_WORDS, previewComment: true } };
/** The identity that starts a machine, and the runtime both products apply on with it. */
const STARTER = { aws: { ...CLOUD.aws, role: "arn:aws:iam::111111111111:role/starter" } };
const RUNTIME = { name: "fly", profile: "prod", cloud: STARTER };
const waves = (approval?: "pr-review", runtime?: typeof RUNTIME): OpWavesSpec => ({ name: "up", op: "up", plan: ["product", "plan", "{target}", "{plan}"], apply: ["product", "apply", "{target}", "{plan}"], waves: [{ name: "prod", runs: [{ target: "prod" }], setup: [{ run: "warm" }], ...(runtime ? { runtime } : { cloud: UP }), planCloud: CLOUD, ...(approval ? { approval } : {}) }] }) as unknown as OpWavesSpec;
const RECORD = { specFile: "waves.json", words: PRODUCT_WORDS, ...LINES, recordPlans: { cloud: CLOUD, before: [{ name: "Probe", run: ["probe"] }] } };
const EARLY = { specFile: "waves.json", words: PRODUCT_WORDS, ...LINES, beforeMerge: { merge: "manual" as const } };
const REVIEW: ScheduledOpSpec = { name: "review", trigger: { kind: "pull_request" }, reviewAgent: true };
const KEYED: ScheduledOpSpec = { ...REVIEW, reviewAgent: { keyEnv: "MODEL_KEY", command: "review-it", timeout: 5 } };
const AGENT: ScheduledOpSpec = { name: "agent", agent: { on: "comment", comment: "/chant agent", maxRuns: 3, timeout: 20 } };
const FMT: ScheduledOpSpec = { name: "fmt", commit: { on: "comment", comment: "/chant fmt", command: ["fmt"], allowed: ["infra/"], tokenEnv: "PUSH_TOKEN" } };

const G = {
  github: { loop: generateGithubPipeline, waves: generateGithubOpWavesPipeline, op: generateGithubOpPipeline },
  forgejo: { loop: generateForgejoPipeline, waves: generateForgejoOpWavesPipeline, op: generateForgejoOpPipeline },
  gitlab: { loop: generateGitlabPipeline, waves: generateGitlabOpWavesPipeline, op: generateGitlabOpPipeline },
};

const PRODUCT = { github: generateProductPlanPipeline, forgejo: generateForgejoProductPlanPipeline, gitlab: generateGitlabProductPlanPipeline };

/** plywood's pull request file: a product plan beside the loop's side jobs. */
const earlyProduct = (forge: Forge, more: Record<string, unknown> = {}): string =>
  PRODUCT[forge]("prod", { words: PRODUCT_WORDS, ...LINES, productPlan: PLAN_VERB, ...LOOP.prLoop, ...(forge === "gitlab" ? { noteCommands: true } : {}), ...more } as never).yaml;

/** Each shape's generated files, by forge. */
const SHAPES: Record<string, (forge: Forge) => string[]> = {
  "the pull request loop": (f) => [G[f].loop(ESTATE, PREVIEWED).yaml],
  "waves that record a head's plans": (f) => G[f].waves(waves("pr-review"), RECORD).files.map((x) => x.yaml),
  "the pull request loop on a runtime": (f) => [G[f].loop(ESTATE, { ...PREVIEWED, prLoop: { ...PREVIEWED.prLoop, applyRuntime: RUNTIME } }).yaml],
  "a product plan with an apply before merge": (f) => [earlyProduct(f)],
  "a product plan with an apply before merge on a runtime": (f) => [earlyProduct(f, { applyRuntime: RUNTIME })],
  "waves before merge": (f) => G[f].waves(waves(), EARLY).files.map((x) => x.yaml),
  "waves before merge on a runtime": (f) => G[f].waves(waves(undefined, RUNTIME), EARLY).files.map((x) => x.yaml),
  "a review": (f) => G[f].op([REVIEW], LINES).files.map((x) => x.yaml),
  "a review that names its model's key": (f) => G[f].op([KEYED], LINES).files.map((x) => x.yaml),
  "an agent": (f) =>G[f].op([AGENT], LINES).files.map((x) => x.yaml),
  "a commit command": (f) => G[f].op([FMT], LINES).files.map((x) => x.yaml),
};

/** The jobs of each shape that run the change's code. */
const RUNS_CHANGE: Record<string, readonly string[]> = {
  "the pull request loop": ["plan", "comment-preview", "check", "env-plan", "env-up", "apply-plan", "apply"],
  "the pull request loop on a runtime": ["plan", "comment-preview", "check", "env-plan", "env-up", "apply-plan"],
  "a product plan with an apply before merge": ["plan", "replan", "check", "env-plan", "env-up", "apply-plan", "apply"],
  "a product plan with an apply before merge on a runtime": ["plan", "replan", "check", "env-plan", "env-up", "apply-plan"],
  "waves that record a head's plans": ["record-plans"],
  "waves before merge": ["wave-1-prod-plan", "wave-1-prod"],
  "waves before merge on a runtime": ["wave-1-prod-plan"],
  "a review": ["review"],
  "a review that names its model's key": ["review"],
  "an agent": ["agent"],
  "a commit command": ["fmt"],
};

/**
 * On GitLab a comment plans in the merge request's own pipeline, and a job of
 * the default branch's that needs the change's code run plays `<job>-run`
 * there.
 */
const ON_GITLAB: Record<string, string | undefined> = { "comment-preview": undefined, replan: undefined, "apply-plan": "apply-plan-run", "wave-1-prod-plan": "wave-1-prod-plan-run", fmt: "fmt-run" };
const runsChange = (forge: Forge, shape: string): string[] => RUNS_CHANGE[shape]!.flatMap((n) => (forge === "gitlab" && n in ON_GITLAB ? (ON_GITLAB[n] ? [ON_GITLAB[n]] : []) : [n]));

type Found = { name: string; job: Job; doc: Record<string, unknown> };
function jobsOf(forge: Forge, files: string[]): Found[] {
  return files.flatMap((text) => {
    const doc = parseYAML(text) as Record<string, unknown>;
    const jobs = forge === "gitlab" ? Object.entries(doc).filter(([, v]) => Array.isArray((v as Job | null)?.script)) : Object.entries(doc.jobs as Record<string, unknown>);
    // GitLab's record job carries the pipeline's name.
    return jobs.map(([name, job]) => ({ name: name === "up-record-plans" ? "record-plans" : name, job: job as Job, doc }));
  });
}

const TOKEN = /\$\{\{[^}]*(github\.token|secrets\.GITHUB_TOKEN)/;
const holds = (env: Record<string, unknown> | undefined): string[] => Object.entries(env ?? {}).filter(([k, v]) => (FORGE_TOKEN_VARS as readonly string[]).includes(k) || TOKEN.test(String(v))).map(([k]) => k);
const clears = (line: string | undefined): boolean => FORGE_TOKEN_VARS.every((v) => new RegExp(`unset [^\\n]*\\b${v}\\b`).test(line ?? ""));

/** What is wrong with a GitHub or Forgejo job that runs the change's code. */
function actionsProblems(forge: Forge, { job, doc }: Found): string[] {
  const out: string[] = [];
  const permissions = job.permissions ?? (doc.permissions as Record<string, string> | undefined);
  // Forgejo ignores `permissions:`, so its token is held off by the steps alone.
  if (forge === "github") for (const scope of ["contents", "pull-requests", "issues", "actions", "packages", "statuses", "checks", "deployments"]) if (permissions?.[scope] === "write" || permissions === undefined) out.push(`asks for ${scope}: write`);
  out.push(...holds(job.env).map((v) => `the job's environment holds ${v}`), ...holds(doc.env as Record<string, unknown>).map((v) => `the workflow's environment holds ${v}`));
  const checkout = job.steps.findIndex((s) => /actions\/checkout@/.test(s.uses ?? "") || s.env?.CHANT_CHECKOUT_TOKEN !== undefined);
  if (checkout < 0) out.push("has no checkout");
  for (const [i, step] of job.steps.entries()) {
    const at = step.name ?? step.uses ?? step.run ?? "";
    if (/actions\/checkout@/.test(step.uses ?? "") && step.with?.["persist-credentials"] !== false) out.push(`${at}: keeps the checkout's token`);
    if (i <= checkout || step.run === undefined) continue;
    // `chant agent prepare` and `chant commit prepare` read the comment with the token, at the target branch's commit.
    if (/ prepare\b/.test(step.run)) continue;
    if (holds(step.env).length > 0) out.push(`${at}: holds ${holds(step.env).join(", ")}`);
    if (!clears(step.run.split("\n")[0])) out.push(`${at}: starts with the job's token variables`);
  }
  return out;
}

/** A line of a job that works at the target branch's commit and gives the change's tree to its last line alone. */
const AT_TARGET = /^chant (agent (prepare|run)|commit prepare)/;

/** What is wrong with a GitLab job that runs the change's code: it has the project's variables until its script drops them. */
function gitlabProblems({ job }: Found): string[] {
  const out = holds(job.variables).map((v) => `its variables hold ${v}`);
  const cleared = job.script.findIndex(clears);
  if (cleared < 0) return [...out, "never drops the forge tokens"];
  // An agent's and a commit command's job run in a pipeline of the target branch, at its commit: the change's tree is `run`'s alone.
  const atTarget = job.script.some((l) => AT_TARGET.test(l));
  const early = job.script.slice(0, cleared).filter((l) => (atTarget ? /^chant (commit|agent) run/ : /^(npm ci|warm|probe|product|chant (run|components|ci))/).test(l));
  return [...out, ...early.map((l) => `runs \`${l}\` with the forge tokens`)];
}

/** The CI/CD variables a product's config names for its models: the review's, the agent's, and the drift agent's. */
const KEYS = ["REVIEW_KEY", "AGENT_KEY", "DRIFT_KEY"];
const PLAN_VERB = { command: "product plan --out {output}", replan: { reply: true }, pending: true, recordOnMerge: true };
const KEYED_WAVES = { ...EARLY, modelKeys: KEYS, waveJobs: { prod: { report: { name: "Report", run: ["product report"] } } } };
const productPlan = (options: Record<string, unknown>): string[] => [
  generateGitlabProductPlanPipeline("prod", { words: PRODUCT_WORDS, ...LINES, noteCommands: true, productPlan: PLAN_VERB, modelKeys: KEYS, ...options } as never).yaml,
];
const op = (spec: ScheduledOpSpec): string[] => generateGitlabOpPipeline([spec], { ...LINES, modelKeys: KEYS }).files.map((f) => f.yaml);

/** Both products' GitLab files with model keys named: each job that runs the change's code, and the key its own model runs with. */
const KEYED_SHAPES: Record<string, { files: () => string[]; runs: Record<string, string | undefined> }> = {
  // plywood's pull request file.
  "a product plan, its check, its review environment and an apply before merge": {
    files: () => productPlan({ checkJob: true, prEnvironment: true, prEnvPlanIdentity: CLOUD, prEnvIdentity: CLOUD, applyBeforeMerge: true }),
    runs: { plan: undefined, check: undefined, "env-plan": undefined, "env-up": undefined, "apply-plan-run": undefined, apply: undefined },
  },
  // terragucci's plan jobs.
  "a product plan that trades": {
    files: () => productPlan({ words: { ...PRODUCT_WORDS, commands: { plan: "plan" } }, productPlan: { ...PLAN_VERB, trade: CLOUD } }),
    runs: { plan: undefined },
  },
  "the pull request loop": {
    files: () => [generateGitlabPipeline(ESTATE, { ...LOOP, prLoop: { ...LOOP.prLoop, words: PRODUCT_WORDS, previewComment: true, modelKeys: KEYS } }).yaml],
    runs: { plan: undefined, check: undefined, "env-plan": undefined, "env-up": undefined, "apply-plan-run": undefined, apply: undefined },
  },
  "waves that record a head's plans": {
    files: () => generateGitlabOpWavesPipeline(waves("pr-review"), { ...RECORD, modelKeys: KEYS }).files.map((x) => x.yaml),
    runs: { "record-plans": undefined },
  },
  "waves before merge": {
    files: () => generateGitlabOpWavesPipeline(waves(), KEYED_WAVES).files.map((x) => x.yaml),
    runs: { "wave-1-prod-plan-run": undefined, "wave-1-prod": undefined },
  },
  "a review": { files: () => op({ ...REVIEW, reviewAgent: { keyEnv: "REVIEW_KEY" } }), runs: { review: undefined } },
  "an agent": { files: () => op({ ...AGENT, agent: { ...AGENT.agent!, keyEnv: "AGENT_KEY" } }), runs: { agent: "AGENT_KEY" } },
  "a commit command": { files: () => op(FMT), runs: { "fmt-run": undefined } },
  "an Op of a pull request": { files: () => op({ name: "lint", trigger: { kind: "pull_request" } }), runs: { lint: undefined } },
};

const dropsKeys = (line: string, keys: readonly string[]): boolean => keys.every((k) => new RegExp(`(^|; )unset [^;\\n]*\\b${k}\\b`).test(line));

/** What is wrong with a GitLab job that runs the change's code beside the model keys `keys`. */
function keyProblems(job: Job & { after_script?: string[] }, keys: readonly string[]): string[] {
  const atTarget = job.script.some((l) => AT_TARGET.test(l));
  const runs = atTarget ? /^chant (commit|agent) run/ : /(^|\s)(npm ci|warm|probe|product|chant (run|components|ci))\b/;
  const out: string[] = [];
  for (const [at, lines] of [["script", job.script], ["after_script", job.after_script ?? []]] as const) {
    // The line that refuses a secret prints the product's name and runs nothing of it.
    const code = lines.findIndex((l) => !l.startsWith("chant_held=") && runs.test(l));
    if (at === "script" && code < 0) out.push("runs none of the change's code");
    if (code >= 0) for (const k of keys) if (!lines.slice(0, code).some((l) => dropsKeys(l, [k]))) out.push(`${at}: runs \`${lines[code]!.split("\n")[0]}\` with ${k}`);
  }
  return out;
}

/** Each job that applies with the change's code, the job that decides for it, and the plan job the decision reads. */
const DECIDED_BY: Record<string, { gate: string; plan: string }> = {
  "env-up": { gate: "env-check", plan: "env-plan" },
  apply: { gate: "apply-gate", plan: "apply-plan" },
  "wave-1-prod": { gate: "wave-1-prod-gate", plan: "wave-1-prod-plan" },
};
/** The jobs that check the change's head out before a merge. */
const checksOutHead = (forge: Forge, { job }: Found): boolean =>
  forge === "gitlab"
    ? job.script.some((l) => /git checkout (-q|--quiet) --detach "\$(HEAD_SHA|CHANT_BEFORE_MERGE_HEAD)"/.test(l))
    : job.steps.some((s) => s.env?.CHANT_CHECKOUT_TOKEN !== undefined && (s.env.HEAD_SHA !== undefined || /git checkout -q --detach "\$CHANT_BEFORE_MERGE_HEAD"/.test(s.run ?? "")));
const needsOf = (job: Job): string[] => [job.needs ?? []].flat().map((n) => (typeof n === "string" ? n : n.job));
/** The conditions a GitHub or Forgejo job starts under, its own and those of the jobs it needs. */
const startedBy = (jobs: Found[], job: Job): string => [job.if ?? "", ...needsOf(job).map((n) => { const found = jobs.find((j) => j.name === n); return found ? startedBy(jobs, found.job) : ""; })].join(" ");

const problems = (forge: Forge, found: Found): string[] => (forge === "gitlab" ? gitlabProblems(found) : actionsProblems(forge, found));

describe.each(FORGES)("%s: a job that runs a pull request's code holds no token that writes", (forge) => {
  test.each(Object.keys(SHAPES))("%s", (shape) => {
    const jobs = jobsOf(forge, SHAPES[shape]!(forge));
    for (const name of runsChange(forge, shape)) {
      const found = jobs.find((j) => j.name === name);
      expect(found, `${name} in ${jobs.map((j) => j.name).join(", ")}`).toBeDefined();
      expect(problems(forge, found!), name).toEqual([]);
    }
  });

  test.each(Object.keys(SHAPES))("the identity that applies reaches the change's code only after its gate: %s", (shape) => {
    const jobs = jobsOf(forge, SHAPES[shape]!(forge));
    for (const found of jobs) {
      const runs = runsChange(forge, shape).includes(found.name);
      if (checksOutHead(forge, found)) expect(runs, `${found.name} checks the change's head out`).toBe(true);
      if (!runs || !JSON.stringify(found.job).includes(UP.aws.role)) continue;
      const by = DECIDED_BY[found.name];
      expect(by, `${found.name} holds the identity that applies, and no gate decides for it`).toBeDefined();
      const gate = jobs.find((j) => j.name === by!.gate)!;
      expect(needsOf(found.job), found.name).toContain(by!.gate);
      expect(needsOf(gate.job), by!.gate).toContain(by!.plan);
      expect(runsChange(forge, shape)).not.toContain(by!.gate);
      expect(JSON.stringify(jobs.find((j) => j.name === by!.plan)!.job), by!.plan).not.toContain(UP.aws.role);
      // The job does not start when its gate refused.
      if (forge === "gitlab") expect((found.job.rules ?? []).some((r) => r.when === "always"), found.name).toBe(false);
      else expect(found.job.if, found.name).toMatch(new RegExp(`needs\\.${by!.gate}\\.(result == 'success'|outputs\\.\\w+ == 'true')`));
    }
  });

  test("on a runtime no job but a pull request environment's holds the identity that applies", () => {
    for (const shape of Object.keys(SHAPES).filter((s) => s.endsWith("on a runtime"))) {
      const jobs = jobsOf(forge, SHAPES[shape]!(forge));
      expect(jobs.filter(({ job }) => JSON.stringify(job).includes(UP.aws.role)).map((j) => j.name).filter((n) => !n.startsWith("env-")), shape).toEqual([]);
      const starters = jobs.filter(({ job }) => JSON.stringify(job).includes(STARTER.aws.role));
      expect(starters.map((j) => j.name), shape).toEqual([shape.startsWith("waves") ? "wave-1-prod-share-1" : "apply"]);
      // The job that starts the machine hands it no token that writes: GitHub's is held to reading, and the others name their own.
      if (forge === "github") expect(starters[0]!.job.permissions, shape).toEqual({ contents: "read", "id-token": "write" });
      if (forge === "forgejo") expect(starters[0]!.job.steps.filter((s) => /--on fly/.test(s.run ?? "")).flatMap((s) => holds(s.env)), shape).toEqual([]);
    }
  });

  test("the review's model key is in the step that runs the model, in a job with none of the change's code", () => {
    const jobs = jobsOf(forge, SHAPES["a review that names its model's key"]!(forge));
    const named = (name: string): Job => jobs.find((j) => j.name === name)!.job;
    if (forge === "gitlab") {
      const model = named("review-model");
      expect(named("review").script.slice(0, 2)).toEqual([expect.stringContaining("unset CHANT_FORGE_TOKEN"), "unset MODEL_KEY"]);
      expect(model.variables).toEqual({ GIT_STRATEGY: "none" });
      expect(model.script[1]).toBe('chant_model_key="$MODEL_KEY"; unset MODEL_KEY');
      expect(model.script.at(-1)).toBe('MODEL_KEY="$chant_model_key" node --import tsx model.mjs');
      expect(model.script.join("\n")).toContain('command: "review-it", keyEnv: "MODEL_KEY", timeout: 5');
      expect(named("review-note").script.join("\n")).toContain('job: "review-model"');
      return;
    }
    const holders = jobs.flatMap(({ name, job }) => job.steps.filter((s) => JSON.stringify(s.env ?? {}).includes("secrets.MODEL_KEY")).map((s) => `${name}: ${s.name}`));
    expect(holders).toEqual(["review-model: Run the review command on the prompt"]);
    const model = named("review-model");
    expect(model.steps.some((s) => s.uses !== undefined || s.env?.CHANT_CHECKOUT_TOKEN !== undefined)).toBe(false);
    if (forge === "github") expect(model.permissions).toEqual({});
    expect(named("review").steps.at(-1)!.env).toEqual({ CHANT_REVIEW_DIR: ".chant/review", CHANT_REVIEW_PROMPT_ONLY: "1" });
    expect(named("review-note").steps[0]!.run).toContain("needs.review-model.outputs.report_0");
  });

  // GitLab hands a project's variables to every job; the other forges hand a secret to the step that names it.
  test.runIf(forge === "gitlab").each(Object.keys(KEYED_SHAPES))("a GitLab job drops the model keys before the change's code: %s", (shape) => {
    const { files, runs } = KEYED_SHAPES[shape]!;
    const jobs = jobsOf("gitlab", files());
    for (const [name, own] of Object.entries(runs)) {
      const found = jobs.find((j) => j.name === name);
      expect(found, `${name} in ${jobs.map((j) => j.name).join(", ")}`).toBeDefined();
      expect(keyProblems(found!.job, KEYS.filter((k) => k !== own)), name).toEqual([]);
      // The one job that runs a model beside the change's tree keeps the key of that model.
      if (own) expect(found!.job.script.some((l) => dropsKeys(l, [own])), name).toBe(false);
    }
  });

  test.runIf(forge === "gitlab")("a pipeline drops the key its refused-wave summary names, and the jobs that write the summary at the target branch keep it", () => {
    const summary = { respond: { "wave-refused": "summary" as const }, waveSummary: { keyEnv: "SUMMARY_KEY" } };
    const split = jobsOf("gitlab", generateGitlabOpWavesPipeline({ ...waves(), ...summary }, EARLY).files.map((x) => x.yaml));
    const drops = (jobs: Found[], name: string): boolean => jobs.find((j) => j.name === name)!.job.script.some((l) => dropsKeys(l, ["SUMMARY_KEY"]));
    expect(["wave-1-prod-plan", "wave-1-prod", "wave-1-prod-gate", "wave-1-prod-record"].map((n) => drops(split, n))).toEqual([true, true, false, false]);
    const loop = jobsOf("gitlab", [generateGitlabPipeline(ESTATE, { ...PREVIEWED, prLoop: { ...PREVIEWED.prLoop, ...summary } }).yaml]);
    expect(runsChange(forge, "the pull request loop").filter((n) => !drops(loop, n))).toEqual([]);
  });

  // `wave-refused: summary` with a model key, a daily limit and an apply before merge.
  const SUMMARY = { respond: { "wave-refused": "summary" as const }, waveSummary: { keyEnv: "SUMMARY_KEY", command: "sum-it", maxRuns: 2, timeout: 5 } };
  const SUMMARIZED: Record<string, { files: () => string[]; runs: readonly string[]; apply?: string }> = {
    "the pull request loop": { files: () => [G[forge].loop(ESTATE, { ...LOOP, prLoop: { ...LOOP.prLoop, ...SUMMARY } }).yaml], runs: ["plan", "check", "env-plan", "env-up", "apply-plan", "apply"], apply: "apply" },
    "a member's pull request loop": {
      files: () => [G[forge].loop(ESTATE, { ...LOOP, member: { name: "api", dir: "svc/api" }, prLoop: { ...LOOP.prLoop, ...SUMMARY } } as never).yaml],
      runs: ["plan", "apply-plan", "apply"],
      apply: "apply",
    },
    // plywood's pull request file.
    "a product plan with an apply before merge": {
      files: () => [PRODUCT[forge]("prod", { words: PRODUCT_WORDS, ...LINES, productPlan: PLAN_VERB, checkJob: true, prEnvironment: true, applyBeforeMerge: true, ...SUMMARY } as never).yaml],
      runs: ["plan", "check", "env-up", "apply-plan", "apply"],
      apply: "apply",
    },
    // Both products' waves.
    "waves before merge": { files: () => G[forge].waves({ ...waves(), ...SUMMARY }, EARLY).files.map((x) => x.yaml), runs: [forge === "gitlab" ? "wave-1-prod-plan-run" : "wave-1-prod-plan", "wave-1-prod"] },
    "waves that record a head's plans": { files: () => G[forge].waves({ ...waves("pr-review"), ...SUMMARY }, RECORD).files.map((x) => x.yaml), runs: ["record-plans"] },
  };
  test.each(Object.keys(SUMMARIZED))("no job that runs the change's code holds the refused-wave summary's key: %s", (shape) => {
    const { files, runs, apply } = SUMMARIZED[shape]!;
    const found = jobsOf(forge, files());
    const jobs = new Map(found.map((j) => [forge === "gitlab" ? j.name.replace(/^api-/, "") : j.name, j]));
    for (const name of runs) {
      const { job, doc } = jobs.get(name) ?? ({} as Found);
      expect(job, `${name} in ${[...jobs.keys()].join(", ")}`).toBeDefined();
      if (forge === "gitlab") expect(keyProblems(job, ["SUMMARY_KEY"]), name).toEqual([]);
      else expect(JSON.stringify([job, doc.env ?? {}]), name).not.toContain("secrets.SUMMARY_KEY");
    }
    if (!apply) return;
    const model = jobs.get("apply-model")!.job;
    const note = jobs.get("apply-summary")!.job;
    const early = jobs.get("apply")!.job;
    // The two jobs that can refuse a plan, both at the target branch's commit.
    const refusing = ["apply-gate", "apply-record"].map((name) => jobs.get(name)!.job);
    if (forge === "gitlab") {
      const at = shape.startsWith("a member's") ? "svc/api/" : "";
      const holders = found.filter(({ job }) => job.script.some((l) => /SUMMARY_KEY="\$chant_model_key"/.test(l))).map((j) => j.name.replace(/^api-/, ""));
      expect(holders).toEqual(["apply-model"]);
      expect(model.variables).toEqual({ GIT_STRATEGY: "none" });
      expect(model.script[0]).toBe('chant_model_key="$SUMMARY_KEY"; unset SUMMARY_KEY');
      expect(model.script.at(-1)).toBe('SUMMARY_KEY="$chant_model_key" node --import tsx model.mjs');
      expect(model.script.join("\n")).toContain(`$CI_PROJECT_DIR/${at}.chant/refused-wave`);
      for (const job of refusing) {
        expect(JSON.stringify(job)).toContain(`"${at}.chant/refused-wave"`);
        expect(job.script.some((l) => dropsKeys(l, ["SUMMARY_KEY"]))).toBe(true);
      }
      expect(model.rules).toEqual([{ ...early.rules![0], when: "always" }]);
      expect(note.rules).toEqual(model.rules);
      expect(note.script.some((l) => dropsKeys(l, ["SUMMARY_KEY"]))).toBe(true);
      expect(note.script.at(-1)).toMatch(/^(chant|product) components pr-post --refused --pr "\$PR_NUMBER" --env prod --forge gitlab/);
      expect(note.script.join("\n")).not.toMatch(/refs\/merge-requests|checkout/);
      return;
    }
    const holders = found.flatMap(({ name, job }) => job.steps.filter((s) => JSON.stringify(s.env ?? {}).includes("secrets.SUMMARY_KEY")).map((s) => `${name}: ${s.name}`));
    expect(holders).toEqual(["apply-model: Summarize the refused plan"]);
    expect(model.steps.some((s) => s.uses !== undefined || s.env?.CHANT_CHECKOUT_TOKEN !== undefined)).toBe(false);
    if (forge === "github") expect(model.permissions).toEqual({ contents: "read" });
    // The read token and the key are never in one step.
    expect(model.steps.filter((s) => holds(s.env).length > 0).map((s) => s.name)).toEqual(["Read the ledger the summary's limits are counted from"]);
    expect(clears(model.steps.at(-1)!.run!.split("\n")[0])).toBe(true);
    expect(model.steps.slice(0, 2).map((s) => /needs\.([\w-]+)\.outputs\.refused_report_0/.exec(s.run!)![1])).toEqual(["apply-gate", "apply-record"]);
    for (const job of refusing) expect(job.steps.some((s) => s.run?.includes(".chant/refused-wave/refused.json"))).toBe(true);
    // The note is written at the commit an issue_comment run is built from: the target branch's.
    expect(note.steps.find((s) => s.uses)!.with?.ref).toBeUndefined();
    expect(note.steps.at(-1)!.run).toMatch(/^(chant|product) components pr-post --refused --pr "\$PR_NUMBER" --env prod --forge (github|forgejo)/);
    expect(note.steps.at(-1)!.env!.PR_NUMBER).toBe("${{ github.event.issue.number }}");
  });

  test.runIf(forge === "gitlab")("a product's pipeline hands its waves the model keys, and a name that is no variable is refused", () => {
    const jobs = (modelKeys: string[]) => productPipelineJobs("gitlab", "prod", { words: PRODUCT_WORDS, waves: waves(), modelKeys, agent: { keyEnv: "AGENT_KEY" } } as never);
    expect(jobs(["REVIEW_KEY"]).waves!.pipeline.modelKeys).toEqual(["REVIEW_KEY", "AGENT_KEY"]);
    expect(() => jobs(["KEY; curl"])).toThrow(/not a variable name/);
  });

  test("every other job of a pull request's own pipeline checks out the base commit first", () => {
    const strays = Object.keys(SHAPES).flatMap((shape) => {
      const all = jobsOf(forge, SHAPES[shape]!(forge));
      return all
        .filter(({ job, doc }) => (forge === "gitlab" ? (job.rules ?? []).some((r) => r.if?.includes("merge_request_event")) : Object.keys((doc.on ?? {}) as object).some((e) => e.startsWith("pull_request"))))
        .filter(({ name, job }) => !runsChange(forge, shape).includes(name) && !(forge !== "gitlab" && /issue_comment|'push'|'schedule'/.test(startedBy(all, job))))
        .filter(({ job }) => {
          if (forge === "gitlab") {
            if (job.variables?.GIT_STRATEGY === "none") return false;
            const at = job.script.findIndex((l) => l.includes('git checkout --quiet --detach "$BASE_SHA"'));
            return at < 0 || job.script.slice(0, at).some((l) => /^(npm|chant|product)/.test(l));
          }
          const checkout = job.steps.find((s) => /actions\/checkout@/.test(s.uses ?? "") || s.env?.CHANT_CHECKOUT_TOKEN !== undefined);
          // A job that checks nothing out runs no code of the change.
          return checkout !== undefined && !/base/.test(JSON.stringify([checkout.with ?? {}, checkout.env ?? {}]));
        })
        .map(({ name }) => `${shape}: ${name}`);
    });
    expect(strays).toEqual([]);
  });
});

/** The refs a job of the default branch may check out: its own commit, the target branch's, and a pushed commit the waves go on with. */
const TARGET_REFS = ["BASE_SHA", "CHANT_WAVES_BASE", "CHANT_WAVES_COMMIT", "CI_COMMIT_SHA", "CI_MERGE_REQUEST_DIFF_BASE_SHA"];
/** The lines of a job that put another tree than the target branch's in place, or run a command in one. */
const treeLines = (job: Job & { before_script?: string[]; after_script?: string[] }): string[] =>
  [...(job.before_script ?? []), ...job.script, ...(job.after_script ?? [])]
    .flatMap((l) => l.split("\n"))
    .filter((l) => (/\bgit (checkout|switch|worktree add|reset|merge|pull|read-tree|archive)\b/.test(l) && !TARGET_REFS.some((ref) => new RegExp(`"\\$\\{?${ref}\\}?"`).test(l))) || /\b(agent|commit) run\b/.test(l));
const onMergeRequestAlone = (job: Job): boolean => (job.rules ?? []).length > 0 && job.rules!.every((r) => r.when === "never" || r.if?.includes('$CI_PIPELINE_SOURCE == "merge_request_event"') === true);

// An action's process holds the runner's token, which writes on Forgejo, and the variables an OIDC token is requested with.
describe.each(["github", "forgejo"] as const)("%s: what starts beside the processes a pull request's code left running", (forge) => {
  test.each(Object.keys(SHAPES))("no action does, but GitHub's artifact upload: %s", (shape) => {
    const jobs = jobsOf(forge, SHAPES[shape]!(forge));
    for (const name of runsChange(forge, shape)) {
      const { steps } = jobs.find((j) => j.name === name)!.job;
      const after = steps.slice(steps.map((s) => s.run !== undefined).lastIndexOf(true) + 1).map((s) => s.uses ?? "");
      expect(after.filter((u) => !(forge === "github" && /^actions\/upload-artifact@/.test(u))), name).toEqual([]);
    }
  });

  test("the record job saves the apply's attempt for a re-run, from the files the apply handed on", () => {
    const jobs = jobsOf(forge, SHAPES["a product plan with an apply before merge"]!(forge));
    const steps = (name: string) => jobs.find((j) => j.name === name)!.job.steps;
    const saves = (name: string) => steps(name).filter((s) => /cache\/save@/.test(s.uses ?? "")).length;
    expect([saves("apply"), saves("apply-record")]).toEqual([0, 1]);
    expect(steps("apply").at(-1)!.run).toContain("trap 'chant_keep; chant_handover' EXIT");
    expect(steps("apply-record").some((s) => s.run?.includes("cp .chant/pr-apply/apply/pr-apply.json .chant/pr-resume/pr-apply.json"))).toBe(true);
  });
});

/** The jobs of a pipeline that hold the project's protected variables and run a merge request's code, whatever their names. */
const besideProtected = (jobs: Found[]): string[] => jobs.filter(({ job }) => !onMergeRequestAlone(job) && treeLines(job).length > 0).map((j) => j.name);

/** After its gate an apply runs the approved commit in a pipeline of the default branch. */
const GITLAB_AFTER_GATE = ["apply", "wave-1-prod"];
/** The agent's model reads and edits the change's tree there, as files. */
const GITLAB_MODEL = "agent";

/** Runs a GitLab job's script up to and without its first line that fetches or trades, with `env` alone, and answers with its exit code. */
const startsWith = (job: Job, env: Record<string, string>): { status: number | null; stderr: string } => {
  const at = job.script.findIndex((l) => l.startsWith("chant_held="));
  const fetches = job.script.findIndex((l) => /\bgit (fetch|checkout)\b|CHANT_CLOUD_TRADE|\bnpm ci\b/.test(l));
  if (at < 0 || (fetches >= 0 && fetches < at)) return { status: 0, stderr: "nothing is refused before the merge request's code is there" };
  const r = spawnSync("sh", ["-eu", "-c", job.script[at]!], { env: { PATH: process.env.PATH ?? "", ...env }, encoding: "utf8" });
  return { status: r.status, stderr: r.stderr };
};

test.each(Object.keys(SHAPES))("gitlab: a job beside a merge request's code in a default branch pipeline is out of every secret's scope, and ends when one reaches it: %s", (shape) => {
  const jobs = jobsOf("gitlab", SHAPES[shape]!("gitlab"));
  const beside = besideProtected(jobs);
  for (const { name, job } of jobs) {
    const at = job.environment?.name;
    if (!beside.includes(name)) {
      // Each other job of the default branch's pipelines names an environment the secrets it reads can be scoped to.
      if (!onMergeRequestAlone(job)) expect(at, name).toBeDefined();
      continue;
    }
    expect(at ?? "", name).not.toMatch(/-(forge|push)$/);
    expect(startsWith(job, { CI_JOB_TOKEN: "x" }), name).toEqual({ status: 0, stderr: "" });
    for (const v of ["CHANT_FORGE_TOKEN", "GITLAB_TOKEN", "CHANT_GITLAB_TOKEN"]) {
      const r = startsWith(job, { [v]: "s3cret" });
      expect(r.status, `${name} with ${v}`).toBe(9);
      expect(r.stderr).toContain(v);
      expect(r.stderr).not.toContain("s3cret");
    }
    // The model's own job names the environment its key is scoped to; an apply names none a key is in.
    if (name === GITLAB_MODEL) expect(at).toBe("chant-model");
    else expect(at ?? "", name).not.toMatch(/-model$/);
  }
});

test("gitlab: an apply of a merge request's code ends when a model key, the runner key or the merge token reaches it", () => {
  const more = { modelKeys: KEYS, evidence: { runnerKeySecret: "MY_RUNNER_KEY" }, agentFacts: { relayKeyEnv: "MY_RELAY_KEY" } };
  const files = {
    apply: productPlan({ applyBeforeMerge: true, applyMerge: { method: "squash", tokenEnv: "MERGE_TOKEN" }, ...more }),
    "wave-1-prod": generateGitlabOpWavesPipeline(waves(), { ...EARLY, beforeMerge: { merge: "auto", mergeTokenSecret: "MERGE_TOKEN" }, ...more }).files.map((f) => f.yaml),
  };
  for (const [name, yaml] of Object.entries(files)) {
    const { job } = jobsOf("gitlab", yaml).find((j) => j.name === name)!;
    for (const v of [...KEYS, "MY_RUNNER_KEY", "CHANT_RUNNER_KEY", "MERGE_TOKEN", "CHANT_RELAY_KEY", "MY_RELAY_KEY"]) expect(startsWith(job, { [v]: "s3cret" }).status, `${name} with ${v}`).toBe(9);
  }
});

test("gitlab: a wave's environment is its applying job's, and the plan job that starts the merge request's is where the forge token is", () => {
  const spec = waves() as unknown as { waves: Array<Record<string, unknown>> };
  spec.waves[0]!.environment = { name: "prod" };
  const jobs = jobsOf("gitlab", generateGitlabOpWavesPipeline(spec as unknown as OpWavesSpec, EARLY).files.map((f) => f.yaml));
  const at = (name: string) => jobs.find((j) => j.name === name)!.job.environment?.name;
  expect(["wave-1-prod-plan", "wave-1-prod-gate", "wave-1-prod", "wave-1-prod-record"].map(at)).toEqual(["product-forge", "product-forge", "prod", "product-forge"]);
});
test.each(Object.keys(SHAPES))("gitlab: no job of a default branch pipeline checks out or runs a merge request's code before approval: %s", (shape) => {
  const jobs = jobsOf("gitlab", SHAPES[shape]!("gitlab"));
  for (const name of besideProtected(jobs).filter((n) => n !== GITLAB_MODEL)) {
    expect(GITLAB_AFTER_GATE, `${name} runs the merge request's code in a pipeline that holds protected variables`).toContain(name);
    expect(needsOf(jobs.find((j) => j.name === name)!.job), name).toContain(DECIDED_BY[name]!.gate);
  }
  // Each job on the list that is not an apply runs where no protected variable is.
  for (const name of runsChange("gitlab", shape).filter((n) => !GITLAB_AFTER_GATE.includes(n) && n !== GITLAB_MODEL)) expect(onMergeRequestAlone(jobs.find((j) => j.name === name)!.job), name).toBe(true);
  // The job that plays one runs none of its code, and names it.
  for (const { name, job } of jobs.filter((j) => j.job.variables?.CHANT_MERGE_REQUEST_JOB !== undefined)) {
    expect((JSON.parse(String(job.variables!.CHANT_MERGE_REQUEST_JOB)) as { job: string }).job).toBe(`${name}-run`);
    expect(treeLines(job), name).toEqual([]);
    // A wave's plan job plans here on a push alone: with a merge request's head it ends at the job it plays.
    if (job.script.some((l) => /--phase plan/.test(l))) expect(job.script[1], name).toMatch(/^if \[ -n "\$\{CHANT_BEFORE_MERGE_HEAD:-\}" \]; then\n[^]*ci merge-request-job \|\| code=\$\?; exit "\$code"\nfi$/);
    else expect(job.id_tokens, name).toBeUndefined();
  }
});

test("gitlab: a job that checks a merge request out in a default branch pipeline is found whatever its name and way", () => {
  const job = (script: string[], source = "push"): Found => ({ name: "x", doc: {}, job: { steps: [], script, rules: [{ if: `$CI_PIPELINE_SOURCE == "${source}"` }] } });
  for (const line of ['git checkout -q "$OTHER"', "git switch --detach FETCH_HEAD", "git worktree add w refs/chant/head", "git merge FETCH_HEAD", "chant commit run"]) {
    expect(besideProtected([job(["npm ci", line])]), line).toEqual(["x"]);
    expect(besideProtected([job([line], "merge_request_event")]), line).toEqual([]);
  }
  expect(besideProtected([job(['git checkout -q --detach "$BASE_SHA"', "npm ci"])])).toEqual([]);
});

/** The repository the tokens below are of. */
const TOKEN_REPO = { host: "github.com", path: "acme/infra", defaultBranch: "main", ownerId: "7", repoId: "42" };
/** What its subjects start with, with the numeric ids each forge writes in them. */
const SUBJECT_BASE = { github: "repo:acme@7/infra@42", forgejo: "repo:acme-7/infra-42" };
type Claims = { aud: string; sub: string; ref: string };

/** The identity a pull request's environment applies with, a role of its own. */
const REVIEW_UP = { aws: { ...CLOUD.aws, role: "arn:aws:iam::111111111111:role/review-up" } };

/** The trust chant prints for `role`, as a test of a token's claims. */
function trustOf(forge: Forge, role: string): (claims: Claims) => boolean {
  const contract = pipelineContract({ forge, repository: TOKEN_REPO, words: PRODUCT_WORDS, pipelines: [{ name: "prod", identity: { plan: CLOUD, apply: UP }, review: { plan: CLOUD, apply: REVIEW_UP } }] });
  const policy = JSON.parse(contractTrust(contract).aws.find((r) => r.role === role)!.policy) as { Statement: Array<{ Condition: Record<string, Record<string, string>> }> };
  const like = (value: string): RegExp => new RegExp(`^${value.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
  return (claims) =>
    policy.Statement.some(({ Condition }) =>
      Object.entries(Condition).every(([operator, keys]) => {
        expect(["StringEquals", "StringLike"]).toContain(operator);
        return Object.entries(keys).every(([key, value]) => {
          const claim = claims[key.split(":").at(-1) as keyof Claims];
          return operator === "StringLike" ? like(value).test(claim) : claim === value;
        });
      }),
    );
}

/** Every token the code in a job can hold or mint: on GitHub and Forgejo one with any audience, on GitLab those the file declares. */
function tokensOf(forge: Forge, jobs: Found[], { job, doc }: Found): Claims[] {
  if (forge === "gitlab") {
    const auds = Object.values(job.id_tokens ?? {}).flatMap((t) => [t.aud].flat());
    return auds.flatMap((aud) => ["main", "topic"].map((ref) => ({ aud, sub: `project_path:${TOKEN_REPO.path}:ref_type:branch:ref:${ref}`, ref })));
  }
  if (forge === "github" ? job.permissions?.["id-token"] !== "write" : job["enable-openid-connect"] !== true) return [];
  const base = SUBJECT_BASE[forge];
  const named = [...startedBy(jobs, job).matchAll(/github\.event_name == '(\w+)'/g)].map((m) => m[1]!);
  const events = named.length > 0 ? named : Object.keys(doc.on as Record<string, unknown>);
  const subs = events.flatMap((e): Array<Omit<Claims, "aud">> => {
    if (forge === "github" && job.environment?.name) return [{ sub: `${base}:environment:${job.environment.name}`, ref: e === "pull_request" ? "refs/pull/1/merge" : "refs/heads/main" }];
    if (e === "pull_request") return [{ sub: `${base}:pull_request`, ref: "refs/pull/1/merge" }];
    return [{ sub: `${base}:ref:refs/heads/main`, ref: "refs/heads/main" }, ...(e === "pull_request_target" ? [{ sub: `${base}:pull_request`, ref: "refs/heads/main" }] : [])];
  });
  return subs.flatMap((s) => [CLOUD.aws.audience, `${CLOUD.aws.audience}/apply`, `${CLOUD.aws.audience}/review`].map((aud) => ({ ...s, aud })));
}

/** The jobs that hold the identity that applies, after their gate. */
const APPLIES = ["apply", "wave-1-prod"];
/**
 * Forgejo's jobs that run the change's code in a run of the target branch.
 * Their token would have the apply job's subject and an audience of the
 * asker's choice, so none of them may ask for one: `<job>-identity` trades,
 * checks nothing out, and hands the plan identity's credentials on.
 */
const FORGEJO_TRADED_FOR = ["comment-preview", "replan", "apply-plan", "wave-1-prod-plan", "env-plan", "env-up"];
test.each(Object.keys(SHAPES))("forgejo: another job trades for one that runs the change's code in a run of the target branch: %s", (shape) => {
  const jobs = jobsOf("forgejo", SHAPES[shape]!("forgejo"));
  for (const name of runsChange("forgejo", shape).filter((n) => FORGEJO_TRADED_FOR.includes(n))) {
    const { job } = jobs.find((j) => j.name === name)!;
    const trades = jobs.find((j) => j.name === `${name}-identity`)!.job;
    expect(job["enable-openid-connect"], name).toBeUndefined();
    expect(needsOf(job), name).toContain(`${name}-identity`);
    expect(trades["enable-openid-connect"], name).toBe(true);
    expect(trades.steps.some((s) => s.uses !== undefined || s.env?.CHANT_CHECKOUT_TOKEN !== undefined), name).toBe(false);
    // The credentials are read by the job's first step after its guard, and the plan's trust is all they come from.
    expect(job.steps.find((s) => s.env?.CHANT_JOB_GUARD === undefined)!.env, name).toEqual({ CHANT_PLAN_IDENTITY: `\${{ needs.${name}-identity.outputs.identity }}` });
    // A pull request's environment applies with its own identity, once its check says a person approved.
    if (name === "env-up") {
      for (const j of [job, trades]) expect([needsOf(j).includes("env-check"), /needs\.env-check\.outputs\.CHANT_PR_ENV_APPROVED == 'true'/.test(j.if ?? "")], name).toEqual([true, true]);
      continue;
    }
    expect(JSON.stringify(trades), name).toContain(CLOUD.aws.role);
    expect(JSON.stringify([job, trades]), name).not.toContain(UP.aws.role);
  }
});

/**
 * A pull request's environment applies in a run of the target branch's
 * workflow file on GitHub and Forgejo, so neither its code nor its branch's
 * file can present the token its identity trusts. GitLab builds a merge
 * request's pipeline from the source branch's file, so there whoever can push
 * a branch can write a job that takes that identity.
 */
describe.each(["github", "forgejo"] as const)("%s: the trust printed for a pull request environment's identity", (forge) => {
  const admits = trustOf(forge, REVIEW_UP.aws.role);
  test.each(Object.keys(SHAPES))("refuses every token the change's code can mint before approval: %s", (shape) => {
    const jobs = jobsOf(forge, SHAPES[shape]!(forge));
    for (const name of runsChange(forge, shape).filter((n) => n !== "env-up" && !APPLIES.includes(n))) expect(tokensOf(forge, jobs, jobs.find((j) => j.name === name)!).filter(admits), name).toEqual([]);
  });

  test("refuses every token a workflow a branch adds or edits can mint, and admits the environment's own jobs", () => {
    const jobs = jobsOf(forge, SHAPES["the pull request loop"]!(forge));
    const base = SUBJECT_BASE[forge];
    const auds = [CLOUD.aws.audience, `${CLOUD.aws.audience}/apply`, `${CLOUD.aws.audience}/review`];
    const subs = [
      { sub: `${base}:pull_request`, ref: "refs/pull/1/merge" },
      { sub: `${base}:ref:refs/heads/topic`, ref: "refs/heads/topic" },
      // On GitHub any branch's workflow can name the environment, and its token still has the branch's ref.
      ...(forge === "github" ? [{ sub: `${base}:environment:product-review`, ref: "refs/heads/topic" }, { sub: `${base}:environment:product-review`, ref: "refs/pull/1/merge" }] : []),
    ];
    expect(subs.flatMap((s) => auds.map((aud) => ({ ...s, aud }))).filter(admits)).toEqual([]);
    for (const name of [forge === "github" ? "env-up" : "env-up-identity", "env-down", "env-sweep"]) expect(tokensOf(forge, jobs, jobs.find((j) => j.name === name)!).some(admits), name).toBe(true);
  });
});

test("gitlab: the identity of a merge request's environment is open to whoever can push a branch, and the one that applies is not", () => {
  const branch = { aud: `${CLOUD.aws.audience}/review`, sub: `project_path:${TOKEN_REPO.path}:ref_type:branch:ref:topic`, ref: "topic" };
  expect(trustOf("gitlab", REVIEW_UP.aws.role)(branch)).toBe(true);
  for (const aud of [branch.aud, CLOUD.aws.audience, `${CLOUD.aws.audience}/apply`]) expect(trustOf("gitlab", UP.aws.role)({ ...branch, aud }), aud).toBe(false);
});

describe.each(FORGES)("%s: the trust printed for the identity that applies", (forge) => {
  const admits = trustOf(forge, UP.aws.role);

  test.each(Object.keys(SHAPES))("refuses every token a job that runs a pull request's code can mint: %s", (shape) => {
    const jobs = jobsOf(forge, SHAPES[shape]!(forge));
    for (const name of runsChange(forge, shape).filter((n) => !APPLIES.includes(n))) {
      const tokens = tokensOf(forge, jobs, jobs.find((j) => j.name === name)!);
      expect(tokens.filter(admits), name).toEqual([]);
    }
  });

  test.each(Object.keys(SHAPES))("admits the token of each job that applies: %s", (shape) => {
    const jobs = jobsOf(forge, SHAPES[shape]!(forge));
    for (const found of jobs.filter((j) => APPLIES.includes(j.name) && JSON.stringify(j.job).includes(UP.aws.role))) {
      const asked = (JSON.parse(JSON.stringify(found.job).match(/\{\\"aws\\":.*?\}\}/)![0].replaceAll('\\"', '"')) as { aws: { audience: string } }).aws.audience;
      const tokens = tokensOf(forge, jobs, found).filter((t) => t.aud === asked && t.ref !== "topic" && !t.sub.endsWith(":pull_request"));
      expect(tokens.length, found.name).toBeGreaterThan(0);
      expect(tokens.every(admits), found.name).toBe(true);
    }
  });
});
