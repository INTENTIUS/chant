import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { env0FilesOf, env0Moment, env0Ttl, readEnv0 } from "./env0";

/** A temporary repository, left for the OS to clear. */
function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-env0-"));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
}

const FILES = {
  "env0-discovery.yml": "environments:\n  web:\n    name: Web\n    templateName: web-template\n  db: { templateName: gone }\n",
  "env0.workflow.yml": "environments:\n  vpc: { name: VPC, templateName: net }\n  web: { name: Web, needs: [vpc, db] }\n",
  "env0.yml": "version: 2\ndeploy:\n  steps:\n    enginePlan:\n      before: [make lint, { run: make fmt }]\n    setupVariables:\n      after: echo hi\n  onSuccess: [make done]\ndestroy:\n  steps:\n    engineApply:\n      after: [make gone]\n",
  "apps/web/env0.yml": "deploy:\n  steps:\n    engineOutput:\n      before: [cat out]\n",
  "admin/main.tf": `
resource "env0_template" "web" {
  name = "web-template"
  path = "/apps/web"
}
resource "env0_environment" "api" {
  name        = "API"
  template_id = env0_template.web.id
}
resource "env0_environment" "solo" {
  name = "Solo"
  without_template_settings {
    path = "solo"
  }
}
`,
};

describe("readEnv0", () => {
  test("environments from the resources, the discovery file and the workflow, matched by name", () => {
    const r = readEnv0(repo(FILES), { flows: "tree", resources: true });
    expect(r.files).toEqual(["env0-discovery.yml", "env0.workflow.yml", "apps/web/env0.yml", "env0.yml", "admin/main.tf"]);
    expect(r.environments.map((e) => [e.id, e.dir, e.template])).toEqual([
      ["API", "apps/web", "env0_template.web"],
      ["Solo", "solo", undefined],
      ["Web", "apps/web", "env0_template.web"],
      ["db", undefined, undefined],
      ["VPC", undefined, undefined],
    ]);
    const web = r.environments[2]!;
    expect(web.names).toEqual(["web", "Web", "web-template"]);
    expect([web.discovery?.key, web.workflow?.key]).toEqual(["web", "web"]);
    expect(r.needs).toEqual([{ from: "web", on: "vpc" }, { from: "web", on: "db" }]);
  });

  test("a flow's hooks, each with where it runs", () => {
    const r = readEnv0(repo(FILES), { flows: "root", resources: false });
    expect(r.flows.map((f) => f.file)).toEqual(["env0.yml"]);
    expect(r.hooks.map((h) => [h.key, h.engine, h.moment && `${h.moment.side} ${h.moment.phase}`, h.commands])).toEqual([
      ["deploy.steps.enginePlan.before", "engine", "before plan", ["make lint", { run: "make fmt" }]],
      ["deploy.steps.setupVariables.after", undefined, "before init", ["echo hi"]],
      ["deploy.onSuccess", undefined, "after apply", ["make done"]],
      ["destroy.steps.engineApply.after", "engine", undefined, ["make gone"]],
    ]);
  });

  test("only what is asked for is read", () => {
    const d = repo(FILES);
    const r = readEnv0(d, { discovery: false, workflow: false, flows: ["apps/web/env0.yml"], resources: false });
    expect(r.files).toEqual(["apps/web/env0.yml"]);
    expect(r.hooks[0]).toMatchObject({ dir: "apps/web", moment: { side: "after", phase: "apply" } });
    expect(r.environments).toEqual([]);
    expect(readEnv0(d, { discovery: "gone.yml", workflow: false, flows: [], resources: false })).toMatchObject({ files: [], problems: [{ file: "gone.yml", kind: "missing" }] });
  });
});

test("env0FilesOf sorts the files a person named", () => {
  expect(env0FilesOf(["x/env0.yml", "env0.workflow.yaml", "env0.yaml", "README.md"])).toEqual({ workflow: "env0.workflow.yaml", flow: "x/env0.yml", other: ["env0.yaml", "README.md"] });
});

test("env0Moment and env0Ttl", () => {
  expect(env0Moment("engineInit", "after")).toEqual({ engine: "engine", moment: { side: "after", phase: "init" } });
  expect(env0Moment("somethingElse", "after")).toEqual({});
  expect(env0Moment("enginePlan", "during")).toEqual({});
  expect(["12-h", "3-d", "2-w", "1-M", "Infinite"].map(env0Ttl)).toEqual(["12h", "3d", "14d", "30d", undefined]);
});
