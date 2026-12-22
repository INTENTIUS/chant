/**
 * `@intentius/chant/audit/browser`: `chant audit <dir>` with no Node import,
 * for a page that audits a folder a person picked.
 *
 * {@link auditFolder} gives the report `chant audit <dir> --format json`
 * prints, from the functions the command runs: the discovery walk and the
 * classifier (`./discover-core.ts`), the lexicons' checks (`./audit-files.ts`),
 * the scans no lexicon owns, the tier, preset and identity rules (`./run.ts`)
 * and the report (`./report-model.ts`). Core imports no lexicon: the caller
 * passes each one's {@link AuditLexicon}, its `./lint/browser` export.
 * {@link lintEntities} runs the same checks over the entities a chant project
 * builds, for a graph's `meta.lint`.
 *
 * The report has one field more than the command's JSON: `quickWins`, the fix
 * diffs per file, which the command prints in its Markdown and HTML reports.
 *
 * ## What the command does that is not done here, and why
 *
 * - A repository URL as the target. Its files come from the host's API.
 * - Resolving an action's ref to a commit SHA, or an image's tag to a digest.
 *   Both ask the network. The command does it for a URL target only, so the
 *   diffs are the ones it prints for a directory: a finding whose fix needs a
 *   SHA or a digest is in its file's `needsInput`.
 * - Asking git which files are ignored. The folder's `.gitignore` files are
 *   read instead: a tracked file a pattern matches is left out here and
 *   audited by the command, and `.git/info/exclude` and a person's global
 *   excludes are not read.
 * - Reading a `chant.config.ts` for `lint.rules` and `lint.presets`. That needs
 *   the TypeScript compiler. `optIn` and `ruleSets` say it instead. A
 *   `chant.config.json` is read, here as there.
 * - The notice about lexicons a config declares by path, and the install line
 *   for a lexicon that is missing. Files that want a lexicon the caller did not
 *   pass are in `unclaimed`.
 * - The text, SARIF, Markdown and HTML formats, `--output`, and the exit code.
 *   `renderMarkdown` and `renderHtml` (`./report.ts`, `./report-html.ts`) have
 *   no Node import either.
 * - `chant audit --agents`, which reads the machine's agent configuration.
 *
 * The command never writes a fix to disk, so nothing is missing there.
 *
 * ## Rules that do not run
 *
 * A check that needs something a page has not got does not pass in silence: it
 * is in the report's `skipped`, with `reason: "rules-not-run"`, the ids, what
 * they need and the inputs they were not run on. The lexicons' packaged schemas
 * come with their {@link AuditLexicon}, so the checks that read them run.
 *
 * ## Where a read differs
 *
 * - A path is POSIX, and a file is text. One that is not UTF-8 is read as the
 *   replacement characters it decoded to, as the command reads it.
 * - The size limit on a file counts the characters it holds, not its bytes.
 * - A workspace declaration is checked against its schema but not against the
 *   rules of its `ci` and `identity.gates` blocks. A declaration that fails
 *   only those moves its members out of the audit here, and not there.
 *
 * Nothing here compiles code from text, so a page whose content security policy
 * has no `'unsafe-eval'` can run it. `./browser.test.ts` holds that, and
 * `test/audit-browser.e2e.test.ts` holds the reports equal to the command's.
 */

