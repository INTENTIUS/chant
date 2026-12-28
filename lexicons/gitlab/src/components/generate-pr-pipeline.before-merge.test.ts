/**
 * The merge-request pipeline with an apply before merge (#4301, ws-106).
 * GitLab builds a merge request's own pipeline from its own files, so the
 * apply runs in a pipeline of the target branch a person starts with
 * CHANT_APPLY_PR set, a job for each phase of `pr-apply --before-merge`. Only
 * `apply-plan` and `apply` check out the merge request's head.
 */

import { describe, expect, test } from "vitest";
import { parseYAML } from "@intentius/chant/yaml";
import { FORGE_TOKEN_VARS } from "@intentius/chant/ci-handover";
import type { DriverComponent } from "@intentius/chant/components/driver";
import { pullRequestFetch, type PrLoopPipelineOptions } from "@intentius/chant/components/pr-pipeline";
import { generateGitlabPipeline } from "./generate-pipeline";

const ESTATE: DriverComponent[] = [
  { name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "terraform-apply", root: "net" }] }] },
];

interface Job { stage: string; needs?: Array<{ job: string }>; rules: Array<{ if: string; when?: string }>; variables: Record<string, string>; script: string[]; resource_group?: string; id_tokens?: unknown; cache?: { policy: string }; artifacts: { paths?: string[]; reports?: Record<string, string> } }
type Doc = { workflow: { rules: Array<{ if: string }> }; stages: string[] } & Record<string, Job>;

const render = (prLoop: PrLoopPipelineOptions = {}, more: { member?: { name: string; dir: string; file: string } } = {}): Doc =>
  parseYAML(generateGitlabPipeline(ESTATE, { env: "prod", prLoop: { applyBeforeMerge: true, ...prLoop }, ...more }).yaml) as unknown as Doc;
const RULE = '$CI_PIPELINE_SOURCE =~ /^(web|api|trigger)$/ && $CHANT_APPLY_PR =~ /^[0-9]+$/ && $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH';
const JOBS = ["apply-check", "apply-plan", "apply-gate", "apply", "apply-record"];
const HEAD_CHECKOUT = 'git checkout --quiet --detach "$HEAD_SHA"';
const trade = (role: string) => ({ aws: { role, region: "us-east-1", audience: "sts.amazonaws.com" } });

