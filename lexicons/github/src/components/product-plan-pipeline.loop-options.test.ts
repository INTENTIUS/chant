/**
 * The pull request loop's options on the product plan (#5709): the plan
 * identity, the plan flags, the control repo read, the description check,
 * the re-plan's flags and the unit statuses, rendered on each forge.
 */
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { gitlabReplanArgumentLines, gitlabReplanCommentIf, replanDecideJs } from "@intentius/chant/components/product-plan";
import { productPipelineJobs } from "@intentius/chant/components/product-pipeline";
import type { CiProductCommand } from "@intentius/chant/ci-product-words";
import { generateProductPlanPipeline } from "./product-plan-pipeline";
import { generateForgejoProductPlanPipeline } from "../../../forgejo/src/components/product-plan-pipeline";
import { generateGitlabProductPlanPipeline } from "../../../gitlab/src/components/product-plan-pipeline";

const words = { product: "plywood", noun: ["stack", "stacks"] as [string, string], commands: { preview: "plan" as CiProductCommand }, bin: "npx --no-install plywood" };
const identity = { plan: { aws: { role: "arn:aws:iam::1:role/plan", region: "eu-west-1", audience: "sts.amazonaws.com" } }, apply: { aws: { role: "arn:aws:iam::1:role/apply", region: "eu-west-1", audience: "sts.amazonaws.com" } } };
const command = "plywood preview --output {output} {flags}";
const base = { words, productPlan: { command, replan: { flags: true } } };
type Job = { steps: Array<{ name?: string; id?: string; run?: string; env?: Record<string, string>; if?: string }>; permissions: Record<string, string>; script: string[]; variables: Record<string, string>; rules: Array<{ if: string }> };
const github = (o: object) => generateProductPlanPipeline("default", { ...base, ...o } as never).doc.jobsDoc as Record<string, Job>;
const gitlab = (o: object) => Object.fromEntries(generateGitlabProductPlanPipeline("default", { ...base, noteCommands: true, ...o } as never).entries) as Record<string, Job>;

describe("the pipeline's plan flags (#5709)", () => {
  test("go where the command says {flags}, on the plan and the re-plan", () => {
    const jobs = github({ parallelism: 4, refresh: true });
    expect(jobs.plan!.steps.at(-1)!.run).toContain("plywood preview --output .chant/pr --parallelism 4 --refresh");
    expect(jobs.plan!.steps.at(-1)!.run).not.toContain("--comment-targets");
    expect(jobs.replan!.steps.at(-1)!.run).toContain("plywood preview --output .chant/pr --parallelism 4 --refresh --comment-targets");
    expect(gitlab({ parallelism: 4 }).plan!.script).toContain("plywood preview --output .chant/pr --parallelism 4");
  });

  test("without them the command is as it was written", () => {
    expect(github({}).plan!.steps.at(-1)!.run!.split("\n")).toContain("plywood preview --output .chant/pr");
  });

  test("a command that takes no flags refuses the setting by name", () => {
    const plain = { words, productPlan: { command: "terragucci plan", replan: true } };
    expect(() => productPipelineJobs("github", "default", { ...plain, parallelism: 4 })).toThrow("the product plan's command takes no parallelism: write {flags} in it");
    expect(() => productPipelineJobs("github", "default", { words, productPlan: { command: "x", replan: { flags: true } } })).toThrow("takes no replan.flags");
  });
});

describe("the pipeline's identity (#5709)", () => {
  test("is the plan jobs' trade, before the checkout, and no plan job names the apply identity", () => {
    const jobs = github({ identity });
    for (const name of ["plan", "replan"]) {
      const steps = jobs[name]!.steps;
      const trade = steps.findIndex((s) => s.name === "Trade the job's OIDC token for the plan identities");
      expect(trade).toBeGreaterThanOrEqual(0);
      expect(trade).toBeLessThan(steps.findIndex((s) => /^Check out the/.test(s.name ?? "")));
      expect(jobs[name]!.permissions["id-token"]).toBe("write");
      expect(JSON.stringify(jobs[name])).not.toContain("role/apply");
      // The change's code runs without the variables a token is requested with.
      expect(steps.at(-1)!.run).toContain("ACTIONS_ID_TOKEN_REQUEST_TOKEN");
    }
    expect(JSON.stringify(gitlab({ identity }).plan)).toContain("role/plan");
    expect(JSON.stringify(gitlab({ identity }).plan)).not.toContain("role/apply");
  });

  test("beside the plan's own trade it is refused, and a target's own trade stands", () => {
    const other = { aws: { ...identity.plan.aws, role: "arn:aws:iam::1:role/target" } };
    expect(() => github({ identity, productPlan: { command, trade: identity.plan } })).toThrow(/the product plan gives a trade, and the pipeline's identity is the plan's trade too/);
    const jobs = github({ identity, productPlan: { command, targets: [{ name: "a", trade: other }, { name: "b" }] } });
    expect(JSON.stringify(jobs["plan-a"])).toContain("role/target");
    expect(JSON.stringify(jobs["plan-b"])).toContain("role/plan");
  });
});

