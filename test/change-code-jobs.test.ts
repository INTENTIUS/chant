/**
 * One rule for every generated job that runs a pull request's code, on
 * GitHub, Forgejo and GitLab: the checkout keeps no token, the job asks for
 * no `contents: write`, and no step after the checkout starts with a forge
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
 * summary's key on any forge, the `apply` before merge included: it hands the
 * refusal to `apply-model`, which checks nothing out.
 *
 * The pull request loop's `apply` before merge is the one job outside the
 * token rule. It starts from the default branch's file on a comment or a target
 * branch's pipeline, checks the approval and the required checks, and then
 * applies the reviewed head in the same process that writes the ledger.
 */

import { describe, expect, test } from "vitest";
import { FORGE_TOKEN_VARS } from "@intentius/chant/ci-handover";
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
interface Job { if?: string; permissions?: Record<string, string>; env?: Record<string, string>; steps: Step[]; script: string[]; rules?: Array<{ if?: string }>; variables?: Record<string, unknown>; environment?: { action?: string } }

const CLOUD = { aws: { role: "arn:aws:iam::111111111111:role/preview", region: "us-east-1", audience: "sts.amazonaws.com" } };
/** The identity that applies, which no job holds beside a pull request's code before that commit and its plan are approved. */
const UP = { aws: { ...CLOUD.aws, role: "arn:aws:iam::111111111111:role/up" } };
const ESTATE: DriverComponent[] = [{ name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "terraform-apply", root: "net" }] }] }];
const LINES = { beforeScript: ["npm ci"] };
const LOOP = { env: "prod", ...LINES, prLoop: { identity: { plan: CLOUD, apply: CLOUD }, prEnvironment: true, prEnvPlanIdentity: CLOUD, prEnvIdentity: CLOUD, applyBeforeMerge: true, checkJob: true } };
const waves = (approval?: "pr-review"): OpWavesSpec => ({ name: "up", op: "up", plan: ["product", "plan", "{target}", "{plan}"], apply: ["product", "apply", "{target}", "{plan}"], waves: [{ name: "prod", runs: [{ target: "prod" }], setup: [{ run: "warm" }], cloud: UP, planCloud: CLOUD, ...(approval ? { approval } : {}) }] }) as unknown as OpWavesSpec;
const RECORD = { specFile: "waves.json", ...LINES, recordPlans: { cloud: CLOUD, before: [{ name: "Probe", run: ["probe"] }] } };
const EARLY = { specFile: "waves.json", ...LINES, beforeMerge: { merge: "manual" as const } };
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

/** Each shape's generated files, by forge. */
const SHAPES: Record<string, (forge: Forge) => string[]> = {
  "the pull request loop": (f) => [G[f].loop(ESTATE, LOOP).yaml],
  "waves that record a head's plans": (f) => G[f].waves(waves("pr-review"), RECORD).files.map((x) => x.yaml),
  "waves before merge": (f) => G[f].waves(waves(), EARLY).files.map((x) => x.yaml),
  "a review": (f) => G[f].op([REVIEW], LINES).files.map((x) => x.yaml),
  "a review that names its model's key": (f) => G[f].op([KEYED], LINES).files.map((x) => x.yaml),
  "an agent": (f) =>G[f].op([AGENT], LINES).files.map((x) => x.yaml),
  "a commit command": (f) => G[f].op([FMT], LINES).files.map((x) => x.yaml),
};

/** The jobs of each shape that run the change's code. */
const RUNS_CHANGE: Record<string, readonly string[]> = {
  "the pull request loop": ["plan", "check", "env-plan", "env-up"],
  "waves that record a head's plans": ["record-plans"],
  "waves before merge": ["wave-1-prod-plan", "wave-1-prod"],
  "a review": ["review"],
  "a review that names its model's key": ["review"],
  "an agent": ["agent"],
  "a commit command": ["fmt"],
};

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
  if (forge === "github") for (const scope of ["contents", "pull-requests", "issues", "actions", "packages"]) if (permissions?.[scope] === "write" || permissions === undefined) out.push(`asks for ${scope}: write`);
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

