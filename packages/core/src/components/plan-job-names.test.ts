/** One set of plan job names (#5709): the contract, the product plan and the pull request loop read the same constants. */
import { describe, expect, test } from "vitest";
import { PLYWOOD } from "../__fixtures__/product-words";
import type { CiProductCommand } from "../ci-product-words";
import { PRODUCT_CONTRACT } from "../product/contract";
import { PLAN_JOB_NAMES, PREVIEW_JOB_NAMES } from "./plan-job-names";
import { prCommentPreviewJob, prLoopJobStage } from "./pr-pipeline";
import { productPipelineJobs } from "./product-pipeline";

const words = { ...PLYWOOD, commands: { preview: "plan" as CiProductCommand } };

describe("the plan jobs' names", () => {
  test("the contract holds the names the renderers use", () => {
    const named = (id: string) => (PRODUCT_CONTRACT.find((c) => c.id === id) as { names?: unknown }).names;
    expect([named("job.plan"), named("job.plan note"), named("job.replan"), named("job.replan note")]).toEqual(Object.values(PLAN_JOB_NAMES).map((name) => ({ value: name })));
  });

  test("the product plan's jobs take them", () => {
    const [p] = productPipelineJobs("github", "default", { words, productPlan: { command: "plywood preview", replan: true } }).productPlan!;
    expect({ plan: p!.jobName, note: p!.noteJobName, replan: p!.replan!.jobName, replanNote: p!.replan!.noteJobName }).toEqual(PLAN_JOB_NAMES);
  });

  test("the loop's comment preview keeps its names, and takes the contract's when asked", () => {
    const names = (previewJobNames?: "comment-preview" | "replan") => {
      const p = prCommentPreviewJob("github", "default", { words, previewComment: true, ...(previewJobNames ? { previewJobNames } : {}) })!;
      return [p.jobName, p.noteJobName, p.post.env.PLAN_RESULT];
    };
    expect(names()).toEqual([PREVIEW_JOB_NAMES.replan, PREVIEW_JOB_NAMES.replanNote, "${{ needs.comment-preview.result }}"]);
    expect(names("replan")).toEqual([PLAN_JOB_NAMES.replan, PLAN_JOB_NAMES.replanNote, "${{ needs.replan.result }}"]);
    expect([prLoopJobStage("replan"), prLoopJobStage("comment-preview"), prLoopJobStage("replan-note")]).toEqual(["plan", "plan", "default"]);
  });
});
