/**
 * The pull request loop's other jobs on the product plan (#5709): the apply
 * before merge with its record, the record alone, the stale notes, the
 * action job and the pull request environment, on each forge.
 */
import { describe, expect, test } from "vitest";
import type { CiProductCommand } from "@intentius/chant/ci-product-words";
import { productPipelineJobs } from "@intentius/chant/components/product-pipeline";
import { generateGithubPipeline } from "./generate-pipeline";
import { generateProductPlanPipeline } from "./product-plan-pipeline";
import { generateForgejoProductPlanPipeline } from "../../../forgejo/src/components/product-plan-pipeline";
import { generateGitlabProductPlanPipeline } from "../../../gitlab/src/components/product-plan-pipeline";
import { generateGitlabPipeline } from "../../../gitlab/src/components/generate-pipeline";
import { parseYAML } from "@intentius/chant/yaml";

const words = { product: "plywood", noun: ["stack", "stacks"] as [string, string], commands: { preview: "plan", up: "apply", action: "action" } as Record<string, CiProductCommand>, bin: "npx --no-install plywood" };
const only = (...names: string[]) => ({ ...words, commands: Object.fromEntries(names.map((n) => [n, words.commands[n]!])) });
const productPlan = { command: "plywood preview --output {output} {flags}", replan: true };
type Job = { if: string; permissions: Record<string, string>; steps: Array<{ name?: string; run?: string; env?: Record<string, string> }>; script: string[]; rules: Array<{ if: string }>; "runs-on": unknown; tags?: string[]; stage: string };
const github = (o: object) => {
  const { doc } = generateProductPlanPipeline("default", { words, productPlan, ...o } as never);
  return { on: doc.on as Record<string, unknown>, jobs: doc.jobsDoc as Record<string, Job>, concurrency: doc.concurrency as { group: string } | undefined };
};
const loopGithub = (o: object) => (parseYAML(generateGithubPipeline([], { env: "default", prLoop: { ...o } } as never).yaml) as { jobs: Record<string, Job> }).jobs;
const gitlab = (o: object) => {
  const { entries } = generateGitlabProductPlanPipeline("default", { words, productPlan, noteCommands: true, ...o } as never);
  return Object.fromEntries(entries) as Record<string, Job> & { workflow: { rules: Array<{ if: string }> }; stages: string[] };
};

describe("the apply before merge (#5709)", () => {
  const early = { words: only("preview", "up"), applyBeforeMerge: true, applyRequires: ["approved", "checks"] };

  test("is the pull request loop's jobs, with the record on a push", () => {
    const { on, jobs } = github(early);
    const loop = loopGithub({ ...early, branch: undefined });
    for (const name of ["apply-check", "apply-plan", "apply-gate", "apply", "apply-record"]) {
      expect(jobs[name], name).toBeDefined();
      expect(jobs[name], name).toEqual(loop[name]);
    }
    expect(jobs.record).toEqual(loop.record);
    expect(on.push).toEqual({ branches: ["main"] });
    expect(on.issue_comment).toBeDefined();
    expect(jobs["apply-check"]!.if).toContain("startsWith(github.event.comment.body, '/plywood up')");
  });

  test("on GitLab it runs in a pipeline the note poll starts", () => {
    const jobs = gitlab(early);
    expect(jobs.apply!.rules[0]!.if).toContain("$CHANT_APPLY_PR");
    expect(jobs.workflow.rules.map((r) => r.if)).toEqual(expect.arrayContaining([jobs.apply!.rules[0]!.if, jobs.record!.rules[0]!.if]));
    expect(jobs.stages).toEqual(expect.arrayContaining(["record", "apply"]));
    expect(jobs["note-commands"]!.script.at(-1)).toContain("--apply-before-merge");
  });

  test("a plan split into targets has no one plan to apply", () => {
    expect(() => github({ ...early, productPlan: { ...productPlan, targets: [{ name: "a" }] } })).toThrow("takes no applyBeforeMerge with targets");
  });
});

describe("a merge that applies nothing (#5709)", () => {
  test("records when asked, and by default writes no such job", () => {
    expect(github({ words: only("preview") }).jobs.record).toBeUndefined();
    const { jobs, on } = github({ words: only("preview"), productPlan: { ...productPlan, recordOnMerge: true } });
    expect(jobs.record!.if).toBe("github.event_name == 'push'");
    expect(jobs.apply).toBeUndefined();
    expect(on.push).toEqual({ branches: ["main"] });
    expect(gitlab({ words: only("preview"), productPlan: { ...productPlan, recordOnMerge: true } }).record).toBeDefined();
  });

  test("marks the open notes stale from the plan's own workflow", () => {
    const o = { words: only("preview"), staleNotes: true };
    const { jobs, on } = github(o);
    expect(jobs["stale-notes"]!.steps.at(-1)!.run).toContain("--stale");
    expect(on.push).toEqual({ branches: ["main"] });
    expect(gitlab(o)["stale-notes"]!.script.at(-1)).toContain("--stale");
  });
});

