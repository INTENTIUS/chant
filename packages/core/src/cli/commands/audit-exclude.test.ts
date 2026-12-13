import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { auditCommand, printAuditResult, type AuditCommandOptions } from "./audit";
import { loadAuditPlugins, walkCandidates } from "../../audit/discover";
import { compileExclude, normalizeExcludeGlob } from "../../audit/exclude";
import { parseArgs } from "../parse-args";
import { CHANT_EXIT } from "../../exit-codes";

/**
 * `chant audit --exclude <glob>`: files a glob matches are never read by any
 * audit, and every report format says how many were left out.
 */

const NOW = "2026-12-12T00:00:00.000Z";
const dirs: string[] = [];
const AWS_KEY = "AKIA" + "ABCDEFGHIJKLMNOP";
const WRITE_ALL = "on: push\npermissions: write-all\njobs:\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo hi\n";

function tmpRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-exclude-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

let plugins: Awaited<ReturnType<typeof loadAuditPlugins>>;
beforeAll(async () => {
  plugins = await loadAuditPlugins();
}, 120_000);

function audit(path: string, extra: Partial<AuditCommandOptions> = {}) {
  return auditCommand({ path, format: "json", now: NOW, toolVersion: "0.0.0", plugins, ...extra });
}

/** A repo with working files under `work/` and `cache/`, a real CI finding, and a state file. */
function repo(): string {
  const dir = tmpRepo();
  mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
  writeFileSync(join(dir, ".github", "workflows", "ci.yml"), WRITE_ALL);
  mkdirSync(join(dir, "work", "deep"), { recursive: true });
  writeFileSync(join(dir, "work", "a.report.json"), JSON.stringify({ key: AWS_KEY }));
  writeFileSync(join(dir, "work", "deep", "b.json"), JSON.stringify({ key: AWS_KEY }));
  mkdirSync(join(dir, "cache"), { recursive: true });
  writeFileSync(join(dir, "cache", "plan.json"), JSON.stringify({ key: AWS_KEY }));
  writeFileSync(join(dir, "cache", "wrangler.toml"), 'name = "w"\n');
  writeFileSync(join(dir, "top.json"), JSON.stringify({ key: AWS_KEY }));
  writeFileSync(join(dir, "terraform.tfstate"), "{}");
  return dir;
}

const filesOf = (r: Awaited<ReturnType<typeof auditCommand>>) => [...new Set(r.findings.map((f) => f.file))].sort();

describe("excluded files produce no findings from any scanner", () => {
  test("no exclude: everything is audited and no field is written", async () => {
    const r = await audit(repo());
    expect(filesOf(r)).toEqual([".github/workflows/ci.yml", "cache/plan.json", "terraform.tfstate", "top.json", "work/a.report.json", "work/deep/b.json"]);
    expect(JSON.parse(r.output)).not.toHaveProperty("excluded");
  });

  test("a directory named, a `/**` glob and a `**` glob all leave files out; the walk never reads them", async () => {
    const dir = repo();
    const r = await audit(dir, { exclude: ["work", "cache/**", "**/*.nothing"] });
    expect(r.success).toBe(true);
    expect(filesOf(r)).toEqual([".github/workflows/ci.yml", "terraform.tfstate", "top.json"]);
    const walk = walkCandidates(dir, { exclude: ["work", "cache/**"] });
    expect(walk.files.map((f) => f.path).sort()).toEqual([".github/workflows/ci.yml", "terraform.tfstate", "top.json"]);
    expect(walk.excluded).toEqual({ patterns: ["work", "cache/**"], count: 4 });
  });

  test("a glob matches the repo-relative path, so a slash-free glob matches the top only", async () => {
    const dir = repo();
    const r = await audit(dir, { exclude: ["*.json"] });
    expect(filesOf(r)).not.toContain("top.json");
    expect(filesOf(r)).toContain("work/deep/b.json");
    const deep = await audit(dir, { exclude: ["**/*.json"] });
    expect(filesOf(deep)).not.toContain("work/deep/b.json");
  });
});

