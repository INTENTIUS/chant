/**
 * A repository's own jobs in the pipeline file chant generates (#4769): a
 * jobs file merged after chant's jobs, and the old file's hand-added jobs
 * kept across regeneration.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { GENERATED_MARKER } from "./discovery/source-file";
import { parseYAMLDocument } from "./yaml";
import { gitlabRootFile, isGeneratedJob, jobNames, keepOwnJobs, mergeGitlabStages, mergeOwnJobs, OWN_JOBS_LINE, OwnJobsError, readOwnJobsFile } from "./ci-own-jobs";
import * as ciProduct from "./ci-product";

const GITHUB = ["name: chant", "on:", "  pull_request:", "jobs:", "  plan:", "    runs-on: ubuntu-latest", "    steps:", "      - run: chant components pr-plan prod", "  plan-note:", "    runs-on: ubuntu-latest", "    steps:", "      - run: chant components pr-post prod", ""].join("\n");
const GITLAB = ["stages:", "  - plan", "variables:", "  A: b", "plan:", "  stage: plan", "  script:", "    - chant components pr-plan prod", ""].join("\n");

describe("mergeOwnJobs", () => {
  test("puts the jobs after chant's, under the line, on GitHub and Forgejo", () => {
    const out = mergeOwnJobs(GITHUB, "github", { lint: { "runs-on": "ubuntu-latest", steps: [{ run: "npm run lint" }] } });
    expect(out).toBe(GITHUB + ["  " + OWN_JOBS_LINE, "  lint:", "    runs-on: ubuntu-latest", "    steps:", "      - run: npm run lint", ""].join("\n"));
    expect(jobNames(out, "forgejo")).toEqual(["plan", "plan-note", "lint"]);
  });

  test("puts them inside jobs: when a key follows it", () => {
    const text = GITHUB.replace(/\n$/, "") + "\nenv:\n  A: b\n";
    const out = mergeOwnJobs(text, "github", { lint: { "runs-on": "x" } }, { line: "# mine" });
    expect(out).toContain("      - run: chant components pr-post prod\n  # mine\n  lint:\n    runs-on: x\nenv:\n  A: b\n");
  });

  test("puts them at the top level on GitLab", () => {
    expect(mergeOwnJobs(GITLAB, "gitlab", { lint: { script: ["npm run lint"] } })).toBe(GITLAB + [OWN_JOBS_LINE, "lint:", "  script:", "    - npm run lint", ""].join("\n"));
  });

  test("refuses a name chant's file has, and a GitLab keyword", () => {
    expect(() => mergeOwnJobs(GITHUB, "github", { plan: { "runs-on": "x" } })).toThrow(OwnJobsError);
    expect(() => mergeOwnJobs(GITHUB, "github", { plan: { "runs-on": "x" } }, { where: "own.yml" })).toThrow(/own\.yml\.plan: chant's file has a job of that name/);
    for (const name of ["variables", "workflow", "default", "pages"]) {
      expect(() => mergeOwnJobs(GITLAB, "gitlab", { [name]: { script: ["x"] } })).toThrow(/GitLab reads .* as a keyword/);
    }
    // On GitHub a top-level GitLab keyword is a name like any other.
    expect(mergeOwnJobs(GITHUB, "github", { variables: { "runs-on": "x" } })).toContain("  variables:\n");
  });

  test("an empty map, or none, leaves the file byte for byte", () => {
    expect(mergeOwnJobs(GITHUB, "github", {})).toBe(GITHUB);
    expect(mergeOwnJobs(GITLAB, "gitlab", undefined)).toBe(GITLAB);
  });
});

describe("readOwnJobsFile", () => {
  const dir = mkdtempSync(join(tmpdir(), "chant-own-jobs-"));

  test("reads a map of jobs", () => {
    writeFileSync(join(dir, "ok.yml"), "lint:\n  runs-on: x\n");
    expect(readOwnJobsFile(join(dir, "ok.yml"))).toEqual({ lint: { "runs-on": "x" } });
  });

  test("refuses a missing file, a list and an empty job", () => {
    expect(() => readOwnJobsFile(join(dir, "none.yml"), "none.yml")).toThrow(/none\.yml: no such file/);
    writeFileSync(join(dir, "list.yml"), "- a\n");
    expect(() => readOwnJobsFile(join(dir, "list.yml"), "list.yml")).toThrow(/must be a map of job name to job/);
    writeFileSync(join(dir, "empty.yml"), "lint: {}\n");
    expect(() => readOwnJobsFile(join(dir, "empty.yml"), "empty.yml")).toThrow(/empty\.yml\.lint must be a job/);
  });
});

describe("keepOwnJobs", () => {
  const own = ["  # The team's own check.", "  audit:", "    runs-on: ubuntu-latest", "    steps:", "      - run: npm audit   # as written"].join("\n");
  const previous = GITHUB.replace("  plan-note:", own + "\n  plan-note:");

  test("keeps a hand-added job as written, after chant's, and keeps it again the next time", () => {
    const first = keepOwnJobs(previous, GITHUB, "github");
    expect(first.kept).toEqual(["audit"]);
    expect(first.text).toBe(GITHUB + ["  " + OWN_JOBS_LINE, "  audit:", "    runs-on: ubuntu-latest", "    steps:", "      - run: npm audit   # as written", ""].join("\n"));
    expect(keepOwnJobs(first.text, GITHUB, "github").text).toBe(first.text);
  });

  test("drops a job that runs chant or the product's bin, and one the new file has", () => {
    const old = previous + ["  old-plan:", "    steps:", "      - run: npx --no-install plywood ci run plan", "  older:", "    steps:", "      - run: plywood components pr-plan", "  gone:", "    steps:", "      - run: chant lock"].join("\n") + "\n";
    expect(keepOwnJobs(old, GITHUB, "github", { bins: ["npx --no-install plywood"] }).kept).toEqual(["audit"]);
    // Without the bin, plywood's lines are the team's own.
    expect(keepOwnJobs(old, GITHUB, "github").kept).toEqual(["audit", "old-plan", "older"]);
  });

  test("on GitLab keeps top-level jobs and never a keyword", () => {
    const old = GITLAB + "cache:\n  key: x\nlint:\n  script:\n    - npm run lint\n";
    const kept = keepOwnJobs(old, GITLAB, "gitlab");
    expect(kept.kept).toEqual(["lint"]);
    // A job with no stage is in GitLab's `test`, which the file's own list has to name.
    expect(kept.text).toBe(GITLAB.replace("  - plan\n", "  - plan\n  - test\n") + `${OWN_JOBS_LINE}\nlint:\n  script:\n    - npm run lint\n`);
  });

  test("on GitLab keeps the include as written, and the stages the old file had", () => {
    const mine = "include:\n- local: waves.gitlab-ci.yml   # chant's\n- local: ci/scan.yml\n";
    const old = `${GITLAB.replace("  - plan\n", "  - scan\n  - plan\n  - waves\n")}${mine}audit:\n  stage: "late"  # last\n  script: [npm audit]\n`;
    const next = `# Generated\n${GITLAB}`;
    const first = keepOwnJobs(old, next, "gitlab");
    expect(first).toMatchObject({ kept: ["audit"], keys: ["include", "stages"] });
    expect(first.text.startsWith(`# Generated\n${mine}\nstages:\n  - scan\n  - plan\n  - waves\n  - late\nvariables:\n`)).toBe(true);
    expect(keepOwnJobs(first.text, next, "gitlab").text).toBe(first.text);
    // No include and no job of the person's: a stage chant dropped goes with it.
    expect(keepOwnJobs(GITLAB.replace("  - plan\n", "  - plan\n  - gone\n"), GITLAB, "gitlab")).toEqual({ text: GITLAB, kept: [], keys: [] });
  });

  test("mergeGitlabStages puts a stage before the one it came before, and the rest last", () => {
    expect(mergeGitlabStages(["plan", "notes"], ["a", "notes", "b", ".post", "b"])).toEqual(["plan", "a", "notes", "b"]);
    expect(mergeGitlabStages(["plan"], [])).toEqual(["plan"]);
  });

  test("no old file, or no own job in it, leaves the file byte for byte", () => {
    expect(keepOwnJobs(undefined, GITHUB, "github")).toEqual({ text: GITHUB, kept: [], keys: [] });
    expect(keepOwnJobs(GITHUB, GITHUB, "github")).toEqual({ text: GITHUB, kept: [], keys: [] });
  });

  test("a job counts as generated by its chant or bin line, not by a word in a path", () => {
    expect(isGeneratedJob("    - run: npm i @intentius/chant\n")).toBe(false);
    expect(isGeneratedJob('    - run: "chant components pr-plan"')).toBe(true);
    expect(isGeneratedJob("    - run: $(npm bin)/yodel plan", ["npx yodel"])).toBe(false);
    expect(isGeneratedJob("    - run: yodel plan", ["npx yodel"])).toBe(true);
  });
});

describe("gitlabRootFile", () => {
  const PATH = ".gitlab/plywood.yml";
  const CONTENT = `# ${GENERATED_MARKER}\n${GITLAB}`;
  const root = (previous?: string) => gitlabRootFile(previous, { path: PATH, content: CONTENT, product: "plywood", bins: ["npx --no-install plywood"] });

  test("with no root file writes one with the include, and then leaves it", () => {
    const first = root();
    expect(first).toMatchObject({ how: "new", kept: [] });
    expect(parseYAMLDocument(first.text)).toEqual({ include: [{ local: PATH }], stages: ["plan"] });
    expect(first.text).not.toContain(GENERATED_MARKER);
    expect(root(first.text)).toEqual({ text: first.text, how: "unchanged", kept: [] });
  });

  test("a root the product generated gives its jobs to the included file, and keeps the person's", () => {
    const old = `${CONTENT.replace("  - plan\n", "  - plan\n  - waves\n")}old-job:\n  script:\n    - npx --no-install plywood ci check\n# mine\nlint:\n  stage: late  # last\n  script: [npm run lint]\n`;
    const moved = root(old.replace("stages:\n", "include:\n- local: waves.gitlab-ci.yml   # chant's\n\nstages:\n"));
    expect(moved).toMatchObject({ how: "moved", kept: ["lint", "include:"] });
    expect(moved.text).toContain("- local: waves.gitlab-ci.yml   # chant's\n");
    expect(moved.text).toContain("lint:\n  stage: late  # last\n  script: [npm run lint]\n");
    expect(parseYAMLDocument(moved.text)).toEqual({ include: [{ local: PATH }, { local: "waves.gitlab-ci.yml" }], stages: ["plan", "waves", "late"], lint: { stage: "late", script: ["npm run lint"] } });
    expect(moved.notice).toBe(`plywood: the GitLab jobs are in ${PATH} now, and .gitlab-ci.yml includes it; .gitlab-ci.yml keeps your lint, include:. Commit both files`);
    expect(root(moved.text)).toEqual({ text: moved.text, how: "unchanged", kept: [] });
  });

  test("a generated root with nothing of a person's becomes the include alone", () => {
    expect(root(CONTENT)).toMatchObject({ text: root().text, how: "moved", kept: [] });
    // A product's own older first line marks its file too.
    const older = `# Written by plywood\n${GITLAB}`;
    expect(() => root(older)).toThrow(/a job named plan, as \.gitlab\/plywood\.yml does/);
    expect(gitlabRootFile(older, { path: PATH, content: CONTENT, product: "plywood", markers: ["Written by plywood"] }).how).toBe("moved");
  });

  test("a product that wrote the root with no marker says so, and its file is known by its jobs", () => {
    const before = (previous: string) => gitlabRootFile(previous, { path: PATH, content: CONTENT, product: "plywood", wroteRoot: true });
    const moved = before(`${GITLAB}lint:\n  script: [npm run lint]\n`);
    expect(moved).toMatchObject({ how: "moved", kept: ["lint"] });
    expect(parseYAMLDocument(moved.text)).toEqual({ include: [{ local: PATH }], stages: ["plan", "test"], lint: { script: ["npm run lint"] } });
    expect(before(moved.text).how).toBe("unchanged");
    // A person's job of the same name runs neither chant nor the bin.
    expect(() => before("plan:\n  script: [make plan]\n")).toThrow(/rename yours/);
    expect(before("lint:\n  script: [npm run lint]\n").how).toBe("included");
  });

  test("a person's root keeps every line and gains the include, however its own is written", () => {
    const mine = "# ours\nlint:\n  script: [npm run lint]\n";
    // The list it gains: the file's stages, and `test`, which GitLab gives a job that names none.
    const stages = root().text.slice(root().text.indexOf("# The stages")).replace("  - plan\n", "  - plan\n  - test\n");
    expect(root(mine)).toEqual({ text: `# ours\ninclude:\n  - local: ${PATH}\n\n${stages}\nlint:\n  script: [npm run lint]\n`, how: "included", kept: [] });
    expect(root(`include:\n- local: ci/a.yml # a\n${mine}`).text).toBe(`include:\n- local: ${PATH}\n- local: ci/a.yml # a\n\n${stages}${mine}`);
    for (const include of ["include: ci/a.yml\n", "include: [ci/a.yml]\n", "include:\n  local: ci/a.yml\n"]) {
      const r = root(`${include}${mine}`);
      const doc = parseYAMLDocument(r.text) as { include: unknown[] };
      expect(doc.include).toHaveLength(2);
      expect(doc.include[0]).toEqual({ local: PATH });
      expect(r.text.endsWith(mine)).toBe(true);
    }
    const had = root(`include: /${PATH}\n${mine}`);
    expect(had.text.startsWith(`include: /${PATH}\n\n${stages}`)).toBe(true);
    expect(root(had.text).how).toBe("unchanged");
  });

  // GitLab's rule: a `stages:` list is replaced, never merged. The root's wins, else the last include's that has one.
  const read = (files: Record<string, string>) => (text: string) => {
    const doc = parseYAMLDocument(text) as { stages?: string[]; include: { local: string }[] };
    const all: Record<string, string> = { ...files, [PATH]: CONTENT };
    return doc.stages ?? doc.include.map((i) => (parseYAMLDocument(all[i.local]!) as { stages?: string[] }).stages).filter(Boolean).at(-1);
  };
  const THEIRS = "stages: [lint]\nmine:\n  stage: lint\n  script: [x]\n";

  test("an include a person adds later, on either side, drops no stage of the file's", () => {
    const text = root().text;
    for (const later of [text.replace(`- local: ${PATH}\n`, `- local: ${PATH}\n  - local: ci/mine.yml\n`), text.replace("include:\n", "include:\n  - local: ci/mine.yml\n")]) {
      expect(read({ "ci/mine.yml": THEIRS })(later)).toContain("plan");
      // With the person's files to read, the next run names their stages too.
      const next = gitlabRootFile(later, { path: PATH, content: CONTENT, product: "plywood", read: (p) => (p === "ci/mine.yml" ? THEIRS : undefined) });
      expect(next.how).toBe("included");
      expect(read({ "ci/mine.yml": THEIRS })(next.text)).toEqual(["plan", "lint"]);
      expect(gitlabRootFile(next.text, { path: PATH, content: CONTENT, product: "plywood", read: () => THEIRS }).text).toBe(next.text);
    }
  });

  test("the stages the root names are those of every include it can read, nested ones too, and of its jobs", () => {
    const files: Record<string, string> = { "ci/a.yml": "include: ci/b.yml\n", "ci/b.yml": THEIRS };
    const r = gitlabRootFile("include:\n  - local: ci/a.yml\nunit:\n  script: [x]\n.base:\n  stage: deploy\n", { path: PATH, content: CONTENT, product: "plywood", read: (p) => files[p] });
    expect((parseYAMLDocument(r.text) as { stages: string[] }).stages).toEqual(["plan", "lint", "test", "deploy"]);
  });

  test("a root that has the include and no stages gets them, and a stage the file gains is added to the list", () => {
    const had = `include:\n  - local: ${PATH}\n`;
    const first = root(had);
    expect(first.how).toBe("included");
    expect(parseYAMLDocument(first.text)).toEqual({ include: [{ local: PATH }], stages: ["plan"] });
    const mine = first.text.replace("  - plan\n", "  - plan\n  - mine\n");
    const more = gitlabRootFile(mine, { path: PATH, content: CONTENT.replace("  - plan\n", "  - plan\n  - apply\n"), product: "plywood" });
    expect((parseYAMLDocument(more.text) as { stages: string[] }).stages).toEqual(["plan", "mine", "apply"]);
    expect(more.text.match(/^stages:/gm)).toHaveLength(1);
  });

  test("a list this wrote follows the file when its stages change order, and keeps the person's stage in place", () => {
    const run = (previous: string | undefined, stages: string[]) =>
      gitlabRootFile(previous, { path: PATH, content: `stages:\n${stages.map((s) => `  - ${s}\n`).join("")}${stages.map((s) => `${s}-job:\n  stage: ${s}\n  script: [npx plywood ci check]\n`).join("")}`, product: "plywood" });
    const first = run(undefined, ["check", "plan", "apply"]).text;
    const mine = first.replace("  - plan\n", "  - plan\n  - mine\n");
    const next = run(mine, ["plan", "check", "apply"]);
    expect((parseYAMLDocument(next.text) as { stages: string[] }).stages).toEqual(["plan", "check", "mine", "apply"]);
    expect(run(next.text, ["plan", "check", "apply"])).toEqual({ text: next.text, how: "unchanged", kept: [] });
    // A person's own list, under no such comment, is theirs to change.
    expect(() => run("stages: [check, plan, apply]\n", ["plan", "check", "apply"])).toThrow(/add plan, check, apply to them, in that order/);
  });

  describe("with the stages left to the included file, and the product's own first lines", () => {
    const TG = ".gitlab/terragucci.yml";
    const MARK = "# Written by terragucci init";
    const content = `${MARK}\nstages:\n  - build\n  - test\n  - check\n  - plan\n  - apply\n  - deploy\n${["check", "plan", "apply"].map((s) => `${s}:\n  stage: ${s}\n  script: [terragucci ${s}]\n`).join("")}`;
    const head = ["# terragucci's jobs are in .gitlab/terragucci.yml, which terragucci init writes", "# and this file includes. Add your own jobs here; init keeps them."];
    const tg = (previous?: string) => gitlabRootFile(previous, { path: TG, content, product: "terragucci", bins: ["terragucci"], markers: [MARK], head, stages: "included" });
    const whole = `${head.join("\n")}\ninclude:\n  - local: ${TG}\n`;

    test("a new root, an empty one and one the product wrote whole are the lines and the include", () => {
      for (const before of [undefined, "", `${MARK}\nstages: [check]\n`]) expect(tg(before).text).toBe(whole);
      expect(tg(whole)).toEqual({ text: whole, how: "unchanged", kept: [] });
    });

    test("a person's root gains the include and nothing else", () => {
      expect(tg("# ours\n---\nvariables:\n  A: b\n\nunit:\n  script: [echo]\n").text).toBe(`# ours\n---\ninclude:\n  - local: ${TG}\n\nvariables:\n  A: b\n\nunit:\n  script: [echo]\n`);
      const list = "include:\n    - template: Security/SAST.gitlab-ci.yml\n    - project: a/b\n      file: x.yml\nunit:\n  script: [echo]\n";
      expect(tg(list).text).toBe(`include:\n    - local: ${TG}\n${list.slice("include:\n".length)}`);
      for (const include of ["include: other.yml\n", "include: [other.yml]\n"]) expect(parseYAMLDocument(tg(include).text)).toEqual({ include: [{ local: TG }, "other.yml"] });
      for (const has of [`include: ${TG}\n`, `include:\n  - /${TG}\n`, `include:\n  local: ${TG}\n`, `include:\n  - local: ./${TG}\n  - template: x.yml\n`]) expect(tg(has)).toEqual({ text: has, how: "unchanged", kept: [] });
    });

    test("stages of the person's own still have to list the file's in order", () => {
      expect(tg("stages: [lint, check, plan, apply, ship]\n").text).toBe(`include:\n  - local: ${TG}\n\nstages: [lint, check, plan, apply, ship]\n`);
      expect(() => tg("stages: [plan, check, apply]\n")).toThrow(/add check, plan, apply to them, in that order/);
    });
  });

  test("a file with no stages of its own gets no list in the root", () => {
    const content = "job:\n  script: [npx plywood ci check]\n";
    expect(parseYAMLDocument(gitlabRootFile(undefined, { path: PATH, content, product: "plywood" }).text)).toEqual({ include: [{ local: PATH }] });
  });

  test("a person's root with a job of the same name, or stages without the file's, is refused with what to change", () => {
    expect(() => root("plan:\n  script: [make plan]\n")).toThrow(/rename yours/);
    expect(() => root("stages: [lint]\nlint:\n  stage: lint\n  script: [x]\n")).toThrow(/add plan to them/);
    expect(root("stages: [lint, plan]\nlint:\n  stage: lint\n  script: [x]\n").how).toBe("included");
    expect(() => root("- a\n")).toThrow(/not a map of jobs/);
  });
});

test("the ci-product entry carries both, and OWN_JOBS_FLOOR marks them", () => {
  expect(ciProduct.OWN_JOBS_FLOOR).toBe("0.124.77");
  expect(typeof ciProduct.mergeOwnJobs).toBe("function");
  expect(typeof ciProduct.keepOwnJobs).toBe("function");
});
