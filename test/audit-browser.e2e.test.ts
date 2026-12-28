/**
 * `@intentius/chant/audit/browser` with every covered lexicon gives the report
 * `chant audit <dir> --format json` gives, over one repository that has a file
 * for each, with the command's options, a config, an ignore file and a
 * workspace; and `lintEntities` gives a graph the findings `chant lint` has from
 * the same checks. The page's side runs from a bundle, with no Node global and
 * with `eval` and the Function constructor throwing.
 */
import { join } from "node:path";
import { graphLintReport } from "@intentius/chant/graph-lint";
import { build } from "@intentius/chant/build";
import { loadPlugins } from "@intentius/chant/cli/plugins";
import { lintCommand } from "@intentius/chant/cli/commands/lint";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { auditPage, bundleFaults, checkout, cleanScratch, commandReport, COVERED, fixtureFiles, pageReport, pickedFolder, repo, REPO, ruleIds, type AuditOptions, type AuditPage } from "./audit-browser-harness";

const TIMEOUT = 240_000;
const FIXTURES = "packages/core/src/cli/commands/__fixtures__";

const files = (): Record<string, string> => ({
  ...fixtureFiles(`${FIXTURES}/audit-coverage`),
  ...fixtureFiles(`${FIXTURES}/audit-docker`, "docker"),
  ...fixtureFiles(`${FIXTURES}/audit-azure`, "azure"),
  ...fixtureFiles(`${FIXTURES}/audit-gcp`, "gcp"),
  ...fixtureFiles(`${FIXTURES}/audit-helm`, "helm"),
  ...fixtureFiles(`${FIXTURES}/audit-fountain`, "fountain"),
  ...fixtureFiles(`${FIXTURES}/audit-terraform`, "tf"),
  "pulumi/Pulumi.yaml": "name: site\nruntime: nodejs\n",
  ".gitlab-ci.yml": 'variables:\n  DB_PASSWORD: "s3cr3t-hunter2-password-value"\nbuild:\n  stage: build\n  script:\n    - echo hi\n',
  ".forgejo/workflows/ci.yml": "name: CI\non:\n  push:\npermissions: write-all\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n",
  "argo/app.yaml":
    "apiVersion: argoproj.io/v1alpha1\nkind: Application\nmetadata:\n  name: gone\nspec:\n  project: default\n  source:\n    repoURL: https://example.com/acme/estate.git\n    path: no/such/dir\n  destination:\n    server: https://kubernetes.default.svc\n    namespace: web\n",
  "nginx.conf": "http {\n  server {\n    listen 80;\n    server_tokens on;\n    autoindex on;\n  }\n}\n",
  "wrangler.toml": 'name = "w"\nmain = "src/index.ts"\nworkers_dev = true\n[vars]\nAPI_TOKEN = "abc123abc123abc123abc123"\n',
  "tf/terraform.tfstate": '{"version": 4, "terraform_version": "1.5.0", "resources": []}\n',
  "deploy.env": "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLF\n",
  ".gitignore": "build/\n",
  "build/Dockerfile": "FROM node\n",
  "chant.config.json": JSON.stringify({ lint: { presets: { terraform: "recommended+aws" }, rules: { DKRD021: "warning" } } }),
});

let page: AuditPage;
beforeAll(async () => {
  page = await auditPage(COVERED);
}, TIMEOUT);
afterAll(cleanScratch);

test("the bundle of every covered lexicon holds no Node built-in and nothing that compiles text", () => {
  expect(bundleFaults(page.bundle)).toEqual([]);
});

