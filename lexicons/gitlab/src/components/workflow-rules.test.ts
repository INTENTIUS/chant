/**
 * The root file's `workflow: rules` over the files it includes. Each test
 * reads the merged pipeline as GitLab does: a pipeline is created when a
 * workflow rule matches, and a job runs when its first matching rule is not
 * `when: never`. A pipeline must hold its own jobs and no others.
 */
import { describe, expect, test } from "vitest";
import { parseYAML } from "@intentius/chant/yaml";
import { generateGitlabOpPipeline } from "./generate-op-pipeline";
import { generateGitlabOpWavesPipeline } from "./generate-op-waves-pipeline";
import { generateGitlabPipelinePromote } from "./generate-pipeline-promote";
import { generateGitlabProductPlanPipeline } from "./product-plan-pipeline";
import { gitlabNotNotePoll, gitlabPipelineRules, gitlabPlainScheduleRule } from "./workflow-rules";

type Rule = { if?: string; when?: string };
type Vars = Record<string, string>;

/** Whether a rule's condition holds: the operators the generators write. */
function holds(condition: string, vars: Vars): boolean {
  const js = condition
    .split(/("[^"]*"|\/\^(?:[^/\\]|\\.)*\/)/)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/=~/g, "~").replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_m, name: string) => `v(${JSON.stringify(name)})`)))
    .join("")
    .replace(/(v\("[^"]+"\))\s*~\s*(\/\^(?:[^/\\]|\\.)*\/)/g, "$2.test($1 ?? '')");
  return Boolean(new Function("v", `return ${js};`)((name: string) => vars[name] ?? null));
}

const runs = (rules: Rule[] | undefined, vars: Vars): boolean => {
  if (!rules) return true;
  const hit = rules.find((r) => r.if === undefined || holds(r.if, vars));
  return hit !== undefined && hit.when !== "never";
};

/** The jobs of the pipeline GitLab creates, or undefined when it creates none. */
function pipeline(files: string[], vars: Vars): string[] | undefined {
  const docs = files.map((f) => parseYAML(f) as Record<string, { rules?: Rule[] }>);
  const root = docs[0]!.workflow!.rules!;
  const all = { CI_DEFAULT_BRANCH: "main", CI_COMMIT_BRANCH: "main", ...vars };
  if (!runs(root, all)) return undefined;
  const jobs = Object.entries(Object.assign({}, ...docs) as Record<string, { rules?: Rule[]; script?: unknown }>).filter(([, j]) => j !== null && typeof j === "object" && "script" in j);
  return jobs.filter(([, j]) => runs(j.rules, all)).map(([name]) => name);
}

const words = {
  product: "plywood",
  noun: ["stack", "stacks"] as [string, string],
  commands: { preview: "plan" as const, up: "apply" as const, agent: "agent" as const, fmt: "commit" as const, refresh: "commit" as const },
  bin: "npx --no-install plywood",
  // The jobs that carry one approval over every wave, which `per-wave` has none of.
  approval: "pull-request" as const,
};
const HEAD = "a".repeat(40);

function files(over: object = {}, included?: string[]): { root: string; waves: string; agent: string; commits: string[]; promote: string; drift: string; all: string[] } {
  const promote = generateGitlabPipelinePromote({
    pipeline: "shop",
    stages: [{ name: "staging" }, { name: "prod" }],
    recheck: { schedule: "0 * * * *" },
    ...((over as { noteCommandsJob?: { schedule?: { variable: string; value: string } } }).noteCommandsJob?.schedule ? { noteSchedule: (over as { noteCommandsJob: { schedule: { variable: string; value: string } } }).noteCommandsJob.schedule } : {}),
  })[0]!.yaml;
  const drift = generateGitlabOpPipeline([{ name: "drift", schedule: "0 6 * * *" }]).files[0]!.yaml;
  const made = generateGitlabProductPlanPipeline("default", {
    words,
    noteCommands: true,
    agent: true,
    commits: [
      { word: "fmt", command: ["plywood", "fmt"], allowed: ["infra/"], tokenEnv: "PUSH_TOKEN" },
      { word: "refresh", command: ["plywood", "refresh"], allowed: ["infra/"], tokenEnv: "PUSH_TOKEN" },
    ],
    productPlan: { command: "plywood preview --output {output} {flags}", replan: true },
    waves: { name: "pulumi-up", op: "pulumi-up", planWave: ["a", "{runs}", "{plans}"], applyWave: ["b", "{runs}", "{plans}"], defaultBranch: true, resume: { schedule: "*/30 * * * *" }, waves: [{ name: "w", runs: [{ target: "shop/dev" }] }] },
    wavesBeforeMerge: { merge: "manual" },
    includedFiles: included ?? [promote, drift],
    ...over,
  } as never);
  const op = (spec: unknown) => generateGitlabOpPipeline([spec as never]).files.map((f) => f.yaml);
  const waves = generateGitlabOpWavesPipeline(made.jobs.waves!.spec, { specFile: made.jobs.waves!.specFile, ...made.jobs.waves!.pipeline }).files[0]!.yaml;
  const agent = op(made.jobs.agent!.spec)[0]!;
  const commits = made.jobs.commits!.map((c) => op(c.spec)[0]!);
  return { root: made.yaml, waves, agent, commits, promote, drift, all: [made.yaml, waves, agent, ...commits, promote, drift] };
}

describe("the root's workflow rules admit each included file's pipeline, with its own jobs alone", () => {
  const { all } = files();
  const api = (vars: Vars) => pipeline(all, { CI_PIPELINE_SOURCE: "api", ...vars });
  const schedule = (vars: Vars = {}) => pipeline(all, { CI_PIPELINE_SOURCE: "schedule", ...vars });

  test("the agent, started by the note poll with the merge request and the ask", () => {
    expect(api({ CHANT_AGENT_PR: "7", CHANT_AGENT_ASK: "plan it again" })).toEqual(["plywood-agent", "plywood-agent-prepare", "plywood-agent-push"]);
    // A value that is no merge request, or another branch, starts nothing.
    expect(api({ CHANT_AGENT_PR: "x", CHANT_AGENT_ASK: "hi" })).toBeUndefined();
    expect(api({ CHANT_AGENT_PR: "7", CHANT_AGENT_ASK: "hi", CI_COMMIT_BRANCH: "feature" })).toBeUndefined();
  });

  test("a commit command, each word its own job", () => {
    expect(api({ CHANT_COMMIT_PR: "7", CHANT_COMMIT: "fmt" })).toEqual(["plywood-fmt", "plywood-fmt-push"]);
    expect(api({ CHANT_COMMIT_PR: "7", CHANT_COMMIT: "refresh" })).toEqual(["plywood-refresh", "plywood-refresh-push"]);
    expect(api({ CHANT_COMMIT_PR: "7", CHANT_COMMIT: "other" })).toBeUndefined();
  });

  test("a promotion a person starts, one stage at a time", () => {
    const web = (stage: string) => pipeline(all, { CI_PIPELINE_SOURCE: "web", CHANT_PROMOTE_STAGE: stage, CHANT_PROMOTE_RELEASE: "r1" });
    expect(web("prod")).toEqual(["promote-prod"]);
    expect(web("nowhere")).toBeUndefined();
  });

  test("the waves before merge, on the decided head", () => {
    const jobs = api({ CHANT_BEFORE_MERGE_HEAD: HEAD, CHANT_BEFORE_MERGE_PR: "7" })!;
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.every((j) => j.startsWith("wave-1") || j.startsWith("pulumi-up") || j.includes("before-merge"))).toBe(true);
  });

  test("a plain schedule runs the resume and the recheck, and a schedule that names a job runs that job alone", () => {
    expect(schedule()).toEqual(["pulumi-up-resume", "recheck-staging", "recheck-prod"]);
    expect(schedule({ CHANT_SCHEDULED_OP: "drift" })).toEqual(["drift"]);
    expect(schedule({ CHANT_NOTE_COMMANDS: "1" })).toEqual(["note-commands"]);
    expect(schedule({ CHANT_PLAN_NOTES: "1" })).toEqual(["plan-note"]);
    expect(schedule({ CHANT_APPROVAL_STATUS: "1" })).toEqual(["pulumi-up-approval-status"]);
  });

  test("a pipeline no job is for is not created: a bare api, web or trigger start, a push to a branch, a tag", () => {
    for (const source of ["api", "web", "trigger", "chat", "pipeline"]) expect(pipeline(all, { CI_PIPELINE_SOURCE: source })).toBeUndefined();
    expect(pipeline(all, { CI_PIPELINE_SOURCE: "push", CI_COMMIT_BRANCH: "feature" })).toBeUndefined();
    expect(pipeline(all, { CI_PIPELINE_SOURCE: "push", CI_COMMIT_BRANCH: "", CI_COMMIT_TAG: "v1" })).toBeUndefined();
  });

  test("a merge request's own pipeline runs the plan and the waves' recorded plans, and has the manual jobs a wave's plan and the comment commands play", () => {
    expect(pipeline(all, { CI_PIPELINE_SOURCE: "merge_request_event", CI_COMMIT_BRANCH: "", CHANT_AGENT_PR: "7", CHANT_AGENT_ASK: "x" })).toEqual(["plan", "pulumi-up-record-plans", "pulumi-up-record-plans-write", "wave-1-w-plan-run", "plywood-fmt-run", "plywood-refresh-run"]);
  });

  test("the root's stages, which replace every included file's, name the stage of each job", () => {
    const { root } = files();
    const listed = (parseYAML(root) as { stages: string[] }).stages;
    for (const text of all) for (const [name, job] of Object.entries(parseYAML(text) as Record<string, { stage?: string; script?: unknown }>)) {
      if (job !== null && typeof job === "object" && "script" in job) expect(listed, name).toContain(job.stage ?? "test");
    }
    expect(listed.slice(0, 2)).toEqual(["plan", "plan-note"]);
    expect(new Set(listed).size).toBe(listed.length);
  });

  test("includedFiles is what admits a file rendered elsewhere", () => {
    const { all: without } = files({}, []);
    expect(pipeline(without, { CI_PIPELINE_SOURCE: "web", CHANT_PROMOTE_STAGE: "prod" })).toBeUndefined();
    expect(pipeline(without, { CI_PIPELINE_SOURCE: "schedule", CHANT_SCHEDULED_OP: "drift" })).toBeUndefined();
  });

  test("a product's own note poll schedule runs the poll alone", () => {
    const own = files({ noteCommandsJob: { jobName: "comments", stage: "comments", schedule: { variable: "PLYWOOD_SCHEDULE", value: "comments" } } });
    expect(pipeline(own.all, { CI_PIPELINE_SOURCE: "schedule", PLYWOOD_SCHEDULE: "comments" })).toEqual(["comments"]);
    expect(pipeline(own.all, { CI_PIPELINE_SOURCE: "schedule" })).toEqual(["pulumi-up-resume", "recheck-staging", "recheck-prod"]);
  });
});

describe("the rules", () => {
  test("gitlabPipelineRules reads each job's conditions once, without the ones that leave a job out", () => {
    const text = ["workflow:", "  rules:", "    - if: $A", "one:", "  script: [x]", "  rules:", "    - if: $SKIP", "      when: never", "    - if: $B", "two:", "  script: [x]", "  rules:", "    - if: $B", "    - when: manual", "three:", "  script: [x]", ""].join("\n");
    expect(gitlabPipelineRules(text)).toEqual(["$B"]);
    expect(() => gitlabPipelineRules("- a\n")).toThrow(/map of jobs/);
  });

  test("the plain schedule's rule names every schedule that has a job of its own", () => {
    expect(gitlabPlainScheduleRule()).toBe('$CI_PIPELINE_SOURCE == "schedule" && $CHANT_NOTE_COMMANDS != "1" && $CHANT_PLAN_NOTES != "1" && $CHANT_APPROVAL_STATUS != "1" && $CHANT_REVIEW_NOTES != "1" && $CHANT_SCHEDULED_OP == null');
    expect(() => gitlabNotNotePoll({ variable: "A B", value: "1" })).toThrow(/note poll's schedule/);
  });
});
