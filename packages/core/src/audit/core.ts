/**
 * Audit core — run chant's CI security checks against arbitrary repo YAML.
 *
 * The post-synth security checks (`lexicons/<lex>/src/lint/post-synth/*.ts`)
 * read the emitted workflow YAML from `ctx.outputs`, not the chant model
 * (`ctx.entities`). So an auditor can feed *existing* repo YAML straight in as
 * a synthetic output and run the real rules — no import-to-chant-model step.
 *
 * Each file is audited as its own `primary` output so single-document security
 * checks (the merge-worthy tier: permissions, pinning, injection, secrets)
 * fire on every workflow. Cross-file checks (e.g. duplicate workflow names)
 * only see one file at a time here; that is acceptable because the security
 * tier is per-document.
 *
 * Checks that read `ctx.entities` instead of `ctx.outputs` normally will not
 * fire on audited YAML — the security tier is YAML-based, so this is by
 * design. The exception is a lexicon that ships `auditEntities` (#1567):
 * its classified files are parsed back into the entity graph (parse-to-graph),
 * so the same graph-reading checks that fire on `chant build` fire on the
 * audit too, with no output-reading rule variants to drift.
 */

import { statSync } from "fs";
import { basename, dirname, resolve } from "path";
import type { Severity } from "../lint/rule";
import type { PostSynthCheck, PostSynthContext, PostSynthDiagnostic } from "../lint/post-synth";
import { applyInlineSuppressions, type SuppressionMetaFinding } from "../lint/suppressions";
import type { SerializerResult } from "../serializer";
import type { AuditEntitiesInput, LexiconPlugin } from "../lexicon";
import type { Declarable } from "../declarable";
import { isPackageNotFound, lexiconModulePath, lexiconPackagesToInstall, lexiconSourceLabel } from "../lexicon-module";

/**
 * The lexicon whose post-synth checks run against an audited file. Any lexicon
 * name is accepted — `defaultChecksProvider` loads the plugin by name — so a
 * caller can audit a lexicon outside the built-in set. The listed names are the
 * ones with built-in content detection (see `discover.ts`), kept here only for
 * editor autocomplete; `(string & {})` keeps the union open.
 */
export type AuditLexicon =
  | "github"
  | "gitlab"
  | "forgejo"
  | "k8s"
  | "docker"
  | "aws"
  | "azure"
  | "gcp"
  | "helm"
  | "fountain"
  | (string & {});

/** A single CI file to audit. */
export interface AuditInput {
  /** Path used to tag findings (e.g. ".github/workflows/ci.yml"). */
  path: string;
  /** Raw content of the file. */
  content: string;
  /** Which lexicon's checks to run against it. */
  lexicon: AuditLexicon;
  /**
   * Bundle inputs (e.g. a Helm chart) supply a files map keyed by relative path
   * — checks that read `output.files` (helm, docker) see the whole bundle.
   */
  files?: Record<string, string>;
  /**
   * Absolute directory this input's files were read from, set by discovery on
   * a local walk for the inputs whose `path` names a directory (#2217). It
   * reaches a lexicon's `auditEntities` as `AuditEntitiesInput.dir`, which is
   * what lets terraform follow a root module's local `module` calls. Undefined
   * for a remote tree fetch and for a single-file input.
   */
  dir?: string;
  /** Absolute path of the audited root, when discovery walked one (#2217). The boundary `dir` may read within. */
  baseDir?: string;
}

/** A finding produced by a post-synth check against an audited file. */
export interface AuditFinding {
  checkId: string;
  severity: Severity;
  message: string;
  /** The audited file this finding came from. */
  file: string;
  /** The lexicon that produced the finding. */
  lexicon: string;
  /** Optional entity (e.g. job name) the check attached. */
  entity?: string;
  /** 1-based line number within `file`, when the check can pin one (e.g. secrets detection, #443). */
  line?: number;
  /**
   * A redaction-safe fingerprint of the flagged value (see
   * `secrets.ts`'s `fingerprintSecret`), so a finding can be referenced —
   * for an allowlist entry, for dedup — without ever carrying the value
   * itself.
   */
  fingerprint?: string;
  /** Carried verbatim from the producing `PostSynthDiagnostic.missing` (chant #2113) — see its doc comment. */
  missing?: { kind: string; scope: string };
  /** Carried verbatim from the producing `PostSynthDiagnostic.locator` (#5106); one input of the finding's identity. */
  locator?: string;
  /**
   * Set by a `--preset` run (#5118), which computes identities over every
   * finding of the run before it leaves any out, so a report holding only the
   * new findings still names each one as a whole run would.
   */
  identity?: string;
  /** The preset set the finding is in, on a `--preset` run (#5118). */
  gate?: "merge-blocking" | "report-only" | "notice";
}

