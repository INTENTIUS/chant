/** The request and rollout jobs on the three forges: how each starts, and which step holds which credential. */
import { describe, expect, test } from "vitest";
import type { RequestJobSettings, RolloutJobSettings } from "@intentius/chant/ci-delivery-jobs";
import { parseYAML } from "@intentius/chant/yaml";
import { generateForgejoRequest, generateForgejoRollout } from "../../../forgejo/src/components/delivery-jobs";
import { generateGitlabRequest, generateGitlabRollout } from "../../../gitlab/src/components/delivery-jobs";
import { gitlabFileStages, gitlabPipelineRules } from "../../../gitlab/src/components/workflow-rules";
import { generateGithubRequest, generateGithubRollout } from "./delivery-jobs";

const request: RequestJobSettings = { product: "acme", command: ["npx", "--no-install", "acme", "request"], beforeScript: ["npm ci"] };
const rollout: RolloutJobSettings = { product: "acme", schedule: "0 * * * *", continue: ["acme", "rollout", "--continue"], start: ["acme", "rollout"], beforeScript: ["npm ci"] };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const doc = (f: { yaml: string }) => parseYAML(f.yaml) as any;
const JOB_TOKEN = "${{ github.token }}";

describe.each([
  ["github", generateGithubRequest, generateGithubRollout],
  ["forgejo", generateForgejoRequest, generateForgejoRollout],
] as const)("on %s", (forge, makeRequest, makeRollout) => {
  const onGithub = <T,>(v: T): T | undefined => (forge === "github" ? v : undefined);

  test("the request starts by hand, from the default branch, with the six inputs", () => {
    const file = makeRequest(request);
    expect(file.name).toBe("acme-request.yml");
    const wf = doc(file);
    expect(Object.keys(wf.on)).toEqual(["workflow_dispatch"]);
    expect(Object.keys(wf.on.workflow_dispatch.inputs)).toEqual(["template", "version", "name", "inputs", "app", "claimed_by"]);
    expect(Object.keys(wf.jobs)).toEqual(["request"]);
    expect(wf.jobs.request.if).toContain("github.event.repository.default_branch");
    expect(wf.permissions).toEqual(onGithub({ contents: "write", "pull-requests": "write" }));
  });

  test("the rollout runs on its schedule and by hand, one at a time", () => {
    const wf = doc(makeRollout(rollout));
    expect(wf.on.schedule).toEqual([{ cron: "0 * * * *" }]);
    expect(Object.keys(wf.on.workflow_dispatch.inputs)).toEqual(["package", "version"]);
    expect(wf.concurrency).toEqual({ group: "acme-rollout", "cancel-in-progress": false });
    const read = { contents: "write", "pull-requests": "write", checks: "read", statuses: "read" };
    expect(wf.permissions).toEqual(onGithub(read));
    expect(doc(makeRollout({ ...rollout, driftSoak: true })).permissions).toEqual(onGithub({ ...read, issues: "read" }));
  });

  test("the last step alone holds the token, and no input is pasted into a script", () => {
    for (const job of [doc(makeRequest(request)).jobs.request, doc(makeRollout(rollout)).jobs.rollout]) {
      expect(job.env).toBeUndefined();
      expect(job.steps[0].with["persist-credentials"]).toBe(false);
      expect(job.steps[1]).toEqual({ run: "npm ci" });
      expect(job.steps.at(-1).env.GITHUB_TOKEN).toBe(JOB_TOKEN);
      for (const s of job.steps) expect(s.run ?? "").not.toContain("${{");
      expect(JSON.stringify(job)).not.toMatch(/id-token|enable-openid-connect/);
    }
  });

  test("with a token of its own the job's token only reads, and the secrets are the named ones", () => {
    for (const wf of [doc(makeRequest({ ...request, tokenEnv: "ACME_TOKEN", secrets: ["REGISTRY_TOKEN"] })), doc(makeRollout({ ...rollout, tokenEnv: "ACME_TOKEN", secrets: ["REGISTRY_TOKEN"] }))]) {
      expect(wf.permissions).toEqual(onGithub({ contents: "read" }));
      const text = JSON.stringify(wf);
      expect(text).not.toContain(JOB_TOKEN);
      expect([...new Set(text.match(/secrets\.\w+/g))].sort()).toEqual(["secrets.ACME_TOKEN", "secrets.REGISTRY_TOKEN"]);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const steps = (Object.values(wf.jobs)[0] as any).steps;
      expect(JSON.stringify(steps.slice(0, -1))).not.toContain("secrets.");
    }
  });
});

describe("on GitLab", () => {
  test("each job runs in its own pipelines of the default branch, which an including root admits", () => {
    const asked = generateGitlabRequest(request);
    expect(asked.name).toBe("acme-request.gitlab-ci.yml");
    expect(gitlabPipelineRules(asked.yaml)).toEqual(["$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $CHANT_REQUEST_TEMPLATE && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH"]);
    const moved = generateGitlabRollout(rollout);
    expect(gitlabPipelineRules(moved.yaml)).toEqual([
      '$CI_PIPELINE_SOURCE == "schedule" && $CHANT_SCHEDULED_OP == "acme-rollout" && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH',
      "$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $CHANT_ROLLOUT_PACKAGE && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH",
    ]);
    expect([gitlabFileStages(asked.yaml), gitlabFileStages(moved.yaml)]).toEqual([["request"], ["rollout"]]);
    const own = generateGitlabRollout({ ...rollout, gitlabSchedule: { variable: "ACME_SCHEDULE", value: "rollouts" } });
    expect(gitlabPipelineRules(own.yaml)[0]).toContain('$ACME_SCHEDULE == "rollouts"');
  });

  test("the install lines run without a forge token or a secret, and the job declares no OIDC token", () => {
    for (const [name, job] of [
      ["request", doc(generateGitlabRequest({ ...request, tokenEnv: "ACME_TOKEN", secrets: ["REGISTRY_TOKEN"] })).request],
      ["rollout", doc(generateGitlabRollout({ ...rollout, tokenEnv: "ACME_TOKEN", secrets: ["REGISTRY_TOKEN"] })).rollout],
    ] as const) {
      const install = job.script.indexOf("npm ci");
      const before = job.script.slice(0, install).join("\n");
      expect(before).toContain("unset ACME_TOKEN");
      expect(before).toContain("unset REGISTRY_TOKEN");
      expect(before).toMatch(/unset .*GITLAB_TOKEN.*CI_JOB_TOKEN/);
      expect(job.script.slice(install + 1)).toHaveLength(1);
      expect(job.script.at(-1)).toContain('export ACME_TOKEN="$chant_held_0"');
      expect(job.id_tokens).toBeUndefined();
      expect(job.environment).toEqual({ name: `acme-${name}`, action: "access" });
    }
  });

  test("a runner group is refused", () => {
    expect(() => generateGitlabRequest({ ...request, runner: { group: "big" } })).toThrow(/runner group/);
    expect(() => generateForgejoRollout({ ...rollout, runner: { group: "big" } })).toThrow(/runner group/);
  });
});