import { serializeEntities } from "../build-serialize";
import { ignoredBelow } from "../browser-project/source-files";
import { isChildProject } from "../child-project";
import type { Declarable } from "../declarable";
import { isLintOnlyFragmentText } from "../discovery/config-fragment";
import { searchProjectConfig, type ProjectConfigSearch } from "../discovery/project-config";
import { partsBelow, walkTree, type WalkEntry, type WalkOptions } from "../discovery/walk-tree";
import { graphLintReport, type GraphLintReport } from "../graph-lint";
import type { AuditEntitiesInput } from "../lexicon";
import { lintSectionOf } from "../lint/config-shape";
import { lexiconLintDiagnostics, type CheckedLexicon } from "../lint/lexicon-lint";
import type { PostSynthCheck } from "../lint/post-synth";
import strictPreset from "../lint/presets/strict.json" with { type: "json" };
import type { LintDiagnostic, RuleConfig } from "../lint/rule";
import { isNodeUnavailable } from "../node-builtin";
import type { OwnershipMarker } from "../ownership";
import { providePackagedJson } from "../packaged-json";
import { dirname, join, resolve } from "../posix-path";
import { treeOf, type ReadOnlyFs } from "../read-host";
import { checkoutIn, type RepoTree } from "../repo-path";
import type { Serializer } from "../serializer";
import type { Hcl2Json } from "../terraform/hcl2json";
import { DECLARATION_FILES, readDeclarationWith, resolveGroups, rootExclusions, type DeclarationValidate } from "../workspace/declaration-core";
import { validateDeclaration } from "../workspace/schema-validators.data";
import { auditFilesWith, checkLexicons, checksOf, type AuditSkip } from "./audit-files";
import { catalogLexicons, mergeAuditCatalogs, type RuleMeta } from "./catalog-core";
import { MAX_FILE_BYTES, walkCandidatesWith, type CandidateHost } from "./discover-core";
import { parseExcludeGlobs } from "./exclude";
import { resolveRulePreset, rulePresetNames } from "./pull-request-preset";
import { buildReportJson, buildReportModel, type AuditReportJson, type QuickWinFile } from "./report-model";
import { enabledRulesOf, enabledSetsOf, resolveSecretsOptions, scanFiles, selectFindings, unknownPresetsOf, walkTruncation } from "./run";
import { parseSecretsConfig, type SecretsScanOptions } from "./secrets";

export { memoryFs, type ReadOnlyFs } from "../read-host";
export { describeSkip, type AuditParserSkip, type AuditRulesSkip, type AuditSkip } from "./audit-files";
export type { GraphLintFinding, GraphLintReport } from "../graph-lint";
export type { Hcl2Json } from "../terraform/hcl2json";
export type { QuickWinFile, SerializedFinding } from "./report-model";

/** What a lexicon's `auditEntities` reads through, besides the text it is given. */
export interface AuditEntitiesHost {
  fs: ReadOnlyFs;
  /** The HCL parser, when the caller gave one. */
  hcl2json?: Hcl2Json;
}

/**
 * What an audit takes from a lexicon, as data and pure functions: each covered
 * lexicon's `./lint/browser` module exports one. Named and shaped as the
 * plugin's members of the same names.
 */
export interface AuditLexicon {
  name: string;
  /** Whether a parsed file is this lexicon's. Absent for one told by its files' paths. */
  detectTemplate?: (data: unknown) => boolean;
  postSynthChecks(): PostSynthCheck[];
  auditCatalog?(): Record<string, RuleMeta>;
  lintPresets?(): Record<string, string[]>;
  /** The files' text as the entities the checks read. An error with a string `parserPackage` says the parser is missing. */
  auditEntities?(content: string, input: AuditEntitiesInput, host: AuditEntitiesHost): Map<string, Declarable> | Promise<Map<string, Declarable>>;
  /** For {@link lintEntities}: the checks read what it writes. */
  serializer?: Serializer;
  /** The JSON files its checks read from their package, by the name `../packaged-json.ts` knows them by. */
  packagedJson?: Readonly<Record<string, unknown>>;
}