/**
 * Resolve the post-synth checks for a lexicon. Injectable so the core can be
 * unit-tested without loading real lexicon packages.
 */
export type ChecksProvider = (lexicon: AuditLexicon) => Promise<PostSynthCheck[]>;

/**
 * Parse one classified file's content into the lexicon's entity graph — the
 * parse-to-graph half of the audit (#1567). The returned map is what
 * `ctx.entities` holds during a build, so entity-reading checks run unchanged.
 * May return a `Promise` for a lexicon whose parser is inherently async (e.g.
 * terraform's HCL parser); `auditLexicon`'s `entitiesFor` awaits it.
 *
 * The second argument carries the input's discovery facts (its path, and the
 * directory it was read from on a local walk), so a lexicon whose unit of
 * parsing is a directory can name its scope after that directory and read the
 * directories it references (#2217).
 */
export type EntitiesParser = (
  content: string,
  input?: AuditEntitiesInput,
) => Map<string, Declarable> | Promise<Map<string, Declarable>>;

/**
 * Resolve the entities parser for a lexicon (its plugin's `auditEntities`,
 * when it ships one). Injectable so the core can be unit-tested without
 * loading real lexicon packages.
 */
export type EntitiesProvider = (lexicon: AuditLexicon) => Promise<EntitiesParser | undefined>;

const checksCache = new Map<AuditLexicon, PostSynthCheck[]>();
const entitiesParserCache = new Map<AuditLexicon, EntitiesParser | undefined>();

function dedupeById(checks: PostSynthCheck[]): PostSynthCheck[] {
  const byId = new Map<string, PostSynthCheck>();
  for (const check of checks) {
    if (!byId.has(check.id)) byId.set(check.id, check);
  }
  return [...byId.values()];
}

/**
 * Default provider: load the lexicon plugin(s) and return their post-synth
 * checks. Forgejo workflows are GitHub-dialect YAML, so the GitHub security
 * tier is run against them in addition to Forgejo's own checks.
 */
/** Thrown when a lexicon package the audit needs isn't installed. */
export class MissingLexiconError extends Error {}

async function load(names: string[]): Promise<LexiconPlugin[]> {
  try {
    // Lazy import so that merely importing `auditFiles` doesn't pull in
    // `cli/plugins` -> config loader -> the TypeScript compiler. A caller that
    // supplies its own `checksProvider` (e.g. an edge/bundled deployment) never
    // reaches this and never bundles that graph. See #408.
    const { loadPlugins } = await import("../cli/plugins");
    return await loadPlugins(names);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    // chant#2578 — a lexicon declared by path in chant.config.ts has no
    // package: name its module and print no install line for it.
    const pkgs = lexiconPackagesToInstall(names);
    const paths = names.filter((n) => lexiconModulePath(n) !== undefined).map((n) => lexiconSourceLabel(n));
    if (pkgs.length === 0) {
      throw new MissingLexiconError(
        `Could not load the lexicon module ${paths.join(", ")} needed to audit ${names.join("/")} workflows.\n(${detail})`,
      );
    }
    // chant#4881 — only a package that can't be resolved is missing. Any other
    // failure (a module the package imports, its `init()`, a cross-lexicon
    // conflict) is reported as itself, so nobody is told to install a package
    // they have.
    if (paths.length === 0 && !pkgs.some((pkg) => isPackageNotFound(err, pkg))) {
      const generated = /[\\/]generated[\\/]index\b/.test(detail)
        ? " Its src/generated/ code is missing; in a source checkout, run the lexicon's `npm run generate`."
        : "";
      throw new Error(
        `The lexicon package ${pkgs.join(", ")} needed to audit ${names.join("/")} workflows is installed but failed to load: ${detail}${generated}`,
      );
    }
    const fromPath = paths.length > 0 ? ` The lexicon module ${paths.join(", ")} is declared by path and has nothing to install.` : "";
    throw new MissingLexiconError(
      `Missing lexicon package needed to audit ${names.join("/")} workflows. Install it with: npm i ${pkgs.join(" ")}${fromPath}\n(${detail})`,
    );
  }
}