/** What is wrong with a GitLab job that runs the change's code: it has the project's variables until its script drops them. */
function gitlabProblems({ job }: Found): string[] {
  const out = holds(job.variables).map((v) => `its variables hold ${v}`);
  const cleared = job.script.findIndex(clears);
  if (cleared < 0) return [...out, "never drops the forge tokens"];
  // An agent's and a commit command's job run in a pipeline of the target branch, at its commit: the change's tree is `run`'s alone.
  const atTarget = job.script.some((l) => /^chant (agent|commit) prepare/.test(l));
  const early = job.script.slice(0, cleared).filter((l) => (atTarget ? /^chant (commit|agent) run/ : /^(npm ci|warm|probe|product|chant (run|components|ci))/).test(l));
  return [...out, ...early.map((l) => `runs \`${l}\` with the forge tokens`)];
}

/** The CI/CD variables a product's config names for its models: the review's, the agent's, and the drift agent's. */
const KEYS = ["REVIEW_KEY", "AGENT_KEY", "DRIFT_KEY"];
const PRODUCT_WORDS = { product: "product", bin: "product", commands: { plan: "plan" as const, apply: "apply" as const } };
const PLAN_VERB = { command: "product plan --out {output}", replan: true, recordOnMerge: true };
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
    runs: { plan: undefined, replan: undefined, check: undefined, "env-plan": undefined, "env-up": undefined, apply: undefined },
  },
  // terragucci's plan jobs.
  "a product plan that trades": {
    files: () => productPlan({ words: { ...PRODUCT_WORDS, commands: { plan: "plan" } }, productPlan: { ...PLAN_VERB, trade: CLOUD } }),
    runs: { plan: undefined, replan: undefined },
  },
  "the pull request loop": {
    files: () => [generateGitlabPipeline(ESTATE, { ...LOOP, prLoop: { ...LOOP.prLoop, words: PRODUCT_WORDS, previewComment: true, modelKeys: KEYS } }).yaml],
    runs: { plan: undefined, "comment-preview": undefined, check: undefined, "env-plan": undefined, "env-up": undefined, apply: undefined },
  },
  "waves that record a head's plans": {
    files: () => generateGitlabOpWavesPipeline(waves("pr-review"), { ...RECORD, modelKeys: KEYS }).files.map((x) => x.yaml),
    runs: { "record-plans": undefined },
  },
  "waves before merge": {
    files: () => generateGitlabOpWavesPipeline(waves(), KEYED_WAVES).files.map((x) => x.yaml),
    runs: { "wave-1-prod-plan": undefined, "wave-1-prod": undefined },
  },
  "a review": { files: () => op({ ...REVIEW, reviewAgent: { keyEnv: "REVIEW_KEY" } }), runs: { review: undefined } },
  "an agent": { files: () => op({ ...AGENT, agent: { ...AGENT.agent!, keyEnv: "AGENT_KEY" } }), runs: { agent: "AGENT_KEY" } },
  "a commit command": { files: () => op(FMT), runs: { fmt: undefined } },
  "an Op of a pull request": { files: () => op({ name: "lint", trigger: { kind: "pull_request" } }), runs: { lint: undefined } },
};

const dropsKeys = (line: string, keys: readonly string[]): boolean => keys.every((k) => new RegExp(`(^|; )unset [^;\\n]*\\b${k}\\b`).test(line));

/** What is wrong with a GitLab job that runs the change's code beside the model keys `keys`. */
function keyProblems(job: Job & { after_script?: string[] }, keys: readonly string[]): string[] {
  const atTarget = job.script.some((l) => /^chant (agent|commit) prepare/.test(l));
  const runs = atTarget ? /^chant (commit|agent) run/ : /(^|\s)(npm ci|warm|probe|product|chant (run|components|ci))\b/;
  const out: string[] = [];
  for (const [at, lines] of [["script", job.script], ["after_script", job.after_script ?? []]] as const) {
    const code = lines.findIndex((l) => runs.test(l));
    if (at === "script" && code < 0) out.push("runs none of the change's code");
    if (code >= 0) for (const k of keys) if (!lines.slice(0, code).some((l) => dropsKeys(l, [k]))) out.push(`${at}: runs \`${lines[code]!.split("\n")[0]}\` with ${k}`);
  }
  return out;
}

const problems = (forge: Forge, found: Found): string[] => (forge === "gitlab" ? gitlabProblems(found) : actionsProblems(forge, found));

