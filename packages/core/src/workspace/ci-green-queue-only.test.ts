/**
 * `ci.green.mergeQueue.only`: the required phases run once per change, in the
 * merge queue. A pull request reports their check runs as skipped jobs of a
 * stand-in workflow, the phases' workflows lose `pull_request` and the push
 * to the branch, and the tick runs when the branch moves.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { GENERATED_MARKER } from "../discovery/files";
import type { CommandContext } from "../cli/registry";
import { parseYAMLDocument } from "../yaml";
import { runCiWorkflow } from "./ci-green-cli";
import { evaluateCommit } from "./ci-green";
import { CI_GREEN_WORKFLOW_FILE, PULL_REQUEST_WORKFLOW_FILE, PULL_REQUEST_WORKFLOW_NAME, readWorkflowSources, renderPullRequestWorkflow } from "./ci-green-workflow";
import { parseDeclaration } from "./declaration";
import { cleanScratch, declaration, git, scratchDir, writeFiles } from "./__fixtures__/contract-repo";

afterAll(cleanScratch);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Yaml = Record<string, any>;

const GREEN = {
  branch: "main",
  phases: { check: { runs: ["check"], build: "every" }, test: { runs: ["test"], build: "every" }, typecheck: { runs: ["typecheck"], build: "every" } },
  require: ["check", "typecheck", "test"],
  mergeQueue: { retries: 1, only: true },
};
const greenOf = (g: unknown) => parseDeclaration(JSON.stringify({ name: "w", schema: 1, members: [], ci: { green: g } }), "chant.workspace.json").ci!.green!;

const SUITE = `name: suite
on:
  push:
    branches:
      - main
  pull_request: null
  workflow_dispatch: {}
jobs:
  check:
    runs-on: ubuntu-latest
  typecheck:
    runs-on: ubuntu-latest
  test-shard:
    strategy:
      matrix:
        shard: [1, 2]
  test:
    needs: [test-shard]
    runs-on: ubuntu-latest
`;

/** The stand-in's bytes, without the header. */
const STAND_IN = `name: chant-pull-request

# ci.green.mergeQueue.only: the required phases run once per change, in the merge
# queue. On a pull request each required check run is reported here as a skipped
# job, which a required status check accepts, so the pull request may join the
# queue at once. The tick never counts a skipped run as a pass. Each job's if
# is false on the one event this file runs on.
on:
  pull_request: {}

permissions: {}

jobs:
  check:
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - run: echo "check runs in the merge queue"
  test:
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - run: echo "test runs in the merge queue"
  typecheck:
    if: github.event_name != 'pull_request'
    runs-on: ubuntu-latest
    steps:
      - run: echo "typecheck runs in the merge queue"
`;

describe("ci.green.mergeQueue.only, read", () => {
  test("only is kept when true, and true and { retries } read as before", () => {
    expect(greenOf(GREEN).mergeQueue).toEqual({ retries: 1, only: true });
    expect(greenOf({ ...GREEN, mergeQueue: true }).mergeQueue).toEqual({ retries: 0 });
    expect(greenOf({ ...GREEN, mergeQueue: { retries: 2 } }).mergeQueue).toEqual({ retries: 2 });
    expect(greenOf({ ...GREEN, mergeQueue: { only: false } }).mergeQueue).toEqual({ retries: 0 });
  });

  test("a required phase without build every, or matched by a pattern with *, is refused", () => {
    expect(() => greenOf({ ...GREEN, phases: { ...GREEN.phases, test: { runs: ["test"], build: "newest" } } })).toThrow(/required phase test must set "build": "every"/);
    expect(() => greenOf({ ...GREEN, phases: { ...GREEN.phases, test: ["test"] } })).toThrow(/required phase test must set "build": "every"/);
    expect(() => greenOf({ ...GREEN, phases: { ...GREEN.phases, test: { runs: ["test (*)"], build: "every" } } })).toThrow(/name it without \*/);
  });
});

describe("the pull request's stand-in", () => {
  test("one skipped job per required check run, by name; a name that is no job id gets one", () => {
    expect(renderPullRequestWorkflow(greenOf(GREEN))).toBe(STAND_IN);
    const odd = greenOf({ ...GREEN, phases: { ...GREEN.phases, test: { runs: ["unit tests", "2fast"], build: "every" } } });
    const jobs = (parseYAMLDocument(renderPullRequestWorkflow(odd)) as Yaml).jobs;
    expect(Object.keys(jobs)).toEqual(["_2fast", "check", "typecheck", "unit-tests"]);
    expect(jobs["unit-tests"].name).toBe("unit tests");
    expect(jobs._2fast.name).toBe("2fast");
    expect(jobs.check.name).toBeUndefined();
  });

  test("a skipped stand-in never passes a phase for the tick", () => {
    const g = greenOf(GREEN);
    const runs = ["check", "test", "typecheck"].map((name, i) => ({ id: i + 1, name, status: "completed", conclusion: "skipped", completedAt: null, url: null }));
    expect(evaluateCommit(g, runs).verdict).toBe("fail");
  });
});

