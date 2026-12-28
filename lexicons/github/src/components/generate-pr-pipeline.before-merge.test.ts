/**
 * The pull-request workflow with an apply before merge (#4301, ws-106): a
 * `/chant apply` comment starts the apply from the default branch's workflow,
 * a job for each phase of `pr-apply --before-merge`. Only `apply-plan` and
 * `apply` run the pull request's code, and with a runtime only `apply-plan`
 * does. A push still records.
 */

import { describe, expect, test } from "vitest";
import { parseYAML } from "@intentius/chant/yaml";
import type { DriverComponent } from "@intentius/chant/components/driver";
import { prLoopJobs, pullRequestCheckout, pullRequestFetch, type PrLoopPipelineOptions } from "@intentius/chant/components/pr-pipeline";
import { generateGithubPipeline } from "./generate-pipeline";

const ESTATE: DriverComponent[] = [
  { name: "net", dependsOn: [], deploy: [{ phase: "Apply", steps: [{ kind: "terraform-apply", root: "net" }] }] },
];

interface Step { name?: string; id?: string; uses?: string; run?: string; env?: Record<string, string>; with?: Record<string, unknown> }
interface Job { if?: string; needs?: string[]; permissions: Record<string, string>; outputs?: Record<string, string>; concurrency?: unknown; steps: Step[] }
type Doc = { on: Record<string, unknown>; jobs: Record<string, Job> };

const render = (prLoop: PrLoopPipelineOptions = {}, more: { member?: { name: string; dir: string; file: string } } = {}): Doc =>
  parseYAML(generateGithubPipeline(ESTATE, { env: "prod", prLoop: { applyBeforeMerge: true, ...prLoop }, ...more }).yaml) as unknown as Doc;
const step = (job: Job, id: string): Step => job.steps.find((s) => s.id === id)!;
const trade = (role: string) => ({ aws: { role, region: "us-east-1", audience: "sts.amazonaws.com" } });
const IDENTITY = { plan: trade("arn:aws:iam::1:role/plan"), apply: trade("arn:aws:iam::1:role/apply") };
const HEAD = "${{ needs.apply-check.outputs.CHANT_APPLY_HEAD }}";