async function defaultChecksProvider(lexicon: AuditLexicon): Promise<PostSynthCheck[]> {
  const cached = checksCache.get(lexicon);
  if (cached) return cached;

  let checks: PostSynthCheck[];
  if (lexicon === "forgejo") {
    const [forgejo, github] = await load(["forgejo", "github"]);
    checks = dedupeById([
      ...(forgejo?.postSynthChecks?.() ?? []),
      ...(github?.postSynthChecks?.() ?? []),
    ]);
  } else {
    const [plugin] = await load([lexicon]);
    checks = plugin?.postSynthChecks?.() ?? [];
  }

  checksCache.set(lexicon, checks);
  return checks;
}

/**
 * Default provider for the parse-to-graph half (#1567): a lexicon that ships
 * `auditEntities` gets its classified files parsed into `ctx.entities`. A
 * lexicon without the hook (or one that fails to load — the checks provider
 * already surfaced that) simply audits with an empty entity graph, as before.
 */
async function defaultEntitiesProvider(lexicon: AuditLexicon): Promise<EntitiesParser | undefined> {
  if (entitiesParserCache.has(lexicon)) return entitiesParserCache.get(lexicon);
  let parser: EntitiesParser | undefined;
  try {
    const [plugin] = await load([lexicon]);
    const parse = plugin?.auditEntities?.bind(plugin);
    if (parse) parser = parse;
  } catch {
    parser = undefined;
  }
  entitiesParserCache.set(lexicon, parser);
  return parser;
}

/**
 * A lexicon whose files were found but not read, because an optional parser it
 * needs is not installed (#5083). Without this a missing parser and a clean
 * repository both produce no findings. `paths` are the audited inputs the
 * lexicon could not read (for terraform, directories).
 */
export interface AuditSkip {
  lexicon: string;
  reason: "parser-not-installed";
  /** The npm package to install. */
  package: string;
  /** The command that installs it. */
  install: string;
  paths: string[];
}

/**
 * The npm package an entities parser reports as missing: any error with a
 * string `parserPackage` property. A lexicon sets it instead of importing a
 * class from here, which keeps lexicon packages free of audit internals.
 */
export function parserPackageOf(err: unknown): string | undefined {
  const pkg = (err as { parserPackage?: unknown } | null)?.parserPackage;
  return typeof pkg === "string" ? pkg : undefined;
}

/** The sentence `chant audit` prints for a skip, in the log and in text reports. */
export function describeSkip(skip: AuditSkip): string {
  const n = skip.paths.length;
  const shown = skip.paths.slice(0, 10).join(", ") + (n > 10 ? `, and ${n - 10} more` : "");
  return (
    `${skip.lexicon} files were found but not read: the parser ${skip.package} is not installed, ` +
    `so ${n} ${n === 1 ? "input produced" : "inputs produced"} no findings (${shown}). ` +
    `Install it with: ${skip.install}`
  );
}

/**
 * Mutable out-param for the inline (`# chant-ignore*`) suppression count
 * (chant #2111): `auditFiles`'s return type stays `AuditFinding[]` for every
 * existing caller, so a caller that wants the count (`chant audit`'s CLI, for
 * its summary line) passes this in and reads `.count` back afterward, rather
 * than `auditFiles` growing a `{findings, suppressedCount}` shape that would
 * touch every existing call site.
 */
export interface SuppressionStats {
  count: number;
}

/** The directory an audit target reads from: the target itself, or the directory of a single file. */
function auditRootDir(target: string): string {
  const abs = resolve(target);
  try {
    return statSync(abs).isFile() ? dirname(abs) : abs;
  } catch {
    return abs;
  }
}

/**
 * Audit a set of CI files and return all findings. Pure with respect to the
 * filesystem and network — callers supply file contents.
 */
