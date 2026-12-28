/**
 * GitLab's root file and the push that starts the waves (#5709). GitLab
 * reads one root file, whose `workflow: rules` decide for the files it
 * includes too, so an included waves file runs on a merge only when the
 * root's rules admit the push.
 */
import { describe, expect, test } from "vitest";
import { generateGitlabProductPlanPipeline } from "./product-plan-pipeline";

const words = { product: "plywood", noun: ["stack", "stacks"] as [string, string], commands: { preview: "plan", up: "apply" }, bin: "npx --no-install plywood" };
const waves = { name: "pulumi-up", op: "pulumi-up", planWave: ["a", "{runs}", "{plans}"], applyWave: ["b", "{runs}", "{plans}"], waves: [{ name: "w", runs: [{ target: "shop/dev" }] }] };
const productPlan = { command: "plywood preview --output {output} {flags}" };
const push = (branch: string) => `$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == ${branch}`;

const made = (o: object) => {
  const { entries } = generateGitlabProductPlanPipeline("default", { words, productPlan, staleNotes: true, ...o } as never);
  const found = Object.fromEntries(entries) as Record<string, unknown> & { workflow: { rules: Array<{ if: string }> } };
  return { jobs: Object.keys(found), pushes: found.workflow.rules.map((r) => r.if).filter((r) => r.includes('== "push"')) };
};

describe("the push rule in GitLab's root file (#5709)", () => {
  test("waves on merge keep it, with none of the root's own jobs running on a push", () => {
    const { jobs, pushes } = made({ waves: { ...waves, defaultBranch: true } });
    expect(jobs).not.toContain("stale-notes");
    expect(pushes).toEqual([push("$CI_DEFAULT_BRANCH")]);
  });

  test("it takes each branch the waves run from", () => {
    expect(made({ waves: { ...waves, defaultBranch: true, branches: ["release"] } }).pushes).toEqual([push("$CI_DEFAULT_BRANCH"), push('"release"')]);
    expect(made({ branch: "trunk", waves: { ...waves, branches: ["trunk"] } }).pushes).toEqual([push('"trunk"')]);
  });

  test("with no waves, or waves that run from a release, only a job of the root's own brings it", () => {
    expect(made({ staleNotes: false, words: { ...words, commands: { preview: "plan" } } }).pushes).toEqual([]);
    expect(made({ staleNotes: false, words: { ...words, commands: { preview: "plan" } }, waves, applyMode: "release" }).pushes).toEqual([]);
    expect(made({ words: { ...words, commands: { preview: "plan" } } }).pushes).toEqual([push("$CI_DEFAULT_BRANCH")]);
  });

  test("mergeWorkflow keeps it for a merge workflow rendered elsewhere, which has the stale job", () => {
    const { jobs, pushes } = made({ words: { ...words, commands: { preview: "plan" } }, productPlan: { ...productPlan, mergeWorkflow: true } });
    expect(jobs).not.toContain("stale-notes");
    expect(pushes).toEqual([push("$CI_DEFAULT_BRANCH")]);
  });
});