describe("the GitLab pipeline with --apply-before-merge", () => {
  const doc = render();

  test("the apply runs in a target-branch pipeline started with CHANT_APPLY_PR, and a push still records", () => {
    for (const name of JOBS) {
      expect(doc[name]!.rules, name).toEqual([{ if: RULE, ...(name === "apply-gate" || name === "apply-record" ? { when: "always" } : {}) }]);
      expect(doc[name]!.stage, name).toBe("apply");
    }
    expect(doc.stages.filter((s) => s === "apply")).toHaveLength(1);
    expect(doc.workflow.rules.map((r) => r.if)).toContain(RULE);
    expect(doc.record!.rules[0]!.if).toContain('$CI_PIPELINE_SOURCE == "push"');
    expect(doc.apply!.resource_group).toBe("chant-apply-prod");
  });

  test("each job needs the ones it reads from, and the apply reads the gate's decision before anything else", () => {
    expect(Object.fromEntries(JOBS.map((n) => [n, (doc[n]!.needs ?? []).map((x) => x.job)]))).toEqual({
      "apply-check": [], "apply-plan": ["apply-check"], "apply-gate": ["apply-check", "apply-plan"], apply: ["apply-check", "apply-gate"], "apply-record": ["apply-check", "apply-gate", "apply"],
    });
    for (const name of ["apply", "apply-record"]) expect(doc[name]!.script[0], name).toMatch(/^if \[ ! -f "\$CI_PROJECT_DIR\/\.chant\/pr-apply\/gate\/decision\.json" \]; then .*exit 0; fi$/);
    expect(doc["apply-check"]!.artifacts.reports).toEqual({ dotenv: ".chant/pr-apply/check/vars.env" });
  });

  test("the plan and the apply fetch the head, then drop every credential, then check it out", () => {
    // The plan runs in the merge request's pipeline, with the values the target branch's job plays it with.
    expect(doc["apply-plan"]!.variables).toMatchObject({ BASE_SHA: "$CI_COMMIT_SHA", PR_NUMBER: "$CHANT_APPLY_PR" });
    expect(JSON.parse(doc["apply-plan"]!.variables!.CHANT_MERGE_REQUEST_JOB!)).toEqual({ job: "apply-plan-run", pr: "PR_NUMBER", vars: ["BASE_SHA", "PR_NUMBER", "CHANT_APPLY_HEAD"], files: { CHANT_APPLY_RECORD_FILE: expect.any(String) }, out: [".chant/pr-apply/plan"] });
    expect(doc["apply-plan"]!.script.at(-1)).toBe("chant ci merge-request-job");
    expect(doc["apply-plan-run"]!.rules).toEqual([{ if: '$CI_PIPELINE_SOURCE == "merge_request_event"', when: "manual", allow_failure: true }]);
    expect(doc["apply-plan-run"]!.variables ?? {}).not.toHaveProperty("BASE_SHA");
    for (const name of ["apply-plan-run", "apply"]) {
      const { script, variables } = doc[name]!;
      if (name === "apply") expect(variables, name).toMatchObject({ BASE_SHA: "$CI_COMMIT_SHA", PR_NUMBER: "$CHANT_APPLY_PR" });
      const at = (line: string | RegExp) => script.findIndex((l) => (typeof line === "string" ? l === line : line.test(l)));
      const checkout = at(HEAD_CHECKOUT);
      expect(checkout, name).toBeGreaterThan(0);
      for (const v of [...FORGE_TOKEN_VARS, "CHANT_RUNNER_KEY"]) {
        const dropped = at(new RegExp(`^unset (.* )?${v}( |$)`));
        expect(dropped, `${name}: ${v}`).toBeGreaterThanOrEqual(0);
        expect(dropped, `${name}: ${v}`).toBeLessThan(checkout);
      }
      expect(at(pullRequestFetch("gitlab")), name).toBeGreaterThan(0);
      expect(at(/^git remote set-url origin /), name).toBe(checkout - 1);
    }
    expect(doc["apply-plan"]!.cache!.policy).toBe("pull");
    expect(doc.apply!.cache!.policy).toBe("pull-push");
  });

  test("the check, the gate and the record stay at the pipeline's commit", () => {
    for (const name of ["apply-check", "apply-gate", "apply-record"]) expect(doc[name]!.script.join("\n"), name).not.toContain("git checkout");
    expect(doc["apply-record"]!.script.at(-1)).toBe('chant ci run apply --in-place --base "$BASE_SHA" --pr "$PR_NUMBER" --head "$HEAD_SHA" --apply-before-merge --phase record --env prod --gate pr-apply --forge gitlab');
  });

  test("the merge token is dropped where the merge request's code runs", () => {
    const early = render({ applyMerge: { tokenEnv: "MERGE_TOKEN" }, agentFacts: { relayKeyEnv: "RELAY" } });
    for (const name of ["apply-plan-run", "apply"]) expect(early[name]!.script, name).toContain("unset CHANT_RUNNER_KEY MERGE_TOKEN CHANT_RELAY_KEY RELAY");
  });

  test("on a runtime the apply job runs the target branch's code and starts the machine", () => {
    const identity = { plan: trade("arn:aws:iam::1:role/plan"), apply: trade("arn:aws:iam::1:role/apply") };
    const on = render({ identity, applyRuntime: { name: "k8s", cloud: trade("arn:aws:iam::1:role/starter"), variables: { CHANT_GIT_READ_TOKEN: "$READ_TOKEN" } } });
    expect(on.apply!.script).not.toContain(HEAD_CHECKOUT);
    expect(on.apply!.script.at(-1)).toBe('chant components pr-apply --before-merge --phase apply --base "$BASE_SHA" --pr "$PR_NUMBER" --env prod --gate pr-apply --forge gitlab --on k8s');
    expect(on.apply!.variables).toMatchObject({ CHANT_GIT_READ_TOKEN: "$READ_TOKEN" });
    expect(on.apply!.cache).toBeUndefined();
    expect(JSON.stringify(on)).toContain("role/starter");
    expect(JSON.stringify(on)).not.toContain("role/apply");
    const plain = render({ identity });
    for (const name of JOBS.filter((n) => n !== "apply")) expect(on[name], name).toEqual(plain[name]);
  });

  test("a member's jobs take its name and its directory", () => {
    const member = render({}, { member: { name: "api", dir: "svc/api", file: "api.yml" } });
    expect(member["api-apply-gate"]!.needs!.map((n) => n.job)).toEqual(["api-apply-check", "api-apply-plan"]);
    expect(member["api-apply-gate"]!.artifacts.paths).toEqual(["svc/api/.chant/pr-apply/gate", "svc/api/.chant/pr"]);
    expect(member["api-apply"]!.script[0]).toContain("$CI_PROJECT_DIR/svc/api/.chant/pr-apply/gate/decision.json");
  });
});
