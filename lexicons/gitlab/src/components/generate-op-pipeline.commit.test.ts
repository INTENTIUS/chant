/** The commit jobs on GitLab (#4722): a comment job in a pipeline of the default branch, and a check job that is off unless asked for. */
import { describe, expect, test } from "vitest";
import { parseYAML } from "@intentius/chant/yaml";
import type { ScheduledOpSpec } from "@intentius/chant/lexicon";
import { productPipelineJobs } from "@intentius/chant/ci-product";
import { generateGitlabOpPipeline } from "./generate-op-pipeline";

type Job = { rules?: Array<{ if?: string }>; needs?: unknown; environment?: unknown; script: string[]; artifacts?: Record<string, unknown> };
const gen = (spec: ScheduledOpSpec) => {
  const out = generateGitlabOpPipeline([spec]);
  return { doc: parseYAML(out.files[0]!.yaml) as Record<string, Job>, yaml: out.files[0]!.yaml };
};

const COMMENT: ScheduledOpSpec = { name: "chant-fmt", commit: { on: "comment", comment: "/chant fmt", command: ["tofu", "fmt"], allowed: ["infra/"] } };
const CHECK: ScheduledOpSpec = { name: "fmt-check", trigger: { kind: "pull_request" }, commit: { on: "check", command: ["tofu", "fmt"], allowed: ["infra/"], gitlabCheck: true } };

describe("commit jobs on GitLab (#4722)", () => {
  test("a comment job runs from a pipeline started with the merge request and the word, and the push job holds CHANT_FORGE_TOKEN", () => {
    const { doc, yaml } = gen(COMMENT);
    const commit = doc["chant-fmt"]!;
    expect(commit.rules![0]!.if).toBe('$CI_PIPELINE_SOURCE =~ /^(web|api|trigger|chat)$/ && $CHANT_COMMIT_PR =~ /^[0-9]+$/ && $CHANT_COMMIT == "fmt" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH');
    // The decision reads the note's author; the command runs in the merge request's pipeline, with no forge token.
    expect(commit.script.at(-2)).toContain("chant commit prepare");
    expect(commit.script.at(-1)).toContain("chant commit start");
    const run = doc["chant-fmt-run"]!;
    expect(run.script.some((l) => /^unset .*\bCHANT_GITLAB_TOKEN\b.*\bGITLAB_TOKEN\b.*\bCI_JOB_TOKEN\b/.test(l))).toBe(true);
    expect(run.script.at(-1)).toContain("chant commit run");
    const push = doc["chant-fmt-push"]!;
    expect(push.environment).toEqual({ name: "chant-fmt-push", action: "access" });
    expect(push.script.join("\n")).toContain('export CHANT_GITLAB_TOKEN="$CHANT_FORGE_TOKEN"');
    expect(yaml).toContain("scope it to environment chant-fmt-push");
  });

  test("from the product pipeline with respond.commit: the poll checks who asked, and the push token is in the push job's environment alone", () => {
    const jobs = productPipelineJobs("gitlab", "production", {
      words: { product: "plywood", noun: ["stack", "stacks"], commands: { preview: "plan", fmt: "commit" } },
      commits: [{ word: "fmt", command: ["npm", "run", "format"], allowed: ["infra/"] }],
      noteCommands: true,
      respond: { commit: true },
      commentAllow: { allow: { commit: ["alice"] } },
    });
    expect(jobs.noteCommands!.command).toMatch(/CHANT_COMMENT_ALLOW='\{"commit":\["alice"\]\}' .*--commit-job fmt/);
    const { doc } = gen(jobs.commits![0]!.spec);
    const [commit, push] = [doc["plywood-fmt"]!, doc["plywood-fmt-push"]!];
    expect(commit.rules).toHaveLength(1);
    expect(commit.rules![0]!.if).toContain("$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH");
    // The command runs in the merge request's pipeline, started once the decision is made; the push token's environment is the push job's.
    expect(commit.script.at(-1)).toMatch(/commit start --forge gitlab/);
    const run = doc["plywood-fmt-run"]!;
    expect(run.rules).toEqual([{ if: '$CI_PIPELINE_SOURCE == "merge_request_event"', when: "manual", allow_failure: true }]);
    expect(run.script.findIndex((l) => /^unset .*\bCHANT_FORGE_TOKEN\b/.test(l))).toBeLessThan(run.script.findIndex((l) => /commit run --forge gitlab/.test(l)));
    expect(commit.environment).toMatchObject({ action: "access" });
    expect((commit.environment as { name: string }).name).toMatch(/-forge$/);
    expect(run.environment).toBeUndefined();
    expect(push.environment).toEqual({ name: "plywood-fmt-push", action: "access" });
    expect(JSON.stringify([commit, push])).not.toContain("id_tokens");
  });

  test("mergeBase is refused on a comment job, which cannot read the target branch (#4723)", () => {
    expect(() => gen({ ...COMMENT, commit: { ...COMMENT.commit!, mergeBase: true } })).toThrow(/cannot read the merge request's target branch/);
    expect(gen({ ...CHECK, commit: { ...CHECK.commit!, mergeBase: true } }).doc["fmt-check-commit"]!.script.join("\n")).toContain("chant commit prepare");
  });

  test("a check job is refused unless gitlabCheck is set", () => {
    expect(() => gen({ ...CHECK, commit: { ...CHECK.commit!, gitlabCheck: undefined } })).toThrow(/off on GitLab/);
  });

  test("with gitlabCheck, the commit job follows the check and reads its finding", () => {
    const { doc } = gen(CHECK);
    const check = doc["fmt-check"]!;
    expect(check.script.join("\n")).toContain('then echo "CHANT_COMMIT_FINDING=1" > .chant/commit/finding.env');
    expect(check.artifacts).toMatchObject({ reports: { dotenv: ".chant/commit/finding.env" } });
    const commit = doc["fmt-check-commit"]!;
    expect(commit.needs).toEqual([{ job: "fmt-check", artifacts: true }]);
    expect(commit.script[0]).toContain('"${CHANT_COMMIT_FINDING:-0}" != "1"');
    expect(commit.script.join("\n")).toContain("refs/merge-requests/$CI_MERGE_REQUEST_IID/head");
    // Both jobs, the one with the push token above all, run the target branch's code.
    for (const job of [commit, doc["fmt-check-commit-push"]!]) expect(job.script).toContain('git checkout --quiet --detach "$CI_MERGE_REQUEST_DIFF_BASE_SHA"');
  });
});