export async function auditFiles(
  inputs: AuditInput[],
  opts: {
    checksProvider?: ChecksProvider;
    entitiesProvider?: EntitiesProvider;
    suppressionStats?: SuppressionStats;
    /** Filled in place with each lexicon whose parser is not installed (#5083); stays empty on a full read. */
    skips?: AuditSkip[];
    /** Check ids the project enabled with `lint.rules`; a check marked `auditOptIn` runs only when listed here (#3190). */
    enabledRules?: ReadonlySet<string>;
    /** Rule sets the project turned on per lexicon through `lint.presets` (#5679); an `auditOptIn` check whose `ruleSet` is listed runs. */
    enabledSets?: ReadonlyMap<string, ReadonlySet<string>>;
    /** The directory the audit walked, absolute; absent for a remote tree. Reaches a check as `ctx.audit.root` (#5109). */
    root?: string;
  } = {},
): Promise<AuditFinding[]> {
  const provider = opts.checksProvider ?? defaultChecksProvider;
  const entitiesProvider = opts.entitiesProvider ?? defaultEntitiesProvider;
  const findings: AuditFinding[] = [];

  // Group by lexicon so each plugin's checks are resolved once.
  const byLexicon = new Map<AuditLexicon, AuditInput[]>();
  for (const input of inputs) {
    const list = byLexicon.get(input.lexicon) ?? [];
    list.push(input);
    byLexicon.set(input.lexicon, list);
  }

  for (const [lexicon, files] of byLexicon) {
    const sets = opts.enabledSets?.get(lexicon);
    const checks = (await provider(lexicon)).filter(
      (c) => !c.auditOptIn || opts.enabledRules?.has(c.id) || (c.ruleSet !== undefined && sets?.has(c.ruleSet) === true),
    );
    if (checks.length === 0) continue;
    const parseEntities = await entitiesProvider(lexicon);
    findings.push(...(await auditLexicon(lexicon, files, checks, parseEntities, opts.suppressionStats, opts.skips, { ...(opts.root !== undefined ? { root: auditRootDir(opts.root) } : {}) })));
  }

  return findings;
}

/** Label for findings that span more than one file (e.g. duplicate names). */
export const CROSS_FILE = "(cross-file)";

/**
 * Each file as its own serialized output. Most lexicons get a SerializerResult
 * (primary + basename-keyed files; docker filters `files` by name). The gcp
 * checks require the output to be a raw string (`typeof output === "string"`),
 * so gcp gets the content directly.
 */
function toOutput(file: AuditInput): string | SerializerResult {
  if (file.files) return { primary: file.content, files: file.files };
  if (file.lexicon === "gcp") return file.content;
  return { primary: file.content, files: { [basename(file.path)]: file.content } };
}

interface CheckRunResult {
  diagnostics: PostSynthDiagnostic[];
  suppressed: PostSynthDiagnostic[];
  meta: SuppressionMetaFinding[];
}

function runChecks(
  checks: PostSynthCheck[],
  outputs: Map<string, string | SerializerResult>,
  entities: Map<string, Declarable> = new Map(),
  audit?: { root?: string },
): CheckRunResult {
  const buildResult: PostSynthContext["buildResult"] = { outputs, entities, warnings: [], errors: [], sourceFileCount: outputs.size };
  const ctx: PostSynthContext = { outputs, entities: buildResult.entities, buildResult, ...(audit ? { audit } : {}) };
  const diags: PostSynthDiagnostic[] = [];
  for (const check of checks) {
    try {
      diags.push(...check.check(ctx));
    } catch {
      // A check that throws on unusual external YAML must not abort the audit.
    }
  }
  // chant #2111: `rules` (for `ignorable: false`) is omitted, since `chant audit`
  // has no project `lint.rules` to read here (see `applyInlineSuppressions`'s
  // doc comment for why that's a deliberate scope line, not an oversight), so
  // every rule id reads as ignorable, same as an unconfigured one everywhere.
  return applyInlineSuppressions(diags, entities);
}

function diagKey(d: { checkId: string; entity?: string; locator?: string; message: string }): string {
  return `${d.checkId}\u0000${d.entity ?? ""}\u0000${d.locator ?? ""}\u0000${d.message}`;
}

/**
 * Merge per-file entity maps into one graph for the all-files pass. A key
 * collision (the same entity name declared in two files) gets a `#n` suffix —
 * so no declaration is silently dropped and duplicate-name checks keep both
 * in view.
 */
function mergeEntities(maps: Array<Map<string, Declarable>>): Map<string, Declarable> {
  const merged = new Map<string, Declarable>();
  for (const m of maps) {
    for (const [key, entity] of m) {
      let k = key;
      for (let n = 2; merged.has(k); n++) k = `${key}#${n}`;
      merged.set(k, entity);
    }
  }
  return merged;
}

