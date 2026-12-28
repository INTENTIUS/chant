/**
 * What the `lint/browser` tests share: the audit bundled and evaluated as a
 * page with a strict content security policy runs it, and `chant audit` on the
 * same folder on disk.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadHcl2json } from "@intentius/chant/terraform/hcl2json";
import type * as AuditEntry from "../packages/core/src/audit/browser";
import type { AuditFolderOptions, AuditLexicon, AuditReport } from "../packages/core/src/audit/browser";
import { resolveAuditCatalog } from "../packages/core/src/audit/catalog";
import { AUDIT_LEXICONS, classifyFiles, loadAuditPlugins, walkCandidates, type DetectPlugin } from "../packages/core/src/audit/discover";
import { resolveRulePreset } from "../packages/core/src/audit/pull-request-preset";
import { buildReportModel } from "../packages/core/src/audit/report-model";
import { auditCommand } from "../packages/core/src/cli/commands/audit";
import { cleanScratch, git, repo, REPO } from "../packages/core/src/workspace/__fixtures__/contract-repo";
import { bundleForPage, type BrowserBundle } from "./browser-project-harness";

export { cleanScratch, git, repo, REPO, scratchDir, writeFiles } from "../packages/core/src/workspace/__fixtures__/contract-repo";

export const NOW = "2026-01-02T03:04:05.000Z";
const ORIGIN = "https://example.com/acme/estate.git";

export interface AuditPage {
  bundle: BrowserBundle;
  audit: typeof AuditEntry;
  /** Each covered lexicon's value, by lexicon name. */
  lexicons: Record<string, AuditLexicon>;
}

/** The audit entry with the lexicons' `lint/browser` entries, evaluated with no Node global and no way to compile text. */
export async function auditPage(lexicons: readonly string[]): Promise<AuditPage> {
  const bundle = await bundleForPage(
    [
      `export * as audit from "@intentius/chant/audit/browser";`,
      ...lexicons.map((l, i) => `import { ${l}AuditLexicon as l${i} } from "@intentius/chant-lexicon-${l}/lint/browser";`),
      `export const lexicons = { ${lexicons.map((l, i) => `${JSON.stringify(l)}: l${i}`).join(", ")} };`,
    ].join("\n"),
    { minify: true },
  );
  if (bundle.node.length > 0) return { bundle, audit: {} as typeof AuditEntry, lexicons: {} };
  // As a policy without 'unsafe-eval': `eval` and the Function constructor throw.
  const context = vm.createContext({ TextEncoder, TextDecoder, URL, URLSearchParams, structuredClone, btoa, atob, console }, { codeGeneration: { strings: false, wasm: false } });
  vm.runInContext(bundle.text, context);
  return { bundle, ...(context as { page: Omit<AuditPage, "bundle"> }).page };
}

/** What a bundle must not hold. `new Function(` and `eval(` are looked for in the text; {@link auditPage} makes them throw. */
export function bundleFaults(bundle: BrowserBundle): string[] {
  return [
    ...bundle.node,
    ...(/\bnew\s+Function\s*\(/.test(bundle.text) ? ["new Function("] : []),
    ...(/(?<![.\w])eval\s*\(/.test(bundle.text) ? ["eval("] : []),
  ];
}

/** Every text file under `dir`, `.git/config` with it, by absolute path: what a folder picked in a page holds. */
export function pickedFolder(dir: string, out: Record<string, string> = {}): Record<string, string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === ".git") {
      if (statSync(path).isDirectory()) out[join(path, "config")] = readFileSync(join(path, "config"), "utf-8");
    } else if (statSync(path).isDirectory()) pickedFolder(path, out);
    else out[path] = readFileSync(path, "utf-8");
  }
  return out;
}

/** The files under a directory of this repository, by path below `at`. */
export function fixtureFiles(dir: string, at = "", keep: (path: string) => boolean = () => true): Record<string, string> {
  const root = join(REPO, dir);
  return Object.fromEntries(
    Object.entries(pickedFolder(root))
      .map(([path, text]) => [path.slice(root.length + 1), text] as const)
      .filter(([path]) => keep(path) && !path.endsWith(".ts"))
      .map(([path, text]) => [at ? `${at}/${path}` : path, text]),
  );
}

/** A checkout holding `files`, with an `origin` remote. */
export function checkout(files: Record<string, string>): string {
  const root = repo(files);
  git(root, "remote", "add", "origin", ORIGIN);
  return root;
}