describe.each(FORGES)("%s: a job that runs a pull request's code holds no token that writes", (forge) => {
  test.each(Object.keys(SHAPES))("%s", (shape) => {
    const jobs = jobsOf(forge, SHAPES[shape]!(forge));
    for (const name of RUNS_CHANGE[shape]!) {
      const found = jobs.find((j) => j.name === name);
      expect(found, `${name} in ${jobs.map((j) => j.name).join(", ")}`).toBeDefined();
      expect(problems(forge, found!), name).toEqual([]);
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
    const loop = jobsOf("gitlab", [generateGitlabPipeline(ESTATE, { ...LOOP, prLoop: { ...LOOP.prLoop, ...summary } }).yaml]);
    expect(RUNS_CHANGE["the pull request loop"]!.concat("apply").map((n) => drops(loop, n))).toEqual([true, true, true, true, true]);
  });

  // `wave-refused: summary` with a model key, a daily limit and an apply before merge.
  const SUMMARY = { respond: { "wave-refused": "summary" as const }, waveSummary: { keyEnv: "SUMMARY_KEY", command: "sum-it", maxRuns: 2, timeout: 5 } };
  const SUMMARIZED: Record<string, { files: () => string[]; runs: readonly string[]; apply?: string }> = {
    "the pull request loop": { files: () => [G[forge].loop(ESTATE, { ...LOOP, prLoop: { ...LOOP.prLoop, ...SUMMARY } }).yaml], runs: ["plan", "check", "env-plan", "env-up", "apply"], apply: "apply" },
    "a member's pull request loop": {
      files: () => [G[forge].loop(ESTATE, { ...LOOP, member: { name: "api", dir: "svc/api" }, prLoop: { ...LOOP.prLoop, ...SUMMARY } } as never).yaml],
      runs: ["plan", "apply"],
      apply: "apply",
    },
    // plywood's pull request file.
    "a product plan with an apply before merge": {
      files: () => [PRODUCT[forge]("prod", { words: PRODUCT_WORDS, ...LINES, productPlan: PLAN_VERB, checkJob: true, prEnvironment: true, applyBeforeMerge: true, ...SUMMARY } as never).yaml],
      runs: ["plan", "check", "env-up", "apply"],
      apply: "apply",
    },
    // Both products' waves.
    "waves before merge": { files: () => G[forge].waves({ ...waves(), ...SUMMARY }, EARLY).files.map((x) => x.yaml), runs: ["wave-1-prod-plan", "wave-1-prod"] },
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
    if (forge === "gitlab") {
      const at = shape.startsWith("a member's") ? "svc/api/" : "";
      const holders = found.filter(({ job }) => job.script.some((l) => /SUMMARY_KEY="\$chant_model_key"/.test(l))).map((j) => j.name.replace(/^api-/, ""));
      expect(holders).toEqual(["apply-model"]);
      expect(model.variables).toEqual({ GIT_STRATEGY: "none" });
      expect(model.script[0]).toBe('chant_model_key="$SUMMARY_KEY"; unset SUMMARY_KEY');
      expect(model.script.at(-1)).toBe('SUMMARY_KEY="$chant_model_key" node --import tsx model.mjs');
      expect(model.script.join("\n")).toContain(`$CI_PROJECT_DIR/${at}.chant/refused-wave`);
      expect(JSON.stringify(early)).toContain(`"${at}.chant/refused-wave"`);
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
    expect(model.steps[0]!.run).toContain("needs.apply.outputs.report_0");
    expect(early.steps.at(-1)!.run).toContain(".chant/refused-wave/refused.json");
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
    const strays = Object.keys(SHAPES).flatMap((shape) =>
      jobsOf(forge, SHAPES[shape]!(forge))
        .filter(({ job, doc }) => (forge === "gitlab" ? (job.rules ?? []).some((r) => r.if?.includes("merge_request_event")) : Object.keys((doc.on ?? {}) as object).some((e) => e.startsWith("pull_request"))))
        .filter(({ name, job }) => !RUNS_CHANGE[shape]!.includes(name) && !(forge !== "gitlab" && /issue_comment|'push'|'schedule'/.test(job.if ?? "")))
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
        .map(({ name }) => `${shape}: ${name}`),
    );
    expect(strays).toEqual([]);
  });
});
