/** A product's review jobs on each forge (#5709): who starts them, who holds which secret, and the scripts run for real. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { gitlabProductReviewScript, productReviewRunScript, type ProductReviewSpec } from "@intentius/chant/components/product-review";
import { generateProductReviewWorkflow } from "./product-review-jobs";
import { generateForgejoProductReviewWorkflow } from "../../../forgejo/src/components/product-review-jobs";
import { gitlabProductReviewJobs } from "../../../gitlab/src/components/product-review-jobs";

const spec: ProductReviewSpec = {
  product: "terragucci",
  image: "img",
  dir: "/tmp/terragucci-review",
  artifact: "terragucci-review",
  promptCommand: "terragucci review prompt --instructions '.terragucci/review.md'",
  reviewCommand: 'claude -p "review it"',
  postCommand: "terragucci review post --dir {dir}",
  keySecret: "MODEL_KEY",
  timeoutMinutes: 10,
  vars: { token: "TG_TOKEN", prompt: "TG_REVIEW_PROMPT", usage: "TG_AGENT_USAGE", defaultBranch: "TG_DEFAULT_BRANCH", pullRequest: "TG_PR", head: "TG_SHA" },
};
type Step = { id?: string; name?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> };
type Job = { if: string; needs?: string[]; permissions?: Record<string, string>; steps: Step[]; env?: Record<string, string>; "timeout-minutes"?: number };

describe("the workflow", () => {
  const { doc } = generateProductReviewWorkflow({ ...spec, pipeline: "terragucci" });
  const review = doc.jobsDoc.review as Job;
  const note = doc.jobsDoc["review-note"] as Job;

  test("on GitHub follows the pipeline's run, for a pull request from the repository", () => {
    expect(doc.name).toBe("terragucci review");
    expect(doc.on).toEqual({ workflow_run: { workflows: ["terragucci"], types: ["completed"] } });
    expect(review.if).toContain("github.event.workflow_run.head_repository.full_name == github.repository");
    expect(review["timeout-minutes"]).toBe(10);
  });

  test("the model's key is in the review step alone, and no step of that job writes", () => {
    expect(review.steps.filter((s) => JSON.stringify(s).includes("secrets.MODEL_KEY"))).toHaveLength(1);
    const run = review.steps.find((s) => s.env?.MODEL_KEY)!;
    expect(Object.keys(run.env!)).toEqual(["MODEL_KEY"]);
    expect(Object.values(review.permissions!)).toEqual(["read", "read", "read"]);
    expect(review.steps[0]!.with).toMatchObject({ "persist-credentials": false });
    expect(JSON.stringify(note)).not.toContain("MODEL_KEY");
  });

  test("the note job checks nothing out and posts what was kept", () => {
    expect(note.needs).toEqual(["review"]);
    expect(note.permissions).toEqual({ "pull-requests": "write" });
    expect(note.steps.some((s) => s.uses?.startsWith("actions/checkout"))).toBe(false);
    expect(note.steps.at(-1)!.run).toContain("terragucci review post --dir /tmp/terragucci-review/out");
    expect(Object.keys(note.env!)).toEqual(["TG_TOKEN", "TG_PR", "TG_SHA"]);
  });

  test("on Forgejo starts on the pull request from the default branch's file, and waits for the plan", () => {
    const { doc: f, yaml } = generateForgejoProductReviewWorkflow(spec);
    expect(f.on).toEqual({ pull_request_target: { types: ["opened", "reopened", "synchronize"] } });
    expect((f.jobsDoc.review as Job)["timeout-minutes"]).toBe(40);
    expect(f.concurrency).toMatchObject({ "cancel-in-progress": false });
    expect(yaml).not.toContain("permissions:");
    expect(yaml).not.toContain("workflow_run");
  });

  test.each([
    [{ keySecret: "GITHUB_TOKEN" }, "is a forge token"],
    [{ keySecret: "a b" }, "is not a variable name"],
    [{ dir: "review" }, "is not an absolute path"],
    [{ reviewCommand: " " }, "reviewCommand is empty"],
    [{ timeoutMinutes: 0 }, "timeoutMinutes"],
  ])("refuses %j", (extra, error) => {
    expect(() => generateProductReviewWorkflow({ ...spec, ...extra, pipeline: "p" })).toThrow(error);
  });
});

test("on GitLab both jobs run in the pipeline the rule names, and the note job checks nothing out", () => {
  const jobs = gitlabProductReviewJobs({ ...spec, stage: "comments", rule: "$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH && $TERRAGUCCI_REVIEW_MR", token: "$CHANT_FORGE_TOKEN", keepEnv: ["TG_AGENT_MAX_TURNS"] });
  expect(Object.keys(jobs)).toEqual(["review", "review-note"]);
  expect(jobs.review!.timeout).toBe("10 minutes");
  expect((jobs.review!.script as string[])[0]).toContain('TG_AGENT_MAX_TURNS="${TG_AGENT_MAX_TURNS:-}" MODEL_KEY="${MODEL_KEY:-}" bash -c \'claude -p "review it"\'');
  expect(jobs["review-note"]!.variables).toMatchObject({ GIT_STRATEGY: "none" });
  expect((jobs["review-note"]!.script as string[])[0]).toContain("terragucci review post --dir terragucci-review");
  expect(() => gitlabProductReviewJobs({ ...spec, stage: "s", rule: "r", token: "$T", keepEnv: ["GITLAB_TOKEN"] })).toThrow("no variable the review command may get");
});

describe("the review step, run", () => {
  const root = mkdtempSync(join(tmpdir(), "chant-review-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const setUp = (name: string) => {
    const dir = join(root, name);
    mkdirSync(join(dir, "work"), { recursive: true });
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "prompt.md"), "the prompt");
    // macOS has no sha256sum.
    writeFileSync(join(dir, "bin", "sha256sum"), '#!/bin/sh\necho "digest  $1"\n', { mode: 0o755 });
    return { dir, s: { ...spec, dir, reviewCommand: 'cat; echo; echo "key=$MODEL_KEY token=${GITHUB_TOKEN:-none} runtime=${ACTIONS_RUNTIME_TOKEN:-none} other=${OTHER:-none}"; exit 7' } };
  };
  const env = (dir: string, extra: Record<string, string> = {}) => ({ PATH: `${dir}/bin:${process.env.PATH}`, HOME: root, MODEL_KEY: "k", GITHUB_TOKEN: "secret", ACTIONS_RUNTIME_TOKEN: "secret", OTHER: "x", ...extra });

  test("reads the prompt on stdin with the key and without the runner's tokens, and keeps a failed command's exit code", () => {
    const { dir, s } = setUp("github");
    writeFileSync(join(dir, "step.sh"), productReviewRunScript(s));
    execFileSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", join(dir, "step.sh")], { env: env(dir) });
    expect(readFileSync(join(dir, "out/review.md"), "utf8")).toBe("the prompt\nkey=k token=none runtime=none other=x\n");
    expect(readFileSync(join(dir, "out/rc"), "utf8").trim()).toBe("7");
    expect(readFileSync(join(dir, "out/prompt.sha256"), "utf8").trim()).toBe("digest");
  });

  test("on GitLab gives the command its own environment and leaves the review under the project directory", () => {
    const { dir, s } = setUp("gitlab");
    const project = join(dir, "project");
    mkdirSync(project);
    execFileSync("git", ["init", "-q"], { cwd: project });
    execFileSync("git", ["remote", "add", "origin", "https://ci:secret@gitlab/acme/infra.git"], { cwd: project });
    execFileSync("bash", ["-s"], { cwd: project, input: gitlabProductReviewScript({ ...s, promptCommand: "true" }), env: env(dir, { CI_SERVER_URL: "https://gitlab", CI_PROJECT_PATH: "acme/infra", CI_PROJECT_DIR: project }) });
    expect(readFileSync(join(project, "terragucci-review/review.md"), "utf8")).toBe("the prompt\nkey=k token=none runtime=none other=none\n");
    expect(execFileSync("git", ["remote", "get-url", "origin"], { cwd: project, encoding: "utf8" }).trim()).toBe("https://gitlab/acme/infra.git");
    expect(existsSync(join(project, "terragucci-review/rc"))).toBe(true);
  });
});