describe("chant ci workflow under mergeQueue.only", () => {
  async function generate(green: unknown): Promise<string> {
    const root = scratchDir("chant-queue-only-");
    git(root, "init", "-q");
    writeFiles(root, { "chant.workspace.json": declaration([], { ci: { green } }), ".github/workflows/suite.yml": SUITE });
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await runCiWorkflow({ args: {} } as unknown as CommandContext)).toBe(0);
    } finally {
      cwd.mockRestore();
      log.mockRestore();
      error.mockRestore();
    }
    return root;
  }
  const read = (root: string, path: string) => readFileSync(join(root, path), "utf-8");

  test("the suite runs on merge groups and by hand, a pull request gets the stand-in, and the tick runs when main moves; again byte-identically", async () => {
    const root = await generate(GREEN);
    const pr = read(root, PULL_REQUEST_WORKFLOW_FILE);
    expect(pr).toBe(`# ${GENERATED_MARKER}. Regenerate with: chant ci workflow (in the workspace root)\n${STAND_IN}`);
    const suite = parseYAMLDocument(read(root, ".github/workflows/suite.yml")) as Yaml;
    expect(suite.on).toEqual({ workflow_dispatch: {}, merge_group: { types: ["checks_requested"] } });
    const tick = parseYAMLDocument(read(root, CI_GREEN_WORKFLOW_FILE)) as Yaml;
    expect(tick.on.push).toEqual({ branches: ["main"] });
    expect(tick.on.workflow_run.branches).toEqual(["main", "ci/build/**"]);
    // The stand-in holds the required names and runs nothing: the tick doesn't listen to it and the scans don't read it.
    expect(tick.on.workflow_run.workflows).toEqual(["suite"]);
    expect(tick.on.workflow_run.workflows).not.toContain(PULL_REQUEST_WORKFLOW_NAME);
    expect(readWorkflowSources(root, "").map((s) => s.path)).not.toContain(PULL_REQUEST_WORKFLOW_FILE);

    const before = [PULL_REQUEST_WORKFLOW_FILE, CI_GREEN_WORKFLOW_FILE, ".github/workflows/suite.yml"].map((p) => read(root, p));
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await runCiWorkflow({ args: {} } as unknown as CommandContext)).toBe(0);
    } finally {
      cwd.mockRestore();
      log.mockRestore();
    }
    expect([PULL_REQUEST_WORKFLOW_FILE, CI_GREEN_WORKFLOW_FILE, ".github/workflows/suite.yml"].map((p) => read(root, p))).toEqual(before);
  });

  test("without only, nothing changes: no stand-in, the suite keeps pull_request and the push to main, the tick has no push", async () => {
    const root = await generate({ ...GREEN, mergeQueue: { retries: 1 } });
    expect(existsSync(join(root, PULL_REQUEST_WORKFLOW_FILE))).toBe(false);
    const suite = parseYAMLDocument(read(root, ".github/workflows/suite.yml")) as Yaml;
    expect(Object.keys(suite.on).sort()).toEqual(["merge_group", "pull_request", "push", "workflow_dispatch"]);
    const tick = parseYAMLDocument(read(root, CI_GREEN_WORKFLOW_FILE)) as Yaml;
    expect(tick.on.push).toBeUndefined();
    expect(tick.on.workflow_run.branches).toEqual(["main"]);
  });

  test("a push filter keeps its other branches, and a push with no filter is refused", async () => {
    const root = scratchDir("chant-queue-only-");
    git(root, "init", "-q");
    const other = SUITE.replace("      - main\n", "      - main\n      - release/*\n");
    writeFiles(root, { "chant.workspace.json": declaration([], { ci: { green: GREEN } }), ".github/workflows/suite.yml": other });
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await runCiWorkflow({ args: {} } as unknown as CommandContext)).toBe(0);
      expect((parseYAMLDocument(read(root, ".github/workflows/suite.yml")) as Yaml).on.push).toEqual({ branches: ["release/*"] });
      writeFiles(root, { ".github/workflows/suite.yml": SUITE.replace("  push:\n    branches:\n      - main\n", "  push: {}\n") });
      expect(await runCiWorkflow({ args: {} } as unknown as CommandContext)).toBe(1);
      expect(error.mock.calls.flat().join("\n")).toMatch(/runs on every push/);
    } finally {
      cwd.mockRestore();
      log.mockRestore();
      error.mockRestore();
    }
  });
});
