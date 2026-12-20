import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { auditCommand, readEnabledSets, unknownConfiguredPresets } from "./audit";
import { auditFiles } from "../../audit/core";
import { loadAuditPlugins } from "../../audit/discover";
import type { PostSynthCheck } from "../../lint/post-synth";

/**
 * #5679: a rule-set check (`auditOptIn`, `ruleSet`) runs in `chant audit` when
 * the project's `lint.presets.<lexicon>` names its set, alone or joined with
 * `+`. TF200 is the terraform `aws` set's public RDS rule.
 */
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let plugins: Awaited<ReturnType<typeof loadAuditPlugins>>;
beforeAll(async () => {
  plugins = await loadAuditPlugins();
}, 120_000);

function project(config?: object): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-5679-"));
  dirs.push(dir);
  writeFileSync(join(dir, "main.tf"), 'resource "aws_db_instance" "db" {\n  engine = "postgres"\n  publicly_accessible = true\n}\n');
  if (config) writeFileSync(join(dir, "chant.config.json"), JSON.stringify(config));
  return dir;
}

async function ids(dir: string): Promise<string[]> {
  const r = await auditCommand({ path: dir, format: "json", now: "2026-12-20T00:00:00.000Z", toolVersion: "0.0.0", plugins });
  return r.findings.map((f) => f.checkId);
}

describe("chant audit and a rule-set check (TF200)", () => {
  test("is not reported by default", async () => {
    expect(await ids(project())).not.toContain("TF200");
  });

  test("is reported when lint.presets.terraform names its set", async () => {
    expect(await ids(project({ lint: { presets: { terraform: "aws" } } }))).toContain("TF200");
    expect(await ids(project({ lint: { presets: { terraform: "gcp+aws" } } }))).toContain("TF200");
  });

  test("is not reported for another set, or another lexicon's preset", async () => {
    expect(await ids(project({ lint: { presets: { terraform: "gcp" } } }))).not.toContain("TF200");
    expect(await ids(project({ lint: { presets: { aws: "aws" } } }))).not.toContain("TF200");
  });
});

describe("readEnabledSets and the audit filter", () => {
  test("splits each lexicon's preset on +, and tolerates no config", () => {
    const sets = readEnabledSets(project({ lint: { presets: { terraform: "recommended + aws", gcp: "all" } } }));
    expect([...sets.get("terraform")!].sort()).toEqual(["aws", "recommended"]);
    expect([...sets.get("gcp")!]).toEqual(["all"]);
    expect(readEnabledSets(project()).size).toBe(0);
  });

  test("a set check runs only for its own lexicon's enabled set", async () => {
    const check: PostSynthCheck = {
      id: "SET001",
      description: "set",
      auditOptIn: true,
      ruleSet: "aws",
      check: () => [{ checkId: "SET001", severity: "warning", message: "hit" }],
    };
    const input = [{ path: "main.tf", content: "x", lexicon: "terraform" }];
    const run = (enabledSets?: ReadonlyMap<string, ReadonlySet<string>>) =>
      auditFiles(input, { checksProvider: async () => [check], enabledSets });
    expect(await run()).toEqual([]);
    expect(await run(new Map([["terraform", new Set(["gcp"])]]))).toEqual([]);
    expect(await run(new Map([["github", new Set(["aws"])]]))).toEqual([]);
    expect((await run(new Map([["terraform", new Set(["aws"])]]))).map((f) => f.checkId)).toEqual(["SET001"]);
  });
});

describe("an unknown lint.presets name stops chant audit", () => {
  const run = (dir: string) => auditCommand({ path: dir, format: "json", now: "2026-12-20T00:00:00.000Z", toolVersion: "0.0.0", plugins });

  test("a single unknown name, naming it, the lexicon and the lexicon's presets", async () => {
    const r = await run(project({ lint: { presets: { terraform: "typo" } } }));
    expect(r.success).toBe(false);
    expect(r.exitCode).toBe(1);
    expect(r.findings).toEqual([]);
    expect(r.error).toContain('unknown preset "typo" for lexicon "terraform"');
    expect(r.error).toContain("recommended, all, aws, azure, gcp, checkov");
  });

  test("an unknown part of a union", async () => {
    const r = await run(project({ lint: { presets: { terraform: "aws+typo" } } }));
    expect(r.success).toBe(false);
    expect(r.error).toContain('unknown preset "typo"');
  });

  test("a known union still runs and reports", async () => {
    const r = await run(project({ lint: { presets: { terraform: "recommended+aws" } } }));
    expect(r.error).toBeUndefined();
    expect(r.findings.map((f) => f.checkId)).toContain("TF200");
  });

  test("a lexicon with no presets, or one that is not loaded, is not checked", () => {
    const dir = project({ lint: { presets: { sql: "typo", nosuch: "typo" } } });
    expect(unknownConfiguredPresets(dir, plugins)).toBeUndefined();
  });
});