export interface AuditFolderOptions {
  /** The folder, read-only. */
  fs: ReadOnlyFs;
  /** Absolute POSIX path of the directory to audit in `fs`. */
  root: string;
  /** Forgejo's workflows are checked with github's rules too, so it needs both. */
  lexicons: readonly AuditLexicon[];
  /** `@cdktn/hcl2json`'s parser, for the terraform lexicon. Without it terraform's files are in `skipped`. */
  hcl2json?: Hcl2Json;
  /** `--preset`: a named rule set and severity floor (`pull-request`). */
  preset?: string;
  /** Rule sets to turn on, as a config's `lint.presets` does: `["aws"]` for every lexicon that has the set. */
  ruleSets?: readonly string[];
  /** `--exclude`: globs of paths to leave out, relative to `root`. */
  exclude?: readonly string[];
  /** Ids of opt-in rules to run, as a config's `lint.rules` does. */
  optIn?: readonly string[];
  /** `--tier`. Default `all`. */
  tier?: "merge-worthy" | "all";
  /** `--baseline`: identities of the base's findings, left out under a `preset`. */
  baseline?: ReadonlySet<string>;
  /** `--max-files`. Default 1000. */
  maxFiles?: number;
  /** The secrets scan's settings, over the folder's `.chant-audit.json`. */
  secretsScan?: SecretsScanOptions;
  /**
   * The checkout `root` is in: its root, and its `origin` remote's URL if it
   * has one. Read from `.git/config` when `fs` holds it. Without either, a rule
   * that must tell this repository from another does not run (ARGO005).
   */
  checkout?: RepoTree;
  /** The report's `generatedAt`, ISO. Default now. */
  now?: string;
  /** The chant version the report names. Default `0.0.0`. */
  toolVersion?: string;
}

/** The report `chant audit <dir> --format json` prints, and the fix diffs. */
export interface AuditReport extends AuditReportJson {
  /** Per file, the combined patch of its mechanical fixes, and the findings whose fix needs a value. */
  quickWins: QuickWinFile[];
}

const readable = <T>(read: () => T, otherwise: T): T => {
  try {
    return read();
  } catch {
    return otherwise;
  }
};

const textOf = (fs: ReadOnlyFs, path: string): string | undefined => readable<string | undefined>(() => fs.readFileSync(path, "utf-8"), undefined);

/** `findProjectConfig` (../project-root.ts) over `fs`. */
const projectConfig = (fs: ReadOnlyFs, dir: string): ProjectConfigSearch => searchProjectConfig(dir, { exists: (p) => fs.existsSync(p), dirname, join, resolve });

const isFragment = (fs: ReadOnlyFs, path: string): boolean => path.endsWith(".json") && isLintOnlyFragmentText(textOf(fs, path) ?? "");

/** `findProjectConfigPastFragments` (../config.ts) over `fs`. */
function projectConfigPastFragments(fs: ReadOnlyFs, start: string): ProjectConfigSearch {
  let found = projectConfig(fs, start);
  while (found.configPath && isFragment(fs, found.configPath) && dirname(found.dir) !== found.dir) found = projectConfig(fs, dirname(found.dir));
  return found;
}

/** The `lint` section the audit reads, from a `chant.config.json`. Throws when the file says two things. */
function lintSection(fs: ReadOnlyFs, root: string): unknown {
  const { configPath } = projectConfigPastFragments(fs, root);
  if (!configPath?.endsWith(".json")) return undefined;
  const parsed = readable<unknown>(() => JSON.parse(textOf(fs, configPath) ?? ""), undefined);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  return lintSectionOf(parsed as Record<string, unknown>, configPath);
}

/** `walkDiscovery` (../discovery/walk.ts) over `fs`. */
function candidateHost(fs: ReadOnlyFs): CandidateHost {
  return {
    projectConfig: (root) => projectConfig(fs, root),
    read(path) {
      const text = textOf(fs, path);
      return text !== undefined && text.length <= MAX_FILE_BYTES ? text : undefined;
    },
    walk: (opts: WalkOptions) =>
      walkTree(opts, {
        readdir: (dir) =>
          fs.readdirSync(dir).map((name): WalkEntry => {
            const stat = readable(() => fs.statSync(join(dir, name)), undefined);
            return { name, isDirectory: () => stat?.isDirectory() ?? false, isFile: () => stat?.isFile() ?? false, isSymbolicLink: () => false };
          }),
        ignored: ignoredBelow(fs, opts.root),
        boundaries: projectConfig(fs, opts.root).configPath !== undefined,
        isProjectBoundary: (dir) => {
          if (fs.existsSync(join(dir, "chant.config.ts"))) return true;
          const json = join(dir, "chant.config.json");
          return fs.existsSync(json) && !isFragment(fs, json);
        },
      }),
  };
}