describe("the action job (#5709)", () => {
  test("answers a comment and a dispatch beside the re-plan's own dispatch", () => {
    const { on, jobs } = github({ words: only("preview", "action"), actionJob: true, productPlan: { ...productPlan, replan: { dispatch: true } } });
    expect(Object.keys((on.workflow_dispatch as { inputs: object }).inputs)).toEqual(["stack", "action", "pr", "argument"]);
    expect(jobs.action).toEqual(loopGithub({ words: only("preview", "action"), actionJob: true }).action);
  });

  test("on GitLab a pipeline of the target branch starts it with a member and an action", () => {
    const jobs = gitlab({ words: only("preview", "action"), actionJob: true, runners: { apply: ["deploy"] } });
    expect(jobs.action!.rules).toEqual([{ if: "$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $CHANT_ACTION_MEMBER && $CHANT_ACTION && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH" }]);
    expect(jobs.action!.script.at(-1)).toContain("npx --no-install plywood action --from-event");
    expect(jobs.action!.tags).toEqual(["deploy"]);
    expect(jobs["note-commands"]!.script.at(-1)).toContain("--action-job");
    // The merge request loop writes the same job.
    const loop = parseYAML(generateGitlabPipeline([], { env: "default", prLoop: { words: only("preview", "action"), actionJob: true } } as never).yaml) as Record<string, Job>;
    expect(loop.action!.rules).toEqual(jobs.action!.rules);
    expect(loop.action!.script).toEqual(jobs.action!.script);
  });
});

describe("the pull request environment (#5709)", () => {
  const base = { words: only("preview"), prEnvironment: true };

  test("has the loop's jobs, on an event of their own that fires on close too", () => {
    const { on, jobs } = github(base);
    const loop = loopGithub(base);
    for (const name of ["env-plan", "env-check", "env-up", "env-post", "env-down", "env-sweep"]) expect(jobs[name], name).toEqual(loop[name]);
    expect(on.schedule).toBeDefined();
    expect((on.pull_request_target as { types: string[] }).types).toContain("closed");
    expect(on.pull_request).toEqual({ branches: ["main"] });
    // env-up runs the change's code, so its permissions write nothing.
    expect(jobs["env-up"]!.permissions).toEqual({ contents: "read" });
    const gl = gitlab(base);
    expect(gl["env-sweep"]!.rules[0]!.if).toContain('$CI_PIPELINE_SOURCE == "schedule"');
    expect(gl.stages).toEqual(expect.arrayContaining(["env", "env-post"]));
  });

  test("a product's own verbs take the jobs' lines", () => {
    const own = { up: "plywood env up --output {output}", down: "plywood env down" };
    // The split needs the product's plan too, and the one job takes its up alone.
    expect(() => github({ ...base, prEnvironmentCommands: own })).toThrow("prEnvironmentCommands gives up and no plan");
    expect(github({ ...base, prEnvironmentCommands: own, prEnvironmentIdentity: "apply" }).jobs["env-plan"]).toBeUndefined();
    const o = { ...base, prEnvironmentCommands: { ...own, plan: "plywood env up --plan-only --output {output}", check: "plywood env check" } };
    expect(github(o).jobs["env-plan"]!.steps.at(-1)!.run).toMatch(/plywood env up --plan-only --output \.chant\/pr-env$/);
    expect(github(o).jobs["env-check"]!.steps.at(-1)!.run).toMatch(/^plywood env check\n/);
    const { jobs } = github(o);
    expect(jobs["env-up"]!.steps.at(-1)!.run).toMatch(/plywood env up --output \.chant\/pr-env$/);
    expect(JSON.stringify(jobs["env-down"])).toContain("plywood env down");
    expect(JSON.stringify(jobs["env-post"])).toContain("chant components pr-env post");
    expect(gitlab(o)["env-up"]!.script).toContain("plywood env up --output .chant/pr-env");
    expect(() => github({ ...base, prEnvironmentCommands: { up: "a\nb" } })).toThrow("prEnvironmentCommands.up is one shell line");
  });

  test("forks: skip holds env-up too, and a cancelled run cannot stop its apply", () => {
    const forks = github({ ...base, productPlan: { ...productPlan, forks: "skip" } }).jobs;
    for (const name of ["env-plan", "env-check", "env-up", "env-post"]) expect(forks[name]!.if, name).toContain("github.event.pull_request.head.repo.full_name == github.repository");
    expect(() => github({ ...base, productPlan: { ...productPlan, concurrency: { cancelInProgress: true } } })).toThrow("half way");
  });
});

test("every run that is no pull request's is in a concurrency group of its own", () => {
  const o = { words: only("preview"), staleNotes: true, productPlan: { ...productPlan, concurrency: {} } };
  expect(github(o).concurrency!.group).toBe("chant-pr-default-${{ github.event.pull_request.number || github.event.comment.id && format('comment-{0}', github.event.comment.id) || format('run-{0}', github.run_id) }}");
});

test("on Forgejo the same jobs come through its dialect", () => {
  const { doc } = generateForgejoProductPlanPipeline("default", { words, productPlan, applyBeforeMerge: true, actionJob: true, prEnvironment: true } as never);
  expect(Object.keys(doc.jobsDoc)).toEqual(expect.arrayContaining(["apply", "record", "action", "env-up", "env-post", "env-down", "env-sweep"]));
  expect(JSON.stringify(doc.jobsDoc["apply-check"])).toContain("github.event.is_pull");
});

