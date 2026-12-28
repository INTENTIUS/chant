import { spawnSync } from "node:child_process";
import { describe, expect, test } from "vitest";
import { gitlabForgeEnvironment, gitlabModelEnvironment, gitlabRefuseSecrets, gitlabRefuseStartCredentials, withGitlabForgeEnvironment, withGitlabStartCredentials } from "./ci-gitlab-secrets";

const run = (line: string, env: Record<string, string>) => spawnSync("sh", ["-eu", "-c", `${line}\necho ran`], { env: { PATH: process.env.PATH ?? "", ...env }, encoding: "utf8" });

describe("the line that ends a job a secret reaches", () => {
  const line = gitlabRefuseSecrets({ product: "plywood", secrets: ["MERGE_TOKEN"], models: ["MODEL_KEY"] });

  test("with GitLab's own job token alone, or a variable set to nothing, the job goes on", () => {
    expect(run(line, { CI_JOB_TOKEN: "j", MERGE_TOKEN: "" })).toMatchObject({ status: 0, stdout: "ran\n", stderr: "" });
  });

  test("it names each variable and the environment to scope it to, and prints no value", () => {
    const r = run(line, { CHANT_FORGE_TOKEN: "s3cret", MERGE_TOKEN: "s3cret", MODEL_KEY: "s3cret" });
    expect(r).toMatchObject({ status: 9, stdout: "" });
    expect(r.stderr).toMatch(/environment plywood-forge, protected and masked: CHANT_FORGE_TOKEN MERGE_TOKEN\n/);
    expect(r.stderr).toMatch(/environment plywood-model, protected and masked: MODEL_KEY\n/);
    expect(r.stderr).not.toContain("s3cret");
  });

  test("a refused wave's summary key is scoped to the forge environment, where the wave jobs read it, though the product lists it as a model key", () => {
    const summary = gitlabRefuseSecrets({ product: "plywood", models: ["MODEL_KEY", "SUMMARY_KEY"], summaries: ["SUMMARY_KEY"] });
    const r = run(summary, { SUMMARY_KEY: "s3cret" });
    expect(r).toMatchObject({ status: 9, stdout: "" });
    expect(r.stderr).toMatch(/reach it: SUMMARY_KEY\n/);
    expect(r.stderr).toMatch(/environment plywood-forge, protected and masked, where the wave jobs summarize a refused plan: SUMMARY_KEY\. When an agent or a review reads the same variable, add it a second time for the environment plywood-model\n/);
    expect(r.stderr).not.toMatch(/environment plywood-model, protected/);
    expect(r.stderr).not.toContain("s3cret");
    expect(run(summary, { MODEL_KEY: "s3cret" }).stderr).toMatch(/environment plywood-model, protected and masked: MODEL_KEY\n/);
    expect(run(summary, {})).toMatchObject({ status: 0, stdout: "ran\n" });
  });
});

describe("a variable that starts a machine", () => {
  test("is scoped to the product's apply environment, or the one its job names, though the product lists it as a secret", () => {
    const line = gitlabRefuseSecrets({ product: "plywood", secrets: ["FLY", "MERGE_TOKEN"], starts: [{ names: ["FLY"] }, { names: ["KUBE"], environment: "production" }] });
    const r = run(line, { FLY: "s3cret", KUBE: "s3cret" });
    expect(r).toMatchObject({ status: 9, stdout: "" });
    expect(r.stderr).toMatch(/scope FLY to the environment plywood-apply, and KUBE to the environment production, protected and masked/);
    expect(r.stderr).not.toMatch(/plywood-forge|plywood-model|s3cret/);
    expect(run(line, { MERGE_TOKEN: "s3cret" }).stderr).toMatch(/plywood-forge/);
    expect(run(line, {})).toMatchObject({ status: 0, stdout: "ran\n", stderr: "" });
  });

  test("each job but the one that starts the machine ends when it arrives, after the job guard", () => {
    const entries = [
      ["stages", ["a"]],
      ["decide", { variables: { CHANT_JOB_GUARD: "{}" }, script: ["guard", "decide"] }],
      ["note", { script: ["post"] }],
      ["start", { environment: { name: "p-apply" }, script: ["start"] }],
    ] as const;
    const out = Object.fromEntries(withGitlabStartCredentials(entries, "p", new Map([["start", ["FLY"]]]))) as Record<string, { script: string[] }>;
    const refuse = gitlabRefuseStartCredentials("p", [{ names: ["FLY"] }]);
    expect(out.decide!.script).toEqual(["guard", refuse, "decide"]);
    expect(out.note!.script).toEqual([refuse, "post"]);
    expect(out.start!.script).toEqual(["start"]);
    expect(withGitlabStartCredentials(entries, "p", new Map([["start", []]]))).toEqual(entries);
  });

  test("a job that starts nothing in the environment of one that does is refused", () => {
    const entries = [["start", { environment: { name: "prod" }, script: ["start"] }], ["up", { environment: { name: "prod" }, script: ["up"] }]] as const;
    expect(() => withGitlabStartCredentials(entries, "p", new Map([["start", ["FLY"]]]))).toThrow(/The job up names the environment "prod", whose variables FLY start the machine of start/);
  });
});

test("the forge environment goes to each job of the target branch's pipelines that names none and refuses nothing", () => {
  const mr = [{ if: '$CI_PIPELINE_SOURCE == "merge_request_event"' }];
  const out = Object.fromEntries(
    withGitlabForgeEnvironment(
      [
        ["stages", ["a"]],
        ["variables", { A: "b" }],
        ["note", { script: ["post"] }],
        ["either", { script: ["x"], rules: [...mr, { if: '$CI_PIPELINE_SOURCE == "schedule"' }] }],
        ["plan", { script: ["plan"], rules: mr }],
        ["prod", { script: ["up"], environment: { name: "prod" } }],
        ["apply", { script: [gitlabRefuseSecrets({ product: "p" }), "apply"] }],
      ],
      "p",
    ),
  ) as Record<string, { environment?: { name: string } }>;
  expect(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.environment?.name]))).toEqual({ stages: undefined, variables: undefined, note: gitlabForgeEnvironment("p"), either: "p-forge", plan: undefined, prod: "prod", apply: undefined });
  expect(gitlabModelEnvironment("p")).toBe("p-model");
});