/** `workspaceMemberDirs` (../discovery/walk.ts) over `fs`: the directories a declaration gives to other members. */
function memberDirs(fs: ReadOnlyFs, root: string): string[] {
  let top: string | undefined;
  for (let dir = root; top === undefined && dirname(dir) !== dir; dir = dirname(dir)) if (fs.existsSync(join(dir, ".git"))) top = dir;
  for (let dir = root; ; dir = dirname(dir)) {
    if (DECLARATION_FILES.some((name) => fs.existsSync(join(dir, name)))) {
      return readable(() => {
        const tree = treeOf(fs, dir);
        const declaration = readDeclarationWith({ reader: null, validate: validateDeclaration as DeclarationValidate }, tree);
        return rootExclusions(declaration, resolveGroups(declaration, tree)).map((e) => resolve(dir, e.dir));
      }, []).filter((d) => partsBelow(root, d) !== undefined);
    }
    if (top === undefined || dir === top) return [];
  }
}

const providePackaged = (lexicons: readonly AuditLexicon[]): void => {
  for (const l of lexicons) for (const [name, data] of Object.entries(l.packagedJson ?? {})) providePackagedJson(name, data);
};

/** `ruleSets` as `lint.presets` would turn them on, over what the config turns on. Throws for a set no lexicon has. */
function withRuleSets(enabled: Map<string, Set<string>>, names: readonly string[], lexicons: readonly AuditLexicon[]): Map<string, Set<string>> {
  for (const name of names) {
    const having = lexicons.filter((l) => Object.prototype.hasOwnProperty.call(l.lintPresets?.() ?? {}, name));
    if (having.length === 0) {
      const known = [...new Set(lexicons.flatMap((l) => Object.keys(l.lintPresets?.() ?? {})))];
      throw new Error(`Unknown rule set "${name}".${known.length > 0 ? ` The lexicons passed have: ${known.join(", ")}.` : " No lexicon passed has rule sets."}`);
    }
    for (const l of having) enabled.set(l.name, (enabled.get(l.name) ?? new Set()).add(name));
  }
  return enabled;
}

/**
 * Audit a folder held in memory: the report `chant audit <root> --format json`
 * prints for the same files, and the fix diffs. A folder with nothing to audit
 * gives a report with no findings. Throws, with the command's message, for a
 * bad `exclude` glob, an unknown `preset`, and a config that names an unknown
 * preset or says two things.
 */
