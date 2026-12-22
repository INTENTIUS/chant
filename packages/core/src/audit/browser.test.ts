// The browser audit (`./browser.ts`) bundles for a page, runs under a content security policy
// without 'unsafe-eval', and says which rules it could not run. Core imports no lexicon, so the
// lexicons here are made up; test/audit-browser.e2e.test.ts holds the real ones to the command.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { auditPage, bundleFaults, cleanScratch, type AuditPage } from "../../../../test/audit-browser-harness";
import { DECLARABLE_MARKER, type Declarable } from "../declarable";
import { getPrimaryOutput } from "../lint/post-synth";
import { NodeUnavailableError } from "../node-builtin";
import { readPackagedJson } from "../packaged-json";
import { auditFolder, lintEntities, memoryFs, type AuditLexicon } from "./browser";

const lexicon: AuditLexicon = {
  name: "docker",
  postSynthChecks: () => [
    {
      id: "T001",
      description: "finds an untagged image",
      check: (ctx) => [...ctx.outputs.values()].flatMap((o) => (/FROM node$/m.test(getPrimaryOutput(o)) ? [{ checkId: "T001", severity: "warning" as const, message: "untagged image", lexicon: "docker" }] : [])),
    },
    {
      id: "T002",
      description: "needs something a page has not got",
      check: () => {
        throw new NodeUnavailableError("node:dns is not available here");
      },
    },
  ],
  lintPresets: () => ({ recommended: ["T001"], all: ["T001", "T002"], strict: ["T001"] }),
};

const FILES = { "/w/Dockerfile": "FROM node\n", "/w/vendor/Dockerfile": "FROM node\n", "/w/ignored/Dockerfile": "FROM node\n", "/w/.gitignore": "ignored/\n" };
const at = { now: "2026-01-02T03:04:05.000Z", toolVersion: "1.2.3" };

describe("the bundle", () => {
  let page: AuditPage;
  beforeAll(async () => {
    page = await auditPage([]);
  }, 60_000);
  afterAll(cleanScratch);

  test("holds no Node built-in and nothing that compiles text", () => {
    expect(bundleFaults(page.bundle)).toEqual([]);
  });

  test("audits where eval, the Function constructor, process and Buffer are not there", async () => {
    const fs = page.audit.memoryFs({ "/w/app.env": "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYzzzzzzzzzz\n", "/w/Dockerfile": "FROM node\n", "/w/chant.workspace.json": "{}" });
    const report = await page.audit.auditFolder({ fs, root: "/w", lexicons: [], ...at });
    expect(report.status).toBe("no-lexicons");
    expect(report.tool.version).toBe("1.2.3");
  });
});

describe("auditFolder", () => {
  const run = (extra: Partial<Parameters<typeof auditFolder>[0]> = {}) => auditFolder({ fs: memoryFs(FILES), root: "/w", lexicons: [lexicon], ...at, ...extra });

  test("reads the folder as the walk does, leaving out what .gitignore names", async () => {
    const report = await run({ exclude: ["vendor/**"] });
    expect(report.findings.filter((f) => f.checkId === "T001").map((f) => f.file)).toEqual(["Dockerfile"]);
    expect(report.excluded).toEqual({ patterns: ["vendor/**"], count: 1 });
  });

  test("lists a rule that needs what a page has not got in `skipped`, with why and where", async () => {
    // Node runs this test, so the error stands for the page's.
    const { skipped } = await run();
    expect(skipped).toEqual([expect.objectContaining({ lexicon: "docker", reason: "rules-not-run", rules: ["T002"], detail: "node:dns is not available here" })]);
  });

  test("refuses what the command refuses", async () => {
    await expect(run({ preset: "nope" })).rejects.toThrow(/Unknown preset: nope/);
    await expect(run({ ruleSets: ["nope"] })).rejects.toThrow(/Unknown rule set "nope".*strict/);
    await expect(run({ root: "/elsewhere" })).rejects.toThrow(/Path not found/);
    await expect(run({ fs: memoryFs({ ...FILES, "/w/chant.config.json": '{"lint":{"presets":{"docker":"nope"}}}' }) })).rejects.toThrow(/nope/);
  });
});

describe("lintEntities", () => {
  const entity = { lexicon: "docker", entityType: "Docker::Image", [DECLARABLE_MARKER]: true, props: {} } as unknown as Declarable;
  const serializer = { name: "docker", rulePrefix: "T", serialize: () => "FROM node" };
  const lint = (extra: Partial<Parameters<typeof lintEntities>[0]> = {}) =>
    lintEntities({ entities: new Map([["web", entity]]), lexicons: [{ ...lexicon, serializer }], projectRoot: "/w", config: {}, ...extra });

  test("reports the checks' findings as meta.lint has them, and what it did not run", () => {
    const report = lint({ config: { lint: { presets: { docker: "all" } } } });
    expect(report).toMatchObject({ errors: 0, warnings: 1, findings: [{ ruleId: "T001", severity: "warning", message: "untagged image", line: 1, column: 1 }] });
    expect(report.skipped).toEqual([expect.objectContaining({ lexicon: "chant" }), expect.objectContaining({ lexicon: "docker", rules: ["T002"] })]);
  });

  test("applies the config's rules", () => {
    expect(lint({ config: { lint: { rules: { T001: "off" } } } }).findings).toEqual([]);
    expect(lint({ config: { lint: { rules: { T001: "error" } } } }).errors).toBe(1);
  });

  test("names the checks of a lexicon with no serializer", () => {
    const { skipped, findings } = lint({ lexicons: [lexicon] });
    expect(findings).toEqual([]);
    expect(skipped).toContainEqual(expect.objectContaining({ lexicon: "docker", rules: ["T001", "T002"] }));
  });
});

test("readPackagedJson reads the package's file on Node", () => {
  expect(readPackagedJson<{ rules: unknown }>("t/strict.json", import.meta.url, "../lint/presets/strict.json").rules).toBeDefined();
});