describe("the control repo and the description check in the note jobs (#5709)", () => {
  const control = { target: { repo: "acme/control", tokenSecret: "CTRL", readTokenSecret: "CTRL_READ" } };
  test("the note jobs read the control repo before pr-post, and the plan jobs hold none of its tokens", () => {
    const jobs = github({ control });
    for (const name of ["plan-note", "replan-note"]) {
      const steps = jobs[name]!.steps;
      const read = steps.findIndex((s) => JSON.stringify(s.env ?? {}).includes("CTRL_READ"));
      expect(read).toBeGreaterThan(0);
      expect(read).toBeLessThan(steps.findIndex((s) => /pr-post/.test(s.run ?? "")));
    }
    for (const name of ["plan", "replan"]) expect(JSON.stringify(jobs[name])).not.toContain("CTRL");
    const gl = gitlab({ control });
    for (const name of ["plan"]) expect(gl[name]!.script.find((l) => l.startsWith("unset") && l.includes("CTRL_READ"))).toBeDefined();
  });

  test("the description check asks its service from the note job alone", () => {
    const jobs = github({ respond: { description: "check" }, decide: { backend: "claude", model: "m-1" } });
    expect(jobs["plan-note"]!.steps.at(-1)!.run).toContain('--decide-backend "claude" --decide-model "m-1"');
    expect(jobs["plan-note"]!.steps.at(-1)!.env!.CHANT_RESPOND).toBe("description=check");
    expect(JSON.stringify(jobs.plan)).not.toContain("CHANT_RESPOND");
  });
});

test("unit statuses are asked of every note job, on every forge", () => {
  const productPlan = { command, replan: true, unitStatuses: true };
  for (const [jobs, names] of [[github({ productPlan }), ["plan-note", "replan-note"]], [gitlab({ productPlan }), ["plan-note"]]] as const) for (const name of names) expect(JSON.stringify(jobs[name])).toContain("--unit-statuses");
  expect(generateForgejoProductPlanPipeline("default", { ...base, productPlan }).yaml).toContain("--unit-statuses");
  expect(JSON.stringify(github({}))).not.toContain("--unit-statuses");
});

describe("a re-plan comment's flags (#5709)", () => {
  test("the comment reaches the plan step as a variable, never as shell text", () => {
    const plan = github({}).replan!.steps.at(-1)!;
    expect(plan.env!.CHANT_PREVIEW_COMMENT).toBe("${{ github.event.comment.body }}");
    expect(github({}).replan!.steps.map((s) => s.run ?? "").join("\n")).not.toContain("github.event.comment.body");
    expect(github({ productPlan: { command, replan: true } }).replan!.steps.at(-1)!.env).not.toHaveProperty("CHANT_PREVIEW_COMMENT");
  });

  test("the comment job leaves a flagged plan comment to the re-plan", () => {
    expect(productPipelineJobs("github", "default", { ...base, commentJob: true }).comment!.jobs).toEqual({ preview: true, skipForks: true });
    expect(productPipelineJobs("github", "default", { words, productPlan: { command, replan: true }, commentJob: true }).comment!.jobs).toEqual({ preview: true, skipForks: true, noPlanFlags: true });
  });

  const cases: Array<[string, string | undefined]> = [
    ["/plywood preview", ""],
    ["/plywood preview shop/dev", "shop/dev"],
    ["/plywood preview --refresh", ""],
    ["/plywood preview --target aws_s3_bucket.b[0] shop/dev --refresh", "shop/dev"],
    ["/plywood preview --target urn:pulumi:dev::shop::aws:s3/bucket:Bucket::b --target-dependents", ""],
    ["/plywood preview --target", undefined],
    ["/plywood preview --target $(id)", undefined],
    ["/plywood preview --destroy", undefined],
    ["/plywood preview --refresh\nrm", undefined],
    ["/plywood previews", undefined],
  ];

  test("the decision holds the comment to the plan flags' grammar", async () => {
    const js = replanDecideJs({ flags: true });
    expect(js).not.toContain("'");
    const sha = "a".repeat(40);
    const server = createServer((_req, res) => {
      res.end(JSON.stringify({ state: "open", head: { sha, repo: { full_name: "o/r" } }, base: { sha } }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as { port: number }).port;
    const dir = mkdtempSync(join(tmpdir(), "chant-replan-5709-"));
    try {
      for (const [body, argument] of [...cases, ["/plywood preview a b", undefined], ["/plywood preview --target-dependents", undefined]] as typeof cases) {
        writeFileSync(join(dir, "event.json"), JSON.stringify({ comment: { body, user: { login: "alice" } }, issue: { number: 7, pull_request: {} } }));
        writeFileSync(join(dir, "out"), "");
        const code = await new Promise<number>((done) =>
          execFile(process.execPath, ["-e", js], { env: { PATH: process.env.PATH ?? "", GITHUB_EVENT_PATH: join(dir, "event.json"), GITHUB_OUTPUT: join(dir, "out"), GITHUB_API_URL: `http://127.0.0.1:${port}`, GITHUB_REPOSITORY: "o/r", CHANT_REPLAN_TOKEN: "t", CHANT_REPLAN_COMMANDS: '["/plywood preview"]' } }, (err) => done(err ? 1 : 0)),
        );
        expect(code, body).toBe(0);
        const out = Object.fromEntries(readFileSync(join(dir, "out"), "utf8").split("\n").filter(Boolean).map((l) => l.split("=") as [string, string]));
        expect(out.go === "1" ? out.argument : undefined, body).toBe(argument);
      }
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("GitLab's rule and argument lines read the same comments", () => {
    const replan = { comments: ["/plywood preview"], gated: [], flags: true as const };
    const pattern = new RegExp(/=~ \/(.*)\/$/.exec(gitlabReplanCommentIf(replan))![1]!);
    for (const [body, argument] of cases) {
      expect(pattern.test(body), body).toBe(argument !== undefined);
      if (argument === undefined) continue;
      const got = execFileSync("sh", ["-c", [...gitlabReplanArgumentLines(replan), 'printf %s "$CHANT_PLAN_ARGUMENT"'].join("\n")], { env: { PATH: process.env.PATH ?? "", CHANT_PREVIEW_COMMENT: body }, encoding: "utf8" });
      expect(got, body).toBe(argument);
    }
  });
});