describe("the GitHub workflow with --apply-before-merge", () => {
  const doc = render();

  test("listens to new comments beside pull requests and pushes, and keeps the record job on a push", () => {
    expect(doc.on).toEqual({ pull_request: { branches: ["main"] }, push: { branches: ["main"] }, issue_comment: { types: ["created"] } });
    expect(Object.keys(doc.jobs)).toEqual(["plan", "plan-note", "record", "apply-check", "apply-plan", "apply-gate", "apply", "apply-record"]);
    expect(doc.jobs.record!.if).toBe("github.event_name == 'push'");
  });

  test("the apply runs on a /chant apply comment on a pull request from someone who can write", () => {
    const cond = doc.jobs["apply-check"]!.if;
    expect(cond).toContain("github.event_name == 'issue_comment'");
    expect(cond).toContain("github.event.issue.pull_request");
    expect(cond).toContain("startsWith(github.event.comment.body, '/chant apply')");
    expect(cond).toContain("github.event.comment.author_association");
  });

  test("the apply starts only once the gate approved the plan of the checked head, and the record follows however it ended", () => {
    expect(doc.jobs["apply-plan"]!.needs).toEqual(["apply-check"]);
    expect(doc.jobs["apply-gate"]).toMatchObject({ needs: ["apply-check", "apply-plan"], if: "always() && needs.apply-check.result == 'success'" });
    expect(doc.jobs.apply).toMatchObject({ needs: ["apply-check", "apply-gate"], if: "needs.apply-gate.outputs.CHANT_APPLY_APPROVED == 'true'", concurrency: { group: "chant-apply-prod" } });
    expect(doc.jobs["apply-record"]).toMatchObject({ needs: ["apply-check", "apply-gate", "apply"], if: "always() && needs.apply-gate.outputs.CHANT_APPLY_APPROVED == 'true'" });
  });

  test("the check, the gate and the record run at the target branch's commit, with the forge token", () => {
    for (const name of ["apply-check", "apply-gate", "apply-record"]) {
      const job = doc.jobs[name]!;
      expect(job.steps[0], name).toEqual({ name: "Check out the target branch's commit", uses: expect.stringMatching(/^actions\/checkout@/), with: { "fetch-depth": 0 } });
      expect(JSON.stringify(job.steps), name).not.toMatch(/git checkout/);
      expect(step(job, name).env, name).toMatchObject({ BASE_SHA: "${{ github.sha }}", PR_NUMBER: "${{ github.event.issue.number }}", GITHUB_TOKEN: "${{ github.token }}" });
    }
    expect(step(doc.jobs["apply-check"]!, "apply-check").run!.split("\n")[0]).toBe(pullRequestFetch("github"));
    expect(step(doc.jobs["apply-record"]!, "apply-record").run).toContain('chant ci run apply --in-place --base "$BASE_SHA" --pr "$PR_NUMBER" --head "$HEAD_SHA" --apply-before-merge --phase record --env prod --gate pr-apply --forge github');
  });

  test("the plan and the apply check out the checked head, and hold no token that writes", () => {
    for (const name of ["apply-plan", "apply"]) {
      const job = doc.jobs[name]!;
      expect(job.permissions, name).toEqual({ contents: "read" });
      const [checkout, ...later] = job.steps;
      expect(checkout!.env, name).toEqual({ CHANT_CHECKOUT_TOKEN: "${{ github.token }}", HEAD_SHA: HEAD });
      for (const s of later) {
        expect(JSON.stringify(s.env ?? {}), `${name}: ${s.name}`).not.toMatch(/github\.token|secrets\./);
        if (s.run) expect(s.run.split("\n")[0], `${name}: ${s.name}`).toMatch(/unset .*GITHUB_TOKEN.*ACTIONS_ID_TOKEN_REQUEST_TOKEN/);
      }
      expect(step(job, name).env).toEqual({ BASE_SHA: "${{ github.sha }}", PR_NUMBER: "${{ github.event.issue.number }}", HEAD_SHA: HEAD });
    }
  });

  test("the plan trades for the plan identity, the apply for the apply identity, and the other jobs for none", () => {
    const traded = Object.fromEntries(Object.entries(render({ identity: IDENTITY }).jobs).filter(([name]) => name.startsWith("apply")).map(([name, job]) => [name, [job.permissions["id-token"], /role\/(plan|apply)/.exec(job.steps[0]!.env?.CHANT_CLOUD_TRADE ?? JSON.stringify(job.steps[0]!.env ?? {}))?.[1]]]));
    expect(traded).toEqual({ "apply-check": [undefined, undefined], "apply-plan": ["write", "plan"], "apply-gate": [undefined, undefined], apply: ["write", "apply"], "apply-record": [undefined, undefined] });
  });

  test("the merge token is the record job's alone", () => {
    const { jobs } = render({ applyMerge: { tokenEnv: "MERGE_TOKEN", method: "squash" } });
    expect(Object.entries(jobs).filter(([, job]) => JSON.stringify(job).includes("secrets.MERGE_TOKEN")).map(([name]) => name)).toEqual(["apply-record"]);
    expect(step(jobs["apply-record"]!, "apply-record").run).toContain("--phase record --merge auto --merge-token-env MERGE_TOKEN --merge-method squash");
  });

  test("the command chant ci run rebuilds for the record, and the whole apply in one process", () => {
    const apply = prLoopJobs("github", "prod", { applyBeforeMerge: true }).find((j) => j.jobName === "apply")!;
    expect(apply.command).toBe('chant components pr-apply --before-merge --base "$BASE_SHA" --pr "$PR_NUMBER" --env prod --gate pr-apply --output .chant/pr --forge github --resume .chant/pr-resume/pr-apply.json');
    expect(apply.phases!.map((p) => [p.phase, p.runsChange])).toEqual([["check", false], ["plan", true], ["gate", false], ["apply", true], ["record", false]]);
    expect(apply.phases!.at(-1)!.inner).toBe('chant components pr-apply --before-merge --phase record --base "$BASE_SHA" --pr "$PR_NUMBER" --env prod --gate pr-apply --forge github --output .chant/pr --head "$HEAD_SHA"');
  });

  test("it takes no apply on merge, no wave gate and no build", () => {
    expect(() => prLoopJobs("github", "prod", { applyBeforeMerge: true, applyOnMerge: true })).toThrow(/--apply-on-merge/);
    expect(() => prLoopJobs("github", "prod", { applyBeforeMerge: true, waveGate: "w" })).toThrow(/--wave-gate/);
    expect(() => prLoopJobs("github", "prod", { applyBeforeMerge: true, build: true })).toThrow(/--pr-build/);
  });

  test("the pull request checkout refuses a number that is not one", () => {
    expect(pullRequestCheckout("github")).toMatch(/^echo "\$PR_NUMBER" \| grep -Eq '\^\[0-9\]\+\$' && git fetch --quiet origin "\+refs\/pull\/\$PR_NUMBER\/head:/);
    expect(pullRequestCheckout("gitlab")).toContain("refs/merge-requests/$PR_NUMBER/head");
  });

  test("on Forgejo the comment may also say so with is_pull, and there is no author association", () => {
    const forgejo = render({ forge: "forgejo" });
    expect(forgejo.jobs["apply-check"]!.if).toContain("(github.event.issue.pull_request || github.event.is_pull)");
    expect(forgejo.jobs["apply-check"]!.if).not.toContain("author_association");
  });

  test("on Forgejo's repo grain the gate takes the lock and the record lets go of it, so the apply pushes nothing", () => {
    const { jobs } = render({ forge: "forgejo", lockGrain: "repo" });
    expect(step(jobs["apply-gate"]!, "apply-gate").run).toContain('chant_unlock() { [ -f ".chant/pr-apply/gate/vars.env" ] ||');
    expect(step(jobs["apply-gate"]!, "apply-gate").run).toContain("trap 'chant_unlock; chant_handover' EXIT");
    expect(step(jobs["apply-record"]!, "apply-record").run).toContain("trap chant_unlock EXIT");
    expect(JSON.stringify(jobs.apply)).not.toContain("chant-apply-lock");
  });
});

describe("the apply before merge on a runtime", () => {
  const applyRuntime = { name: "fly", profile: "prod", cloud: trade("arn:aws:iam::1:role/starter"), variables: { FLY_API_TOKEN: "${{ secrets.FLY_API_TOKEN }}" } };
  const { jobs } = render({ identity: IDENTITY, applyRuntime });

  test("the apply job runs the target branch's code, and holds what starts the machine alone", () => {
    const job = jobs.apply!;
    expect(job.steps.find((s) => s.uses)).toEqual({ name: "Check out the target branch's commit", uses: expect.stringMatching(/^actions\/checkout@/), with: { "fetch-depth": 0, "persist-credentials": false } });
    expect(job.permissions).toEqual({ contents: "read", "id-token": "write" });
    expect(JSON.stringify(job)).toContain("role/starter");
    expect(JSON.stringify(job)).not.toContain("role/apply");
    const run = step(job, "apply");
    expect(run.run).toContain('chant components pr-apply --before-merge --phase apply --base "$BASE_SHA" --pr "$PR_NUMBER" --env prod --gate pr-apply --forge github --on fly --profile prod');
    expect(run.env).toEqual({ BASE_SHA: "${{ github.sha }}", PR_NUMBER: "${{ github.event.issue.number }}", CHANT_GIT_READ_TOKEN: "${{ github.token }}", FLY_API_TOKEN: "${{ secrets.FLY_API_TOKEN }}" });
  });

  test("no job of the pipeline holds the apply identity, and the other phases are as they are without one", () => {
    expect(JSON.stringify(jobs)).not.toContain("role/apply");
    const plain = render({ identity: IDENTITY }).jobs;
    for (const name of ["apply-check", "apply-plan", "apply-gate"]) expect(jobs[name], name).toEqual(plain[name]);
    // A machine hands back no attempt, so the record job has none to save.
    const steps = (of: typeof jobs) => of["apply-record"]!.steps.filter((s) => !/cache\/save@/.test(s.uses ?? "")).map((s) => ({ ...s, ...(s.run ? { run: s.run.replace(/\n?if \[ -f \S+pr-apply\.json \]; then .*$/m, "") } : {}) }));
    expect(steps(jobs)).toEqual(steps(plain));
  });

  test("Forgejo's job token can write, so the job passes none to the machine", () => {
    const forgejo = render({ forge: "forgejo", applyRuntime });
    expect(JSON.stringify(step(forgejo.jobs.apply!, "apply").env)).not.toContain("github.token");
  });

  test("it is refused without an apply before merge, for a member below the root and for a runtime that is not one", () => {
    expect(() => prLoopJobs("github", "prod", { applyRuntime })).toThrow(/needs applyBeforeMerge/);
    expect(() => prLoopJobs("github", "prod", { applyBeforeMerge: true, applyRuntime: { name: "local" } })).toThrow(/leave runtime out/);
    expect(() => render({ applyRuntime }, { member: { name: "api", dir: "svc/api", file: "api.yml" } })).toThrow(/member api is in svc\/api/);
  });
});