test("recordOnMerge beside waves on merge is refused", () => {
  const waves = { name: "pulumi-up", op: "pulumi-up", planWave: ["a"], applyWave: ["b"], waves: [{ name: "w", runs: [{ target: "shop/dev" }] }] };
  expect(() => productPipelineJobs("github", "default", { words: only("preview", "up"), waves, productPlan: { ...productPlan, recordOnMerge: true } })).toThrow("recordOnMerge records a merge that applies nothing");
});

describe("a member at the repository's root (#5709)", () => {
  const member = "shop";
  const all = { words: only("preview", "up", "action"), applyBeforeMerge: true, actionJob: true, staleNotes: true, prEnvironment: true, evidence: { runnerKeySecret: "KEY" }, checkJob: true, refGateStatus: true, runners: { apply: ["deploy"] } };
  const rooted = { env: "default", member: { name: member, dir: "." } };
  const lines = (job: Job): string => (job.script ?? job.steps.map((s) => s.run ?? "")).join("\n");
  const SIDE = ["record", "apply", "stale-notes", "env-up", "env-post", "env-down", "env-sweep"];

  test("the note, the re-plan's note and the signed checks are the member's", () => {
    for (const [forge, jobs, prefix] of [["github", github({ ...all, member }).jobs, ""], ["gitlab", gitlab({ ...all, member }), "shop-"]] as const) {
      expect(lines(jobs[`${prefix}plan-note`]!), forge).toMatch(/pr-post .*--member shop/);
      if (forge === "github") expect(lines(jobs["replan-note"]!), forge).toMatch(/pr-post .*--member shop/);
      expect(lines(jobs[forge === "github" ? "plan-note" : "shop-plan-evidence"]!), forge).toMatch(/ci evidence sign .*--member shop/);
    }
    const pending = github({ ...all, member, productPlan: { ...productPlan, pending: true } }).jobs["plan-start"]!;
    expect(pending.steps.find((s) => s.env?.CHANT_PENDING_CONTEXT)!.env!.CHANT_PENDING_CONTEXT).toBe("plywood/plan/shop");
  });

  test("the jobs beside the plan are the pull request loop's for that member, groups included", () => {
    const { jobs } = github({ ...all, member });
    const loop = (parseYAML(generateGithubPipeline([], { ...rooted, prLoop: all } as never).yaml) as { jobs: Record<string, Job> }).jobs;
    for (const name of [...SIDE, "action"]) {
      const { "runs-on": _a, ...mine } = jobs[name]!;
      const { "runs-on": _b, ...theirs } = loop[name]!;
      // The stale line names each pipeline's own re-plan comment, and a release's loop has no re-plan here.
      if (name !== "stale-notes") expect(mine, name).toEqual(theirs);
    }
    expect(lines(jobs["stale-notes"]!)).toContain("--member shop");
    expect(JSON.stringify(jobs.apply)).toContain("chant-apply.shop.default");
  });

  test("on GitLab the jobs take the member's name first, and the note poll and the action job stay the project's", () => {
    const jobs = gitlab({ ...all, member });
    const loop = parseYAML(generateGitlabPipeline([], { ...rooted, prLoop: { ...all, noteCommands: true } } as never).yaml) as Record<string, Job & { resource_group?: string }>;
    for (const name of SIDE.map((n) => `shop-${n}`).concat("action")) {
      expect(Object.keys(jobs), name).toContain(name);
      expect((jobs[name] as Job & { resource_group?: string }).resource_group, name).toBe(loop[name]!.resource_group);
      expect(jobs[name]!.tags, name).toEqual(loop[name]!.tags);
    }
    expect(Object.keys(jobs)).toEqual(expect.arrayContaining(["shop-plan", "shop-plan-note", "shop-plan-evidence", "shop-check", "shop-check-evidence", "shop-ref-gate", "note-commands"]));
    // pr-post finds the plan job by the member's name, so the line names no job.
    expect(lines(jobs["shop-plan-note"]!)).not.toContain("--plan-job");
  });

  test("names the workflow and its file after the member, and a product's own names stand", () => {
    const made = generateProductPlanPipeline("default", { words: only("preview"), productPlan, member } as never);
    expect([made.doc.name, made.path]).toEqual(["chant-pr.shop.default", ".github/workflows/chant-pr.shop.default.yml"]);
    const jobs = gitlab({ words: only("preview"), member, productPlan: { ...productPlan, jobNames: { plan: "preview" } } });
    expect(lines(jobs["shop-plan-note"]!)).toContain("--member shop --plan-job preview");
  });

  test("a target keeps its own name", () => {
    const targets = [{ name: "dev" }];
    const { jobs } = github({ words: only("preview"), member, productPlan: { ...productPlan, targets } });
    expect(lines(jobs["plan-note-dev"]!)).toContain("--member dev");
    expect(lines(jobs["plan-note-dev"]!)).not.toContain("shop");
  });
});