describe("the count is reported in every format", () => {
  test("JSON carries excluded with the globs and the count", async () => {
    const r = await audit(repo(), { exclude: ["work/**"] });
    expect(JSON.parse(r.output).excluded).toEqual({ patterns: ["work/**"], count: 2 });
    expect(JSON.parse(r.output).schemaVersion).toBe("1.0");
  });

  test.each(["stylish", "markdown", "html"] as const)("%s says it once", async (format) => {
    const r = await audit(repo(), { exclude: ["work/**"], format });
    const hits = r.output.split("2 files excluded by --exclude (work/**).").length - 1;
    expect(hits).toBe(1);
  });

  test("HTML's embedded JSON carries the field", async () => {
    const r = await audit(repo(), { exclude: ["work/**"], format: "html" });
    expect(r.output).toContain('"excluded":{"patterns":["work/**"],"count":2}');
  });

  test("SARIF has no slot for it, so it goes to stderr", async () => {
    const r = await audit(repo(), { exclude: ["work/**"], format: "sarif" });
    const err: string[] = [];
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation((s: string) => void err.push(s));
    printAuditResult(r);
    expect(err.join("\n")).toContain("2 files excluded by --exclude (work/**).");
  });

  test("one file reads as singular", async () => {
    const r = await audit(repo(), { exclude: ["top.json"], format: "stylish" });
    expect(r.output).toContain("1 file excluded by --exclude (top.json).");
  });
});

describe("globs that match nothing, and bad ones", () => {
  test("a glob that matches nothing is not an error and says 0", async () => {
    const r = await audit(repo(), { exclude: ["nope/**"], format: "stylish" });
    expect(r.success).toBe(true);
    expect(r.output).toContain("0 files excluded by --exclude (nope/**).");
  });

  test.each(["", "   ", "/abs/**", "../up/**", "a/../../b", "src/[abc", "x/{a,b", "."])("invalid glob %j is a usage error", async (glob) => {
    const r = await audit(repo(), { exclude: [glob] });
    expect(r.success).toBe(false);
    expect(r.exitCode).toBe(CHANT_EXIT.failed);
    expect(r.error).toContain("--exclude");
  });

  test("a repository URL is refused, like --max-files", async () => {
    const r = await audit("https://github.com/o/r", { exclude: ["work/**"] });
    expect(r.success).toBe(false);
    expect(r.exitCode).toBe(CHANT_EXIT.failed);
    expect(r.error).toContain("applies to a local path");
  });

  test("globs normalize: ./ and a trailing slash are dropped", () => {
    expect(normalizeExcludeGlob("./work/")).toEqual({ glob: "work" });
    expect(compileExclude("/r", ["work"])("/r/work/a/b.json")).toBe(true);
    expect(compileExclude("/r", ["work"])("/r/other/work.json")).toBe(false);
    expect(compileExclude("/r", ["work"])("/elsewhere/work/a")).toBe(false);
  });
});

describe("excludes do not hide committed state", () => {
  test("terraform.tfstate still reports unless a glob matches it", async () => {
    const dir = repo();
    const kept = await audit(dir, { exclude: ["work/**", "cache/**"] });
    expect(kept.findings.some((f) => f.checkId === "TF023" && f.file === "terraform.tfstate")).toBe(true);
    const hidden = await audit(dir, { exclude: ["terraform.tfstate"] });
    expect(hidden.findings.some((f) => f.checkId === "TF023")).toBe(false);
    expect(JSON.parse(hidden.output).excluded.count).toBe(1);
  });

  test("an excluded .terraform directory is counted and left out", () => {
    const dir = repo();
    mkdirSync(join(dir, ".terraform"));
    expect(walkCandidates(dir).files.map((f) => f.path)).toContain(".terraform");
    const walk = walkCandidates(dir, { exclude: [".terraform"] });
    expect(walk.files.map((f) => f.path)).not.toContain(".terraform");
    expect(walk.excluded?.count).toBe(1);
  });
});

describe("the flag parses, repeats and carries to workspace members", () => {
  test("--exclude repeats and is required to have a value", () => {
    expect(parseArgs(["audit", ".", "--exclude", "a/**", "--exclude", "b"]).exclude).toEqual(["a/**", "b"]);
    expect(() => parseArgs(["audit", ".", "--exclude"])).toThrow("--exclude needs a glob");
  });
});