/**
 * Audit one lexicon's files with cross-file awareness.
 *
 * Two passes:
 *  - **all-files** (every file in one context) is the source of truth — it lets
 *    relational checks resolve (an Application sees its AppProject elsewhere; a
 *    duplicate name is seen across files) and clears single-file false positives.
 *  - **per-file** supplies the file each finding belongs to.
 *
 * A per-file finding is kept only if it survives in the all-files pass (drops
 * cross-file-resolved false positives). An all-files finding with no per-file
 * match is a genuine cross-file finding, labelled `CROSS_FILE`.
 *
 * When the lexicon supplies an entities parser (#1567), each pass also carries
 * the entity graph parsed from its files — per file for the per-file pass, all
 * files merged for the all-files pass — so entity-reading checks fire and
 * cross-file facts (an Agent's Environment declared elsewhere, a name declared
 * twice across the apply directory) resolve in the all-files pass. The parser
 * may be async (a lexicon's own choice, e.g. a wasm-backed HCL parser); this
 * function awaits each file's entities before either pass runs.
 */
async function auditLexicon(
  lexicon: AuditLexicon,
  files: AuditInput[],
  checks: PostSynthCheck[],
  parseEntities?: EntitiesParser,
  suppressionStats?: SuppressionStats,
  skips?: AuditSkip[],
  audit?: { root?: string },
): Promise<AuditFinding[]> {
  const unread = new Map<string, string[]>();
  const entitiesFor = async (file: AuditInput): Promise<Map<string, Declarable>> => {
    if (!parseEntities) return new Map();
    try {
      return await parseEntities(file.content, {
        path: file.path,
        ...(file.dir !== undefined ? { dir: file.dir } : {}),
        ...(file.baseDir !== undefined ? { baseDir: file.baseDir } : {}),
      });
    } catch (err) {
      // A missing parser is not unparseable content: the files were never
      // read, so say so instead of letting them read as clean (#5083).
      const pkg = parserPackageOf(err);
      if (pkg !== undefined) unread.set(pkg, [...(unread.get(pkg) ?? []), file.path]);
      // The audit contract is "runs against any repo" — unparseable content
      // contributes no entities, never a crash.
      return new Map();
    }
  };
  const perEntities = new Map(await Promise.all(files.map(async (f) => [f.path, await entitiesFor(f)] as const)));
  for (const [pkg, paths] of unread) {
    skips?.push({ lexicon, reason: "parser-not-installed", package: pkg, install: `npm install -D ${pkg}`, paths: paths.sort() });
  }

  const perFindings: AuditFinding[] = [];
  const perKeys = new Set<string>();
  // chant #2111: meta findings (an expired/misplaced/denied suppression
  // directive) are collected from the per-file pass only: the all-files pass
  // below sees the same entities merged, so it would report the identical
  // directive again. Counted the same way, once, here too.
  const metaFindings: AuditFinding[] = [];
  for (const file of files) {
    const { diagnostics: diags, suppressed, meta } = runChecks(checks, new Map([[file.path, toOutput(file)]]), perEntities.get(file.path), audit);
    if (suppressionStats) suppressionStats.count += suppressed.length;
    for (const m of meta) {
      metaFindings.push({ checkId: m.checkId, severity: m.severity, message: m.message, file: m.file, lexicon, line: m.line });
    }
    for (const d of diags) {
      perFindings.push({ checkId: d.checkId, severity: d.severity, message: d.message, file: file.path, lexicon: d.lexicon ?? lexicon, entity: d.entity, missing: d.missing, ...(d.locator !== undefined ? { locator: d.locator } : {}) });
      perKeys.add(diagKey(d));
    }
  }

  const allOutputs = new Map<string, string | SerializerResult>(files.map((f) => [f.path, toOutput(f)]));
  const { diagnostics: allDiags } = runChecks(checks, allOutputs, mergeEntities([...perEntities.values()]), audit);
  const allKeys = new Set(allDiags.map(diagKey));

  const out: AuditFinding[] = perFindings.filter((f) => allKeys.has(diagKey(f)));
  for (const d of allDiags) {
    if (!perKeys.has(diagKey(d))) {
      out.push({ checkId: d.checkId, severity: d.severity, message: d.message, file: CROSS_FILE, lexicon: d.lexicon ?? lexicon, entity: d.entity, missing: d.missing, ...(d.locator !== undefined ? { locator: d.locator } : {}) });
    }
  }
  return [...out, ...metaFindings];
}