export type AuditOptions = Pick<AuditFolderOptions, "preset" | "exclude" | "tier" | "maxFiles" | "secretsScan" | "optIn" | "ruleSets">;

/** The report `chant audit <root> --format json` prints, and the diffs its Markdown and HTML reports print. */
export async function commandReport(root: string, options: AuditOptions = {}): Promise<AuditReport> {
  const { optIn: _o, ruleSets: _r, preset, ...rest } = options;
  const run = await auditCommand({ path: root, format: "json", now: NOW, toolVersion: "1.2.3", ...rest, exclude: rest.exclude && [...rest.exclude], ...(preset ? { preset: resolveRulePreset(preset)! } : {}) });
  if (run.error) throw new Error(run.error);
  const report = JSON.parse(run.output) as AuditReport;
  const catalog = await resolveAuditCatalog([...new Set(run.findings.map((f) => f.lexicon))]);
  const { files } = walkCandidates(root, { maxFiles: options.maxFiles });
  const inputs = classifyFiles(files, await loadAuditPlugins(AUDIT_LEXICONS), { baseDir: root }).filter((i) => run.scanned.includes(i.path));
  const { quickWins } = buildReportModel(run.findings, { files: inputs.map(({ path, content }) => ({ path, content })), catalog });
  return { ...report, quickWins: JSON.parse(JSON.stringify(quickWins)) as AuditReport["quickWins"] };
}

/** The same report from the page, over the same files in memory. */
export async function pageReport(page: AuditPage, root: string, options: AuditOptions & { lexicons?: readonly string[]; hcl2json?: boolean } = {}): Promise<AuditReport> {
  const { lexicons = Object.keys(page.lexicons), hcl2json = lexicons.includes("terraform"), ...rest } = options;
  const report = await page.audit.auditFolder({
    fs: page.audit.memoryFs(pickedFolder(root)),
    root,
    lexicons: lexicons.map((l) => page.lexicons[l]!),
    ...(hcl2json ? { hcl2json: await loadHcl2json() } : {}),
    now: NOW,
    toolVersion: "1.2.3",
    ...rest,
  });
  return JSON.parse(JSON.stringify(report)) as AuditReport;
}

export const ruleIds = (report: AuditReport): string[] => [...new Set(report.findings.map((f) => f.checkId))].sort();

/** The lexicons `chant audit` checks files with. */
export const COVERED = ["aws", "k8s", "terraform", "helm", "docker", "github", "gitlab", "azure", "gcp", "forgejo", "fountain", "pulumi"] as const;

export interface LexiconAuditSuite {
  lexicon: (typeof COVERED)[number];
  /** The folder to audit, by relative path. */
  files: () => Record<string, string>;
  /** Rules that must be among the lexicon's findings, so an equal pair of empty reports does not pass. */
  finds: readonly string[];
}

/**
 * The tests each covered lexicon's `lint/browser.test.ts` runs: its entry
 * bundles clean, and over `files` a page gives the report `chant audit` gives.
 * The command runs every lexicon, so the page is handed them all.
 */
export function describeLexiconAudit(suite: LexiconAuditSuite): void {
  describe(`${suite.lexicon} lint/browser`, () => {
    let own: AuditPage;
    let page: AuditPage;
    let command: AuditReport;
    let inPage: AuditReport;
    beforeAll(async () => {
      const root = checkout(suite.files());
      [own, page] = await Promise.all([auditPage([suite.lexicon]), auditPage(COVERED)]);
      command = await commandReport(root);
      inPage = await pageReport(page, root);
    }, 120_000);
    afterAll(cleanScratch);

    test("bundles for a browser with no Node built-in and nothing that compiles text", () => {
      expect(bundleFaults(own.bundle)).toEqual([]);
      expect(own.lexicons[suite.lexicon]!.name).toBe(suite.lexicon);
    });

    test("gives the plugin's checks", async () => {
      const [plugin] = (await loadAuditPlugins([suite.lexicon])) as Array<DetectPlugin & { postSynthChecks(): Array<{ id: string }> }>;
      expect(own.lexicons[suite.lexicon]!.postSynthChecks().map((c) => c.id)).toEqual(plugin!.postSynthChecks().map((c) => c.id));
      expect(own.lexicons[suite.lexicon]!.lintPresets?.()).toEqual(plugin!.lintPresets?.());
    });

    test("reports what `chant audit` reports, with every rule run", () => {
      expect(inPage).toEqual(command);
      expect(inPage.skipped).toBeUndefined();
      expect(ruleIds(inPage)).toEqual(expect.arrayContaining([...suite.finds]));
    });
  });
}