export async function auditFolder(opts: AuditFolderOptions): Promise<AuditReport> {
  const { fs, lexicons } = opts;
  const root = resolve("/", opts.root);
  if (!fs.existsSync(root)) throw new Error(`Path not found: ${opts.root}`);
  const preset = opts.preset === undefined ? undefined : resolveRulePreset(opts.preset);
  if (opts.preset !== undefined && !preset) throw new Error(`Unknown preset: ${opts.preset}. Expected one of ${rulePresetNames().join(", ")}.`);
  const excluding = opts.exclude === undefined ? undefined : parseExcludeGlobs(opts.exclude);
  if (excluding && "error" in excluding) throw new Error(excluding.error);
  providePackaged(lexicons);

  const walk = walkCandidatesWith(candidateHost(fs), root, { maxFiles: opts.maxFiles, excludeDirs: memberDirs(fs, root), exclude: excluding?.globs });
  // A single file is audited as itself, with its directory as the root, as the command does.
  const secrets = resolveSecretsOptions(readable(() => parseSecretsConfig(textOf(fs, join(root, ".chant-audit.json")) ?? "{}"), {}), opts.secretsScan);
  const { inputs, unclaimed, findings: fileFindings } = scanFiles(walk.files, [...lexicons], { baseDir: root, secrets });

  const lint = lintSection(fs, root);
  const unknown = unknownPresetsOf(lint, lexicons);
  if (unknown) throw new Error(unknown);
  const byName = new Map(lexicons.map((l) => [l.name, l]));
  const named = (name: string): AuditLexicon => {
    const lexicon = byName.get(name);
    if (!lexicon) throw new Error(`The ${name} lexicon is needed to audit these files and was not passed.`);
    return lexicon;
  };

  const skips: AuditSkip[] = [];
  const checkout = opts.checkout ?? checkoutIn(fs, root);
  const found = await auditFilesWith(inputs, {
    checksProvider: (lexicon) => Promise.resolve(checksOf(checkLexicons(lexicon).map((name) => named(name).postSynthChecks()))),
    entitiesProvider: (lexicon) => {
      const own = named(lexicon);
      const host: AuditEntitiesHost = { fs, ...(opts.hcl2json ? { hcl2json: opts.hcl2json } : {}) };
      return Promise.resolve(own.auditEntities ? (content, input) => own.auditEntities!(content, input ?? { path: "." }, host) : undefined);
    },
    skips,
    enabledRules: new Set([...enabledRulesOf(lint), ...(opts.optIn ?? [])]),
    enabledSets: withRuleSets(enabledSetsOf(lint), opts.ruleSets ?? [], lexicons),
    audit: { root, ...(checkout ? { tree: checkout } : {}) },
    fs,
  });

  const catalog = mergeAuditCatalogs(catalogLexicons([...new Set(inputs.map((i) => i.lexicon))]).map((name) => byName.get(name)?.auditCatalog?.()));
  const { findings } = selectFindings([...found, ...fileFindings], { tier: opts.tier, preset, baseline: opts.baseline, catalog });
  const toolVersion = opts.toolVersion ?? "0.0.0";
  const report = buildReportJson(findings, {
    snapshot: { target: opts.root, host: "local", files: inputs.map((i) => i.path), generatedAt: opts.now ?? new Date().toISOString(), toolVersion },
    toolVersion,
    catalog,
    unclaimed,
    truncated: walkTruncation(walk),
    excluded: walk.excluded,
    skipped: skips,
  });
  const files = inputs.map((i) => ({ path: i.path, content: i.content }));
  return { ...report, ...(lexicons.length === 0 ? { status: "no-lexicons" as const } : {}), quickWins: buildReportModel(findings, { files, catalog }).quickWins };
}

export interface LintEntitiesOptions {
  /** The project's entities, collected and with their references resolved, as `projectGraph` (../browser-project/index.ts) has them. */
  entities: Map<string, Declarable>;
  /** The lexicons the project's config lists. */
  lexicons: readonly AuditLexicon[];
  /** Absolute POSIX path of the project. A finding's `file` is relative to it. */
  projectRoot: string;
  /** The evaluated `chant.config`: its `lint.rules` and `lint.presets` apply, and the serializers read it. */
  config?: Record<string, unknown>;
  /** The environment the graph is of (`ownership.env`), for a check that branches on it. */
  env?: string;
  /** The ownership marker the build stamps, when the config turns it on. */
  ownership?: OwnershipMarker;
  /** The folder, for a check that looks for a file, and to name the config file. */
  fs?: ReadOnlyFs;
}

/** The rules `chant lint` has that a page can't run: the ones over source, and the ones over component and Op files. */
const SOURCE_RULES: AuditSkip = {
  lexicon: "chant",
  reason: "rules-not-run",
  rules: ["COR*", "EVL*", "COMP*", "OPS*"],
  detail: "these, each lexicon's own source rules and the project's lint.policies need the TypeScript compiler, or load the project's files with Node",
  paths: [],
};

/** Rule id `chant lint` reports a build that fails under (../cli/commands/lint.ts). */
const BUILD_FAILURE = "LEX002";