describe("auditFolder and `chant audit --format json`", () => {
  const cases: Array<[string, AuditOptions]> = [
    ["with no options", {}],
    ["under the pull-request preset", { preset: "pull-request" }],
    ["with an exclude", { exclude: ["tf/**", "**/values.yaml"] }],
    ["at the merge-worthy tier", { tier: "merge-worthy" }],
    ["cut off by a file limit", { maxFiles: 10 }],
  ];
  test.each(cases)("give one report %s", async (_name, options) => {
    const root = checkout(files());
    const [command, inPage] = [await commandReport(root, options), await pageReport(page, root, options)];
    expect(inPage).toEqual(command);
    expect(inPage.findings.length).toBeGreaterThan(0);
  }, TIMEOUT);

  test("find something with each lexicon, and give fix diffs", async () => {
    const report = await pageReport(page, checkout(files()));
    expect([...new Set(report.findings.map((f) => f.lexicon))]).toEqual(expect.arrayContaining(["aws", "azure", "docker", "forgejo", "fountain", "gcp", "github", "gitlab", "helm", "k8s", "pulumi", "terraform"]));
    expect(report.quickWins.some((q) => q.diff)).toBe(true);
    expect(report.skipped).toBeUndefined();
  }, TIMEOUT);

  test("leave out the same workspace members", async () => {
    const root = repo({
      ...files(),
      "chant.workspace.json": JSON.stringify({ name: "estate", schema: 1, members: [{ name: "root", dir: ".", kind: "chant" }, { name: "web", dir: "docker", kind: "chant" }] }),
    });
    const command = await commandReport(root);
    expect(await pageReport(page, root)).toEqual(command);
    expect(command.findings.some((f) => f.file.startsWith("docker/"))).toBe(false);
  }, TIMEOUT);

  test("turn on rules by option as the config does", async () => {
    const all = files();
    const { "chant.config.json": _config, ...bare } = all;
    const byConfig = await pageReport(page, checkout(all));
    const byOption = await pageReport(page, checkout(bare), { optIn: ["DKRD021"], ruleSets: ["aws"] });
    expect(ruleIds(byConfig)).toContain("DKRD021");
    expect(byOption.findings.map((f) => f.identity)).toEqual(byConfig.findings.map((f) => f.identity));
  }, TIMEOUT);
});

describe("what a page can't run", () => {
  test("ARGO005 without the checkout's .git, and terraform without a parser", async () => {
    const root = checkout(files());
    const lexicons = COVERED.map((l) => page.lexicons[l]!);
    const fs = page.audit.memoryFs(Object.entries(files()).map(([p, t]) => [join(root, p), t] as [string, string]));
    const { skipped, findings } = JSON.parse(JSON.stringify(await page.audit.auditFolder({ fs, root, lexicons }))) as { skipped: Array<Record<string, unknown>>; findings: Array<{ checkId: string }> };
    expect(skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ lexicon: "k8s", reason: "rules-not-run", rules: ["ARGO005"] }),
        expect.objectContaining({ lexicon: "terraform", reason: "parser-not-installed", package: "@cdktn/hcl2json" }),
      ]),
    );
    expect(skipped).toHaveLength(2);
    expect(findings.some((f) => f.checkId === "ARGO005")).toBe(false);
  }, TIMEOUT);
});

describe("lintEntities and `chant lint`", () => {
  test.each([
    ["aws", "lexicons/aws/examples/lambda-function"],
    ["k8s", "lexicons/k8s/examples/basic-deployment"],
    ["gcp", "lexicons/gcp/examples/basic-bucket"],
    ["azure", "lexicons/azure/examples/aks-cluster"],
    ["github", "lexicons/github/examples/docker-build"],
    ["gitlab", "lexicons/gitlab/examples/docker-build"],
  ] as const)("report the same post-synth findings for a %s project", async (lexicon, dir) => {
    const path = join(REPO, dir);
    const plugins = await loadPlugins([lexicon]);
    const lint = await lintCommand({ path, format: "stylish", plugins } as Parameters<typeof lintCommand>[0]);
    const mine = new Set(page.lexicons[lexicon]!.postSynthChecks().map((c) => c.id));
    const command = graphLintReport({ diagnostics: lint.diagnostics.filter((d) => mine.has(d.ruleId)) }, path);

    const result = await build(path, plugins.map((p) => p.serializer));
    // The whole folder, chant.config.ts with it: a finding with no source file is reported in the config.
    const fs = page.audit.memoryFs(pickedFolder(path));
    const { skipped, ...report } = page.audit.lintEntities({ entities: result.entities, lexicons: [page.lexicons[lexicon]!], projectRoot: path, config: { lexicons: [lexicon] }, fs });
    expect(JSON.parse(JSON.stringify(report))).toEqual(command);
    expect(command.findings.length).toBeGreaterThan(0);
    expect(skipped!.map((s) => s.lexicon)).toEqual(["chant"]);
  }, TIMEOUT);
});
