/** The commit jobs on Forgejo (#4722): GitHub's jobs under the Forgejo dialect. */
import { describe, expect, test } from "vitest";
import { parseYAML } from "@intentius/chant/yaml";
import type { ScheduledOpSpec } from "@intentius/chant/lexicon";
import { productPipelineJobs } from "@intentius/chant/ci-product";
import { generateForgejoOpPipeline } from "./generate-op-pipeline";

type Job = { if?: string; permissions?: unknown; steps: Array<{ env?: Record<string, string>; run?: string }> };

describe("commit jobs on Forgejo (#4722)", () => {
  test("ask the forge who may write, drop permissions, and push with the token through the Forgejo client", () => {
    const spec: ScheduledOpSpec = { name: "chant-fmt", commit: { on: "comment", comment: "/chant fmt", command: ["tofu", "fmt"], allowed: ["infra/"], tokenEnv: "CHANT_PUSH_TOKEN" } };
    const doc = parseYAML(generateForgejoOpPipeline([spec]).files[0]!.yaml) as { jobs: Record<string, Job> };
    const commit = doc.jobs["chant-fmt"]!;
    expect(commit.if).toContain("github.event.is_pull");
    expect(commit.if).not.toContain("author_association");
    expect(commit.permissions).toBeUndefined();
    const land = doc.jobs["chant-fmt-push"]!.steps.at(-1)!;
    expect(land.env).toMatchObject({ CHANT_FORGEJO_TOKEN: "${{ secrets.CHANT_PUSH_TOKEN }}" });
    expect(land.run).toContain("chant commit land --forge forgejo");
  });

  test("from the product pipeline with respond.commit: the push token is on the push step alone, and the team token on the decision", () => {
    const jobs = productPipelineJobs("forgejo", "production", {
      words: { product: "plywood", noun: ["stack", "stacks"], commands: { preview: "plan", fmt: "commit" } },
      commits: [{ word: "fmt", command: ["npm", "run", "format"], allowed: ["infra/"], tokenEnv: "PUSH_TOKEN" }],
      respond: { commit: true },
      commentAllow: { allow: { commit: ["alice", "team:acme/release"] }, tokenSecret: "TEAM_TOKEN" },
    });
    const doc = parseYAML(generateForgejoOpPipeline([jobs.commits![0]!.spec]).files[0]!.yaml) as { jobs: Record<string, Job & { env?: Record<string, string> }> };
    const [commit, push] = [doc.jobs["plywood-fmt"]!, doc.jobs["plywood-fmt-push"]!];
    expect([commit.permissions, push.permissions]).toEqual([undefined, undefined]);
    expect(JSON.parse(commit.env!.CHANT_COMMENT_ALLOW!)).toEqual({ commit: ["alice", "team:acme/release"] });
    const holds = (job: Job, secret: string) => job.steps.map((s, i) => (JSON.stringify(s).includes(`secrets.${secret}`) ? i - job.steps.length : 0)).filter((i) => i !== 0);
    expect(holds(commit, "PUSH_TOKEN")).toEqual([]);
    expect(holds(commit, "TEAM_TOKEN")).toEqual([-2]);
    expect(holds(push, "PUSH_TOKEN")).toEqual([-1]);
    expect(holds(push, "TEAM_TOKEN")).toEqual([]);
    // The command's step starts without a forge token.
    expect(commit.steps.at(-1)!.run).toMatch(/; unset [^\n]*\bGITHUB_TOKEN\b[^\n]*\n[\s\S]*chant commit run/);
  });

  test("a check commit job follows the check", () => {
    const spec: ScheduledOpSpec = { name: "fmt-check", trigger: { kind: "pull_request" }, commit: { on: "check", command: ["tofu", "fmt"], allowed: ["infra/"], tokenEnv: "CHANT_PUSH_TOKEN" } };
    const doc = parseYAML(generateForgejoOpPipeline([spec]).files[0]!.yaml) as { jobs: Record<string, Job & { needs?: string }> };
    expect(doc.jobs["fmt-check-commit"]!.needs).toBe("fmt-check");
    expect(doc.jobs["fmt-check-commit-push"]).toBeDefined();
  });
});