/**
 * What `chant graph` puts on `meta.lint` for a `graph.lint: "report"` project,
 * from the lexicons' own checks alone: the entities are serialized, each
 * lexicon's checks run over its output, and `lint.presets`, `lint.rules` and
 * inline ignores apply, as `chant lint` does it.
 *
 * `skipped` names what did not run: always the source rules, and any check that
 * needs what a page has not got. Two inputs of the command's build are not
 * here: telemetry attribution, which reads the workspace, and nested child
 * projects, which are builds of their own.
 */
export function lintEntities(opts: LintEntitiesOptions): GraphLintReport {
  const { entities, config } = opts;
  const root = resolve("/", opts.projectRoot);
  const section = (config?.lint ?? (config && "rules" in config ? config : undefined)) as { rules?: Record<string, RuleConfig>; presets?: Record<string, string> } | undefined;
  const lint = section ?? (config ? {} : { rules: strictPreset.rules as Record<string, RuleConfig> });
  const fallbackFile = (opts.fs && projectConfigPastFragments(opts.fs, root).configPath) ?? root;
  const skipped: AuditSkip[] = [SOURCE_RULES];
  const report = (diagnostics: LintDiagnostic[]): GraphLintReport => ({ ...graphLintReport({ diagnostics }, root), skipped });
  providePackaged(opts.lexicons);

  const leaveOut = (lexicon: string, rules: string[], detail: string): void => void (rules.length > 0 && skipped.push({ lexicon, reason: "rules-not-run", rules, detail, paths: [] }));
  const plugins: CheckedLexicon[] = [];
  const serializers: Serializer[] = [];
  /** Per lexicon, per thing missing, the checks that asked for it. */
  const notRun = new Map<string, Map<string, Set<string>>>();
  for (const l of opts.lexicons) {
    if (!l.serializer) {
      leaveOut(l.name, l.postSynthChecks().map((c) => c.id), "its serializer needs Node");
      continue;
    }
    serializers.push(l.serializer);
    const missing = new Map<string, Set<string>>();
    notRun.set(l.name, missing);
    plugins.push({
      name: l.name,
      serializer: l.serializer,
      ...(l.lintPresets ? { lintPresets: () => l.lintPresets!() } : {}),
      postSynthChecks: () =>
        l.postSynthChecks().map((c) => ({
          ...c,
          check(ctx) {
            try {
              return c.check(ctx);
            } catch (err) {
              if (!isNodeUnavailable(err) && !(err instanceof ReferenceError)) throw err;
              missing.set(err.message, (missing.get(err.message) ?? new Set()).add(c.id));
              return [];
            }
          },
        })),
    });
  }

  const own = new Map([...entities].filter(([, e]) => !isChildProject(e)));
  const checkIds = (): string[] => plugins.flatMap((p) => p.postSynthChecks!().map((c) => c.id));
  const nested = [...entities].flatMap(([name, e]) => (isChildProject(e) ? [name] : []));
  if (nested.length > 0) skipped.push({ lexicon: "chant", reason: "rules-not-run", rules: checkIds(), detail: "a nested child project is a build of its own", paths: nested });
  try {
    const { outputs, warnings } = serializeEntities(own, serializers, { ...(config ? { config } : {}), ...(opts.ownership ? { ownership: opts.ownership } : {}) });
    const { diagnostics } = lexiconLintDiagnostics({
      plugins,
      result: { outputs, entities: own, warnings, errors: [], sourceFileCount: 0 },
      lint,
      fallbackFile,
      env: opts.env,
      context: { projectDir: root, ...(config ? { projectConfig: config } : {}), ...(opts.fs ? { fs: opts.fs } : {}) },
    });
    for (const [lexicon, missing] of notRun) for (const [detail, ids] of missing) leaveOut(lexicon, [...ids].sort(), detail);
    return report(diagnostics);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isNodeUnavailable(err) || err instanceof ReferenceError) {
      leaveOut("chant", checkIds(), `the entities could not be serialized here: ${message}`);
      return report([]);
    }
    return report([{ file: fallbackFile, line: 1, column: 1, ruleId: BUILD_FAILURE, severity: "error", message }]);
  }
}
