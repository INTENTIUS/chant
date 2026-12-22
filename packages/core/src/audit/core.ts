/**
 * The audit over a disk, with the lexicon packages installed beside chant: what
 * `./audit-files.ts` does, given providers that load each lexicon's plugin. That
 * module holds the audit itself and imports nothing from Node.
 */

import { statSync } from "fs";
import { dirname, resolve } from "path";
import type { LexiconPlugin } from "../lexicon";
import { isPackageNotFound, lexiconModulePath, lexiconPackagesToInstall, lexiconSourceLabel } from "../lexicon-module";
import type { PostSynthCheck } from "../lint/post-synth";
import {
  auditFilesWith, checkLexicons, checksOf, type AuditFinding, type AuditInput, type AuditLexicon, type AuditSkip, type ChecksProvider,
  type EntitiesParser, type EntitiesProvider, type SuppressionStats,
} from "./audit-files";

export * from "./audit-files";

const checksCache = new Map<AuditLexicon, PostSynthCheck[]>();
const entitiesParserCache = new Map<AuditLexicon, EntitiesParser | undefined>();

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

/**
 * Default provider: load the lexicon plugin(s) and return their post-synth
 * checks, those of every lexicon {@link checkLexicons} names.
 */
async function defaultChecksProvider(lexicon: AuditLexicon): Promise<PostSynthCheck[]> {
  const cached = checksCache.get(lexicon);
  if (cached) return cached;

  const plugins = await load(checkLexicons(lexicon));
  const checks = checksOf(plugins.map((plugin) => plugin?.postSynthChecks?.() ?? []));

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

/** The directory an audit target reads from: the target itself, or the directory of a single file. */
function auditRootDir(target: string): string {
  const abs = resolve(target);
  try {
    return statSync(abs).isFile() ? dirname(abs) : abs;
  } catch {
    return abs;
  }
}

/** {@link auditFilesWith}, with providers that load the lexicon packages unless the caller gives its own. */
export async function auditFiles(
  inputs: AuditInput[],
  opts: {
    checksProvider?: ChecksProvider;
    entitiesProvider?: EntitiesProvider;
    suppressionStats?: SuppressionStats;
    skips?: AuditSkip[];
    enabledRules?: ReadonlySet<string>;
    enabledSets?: ReadonlyMap<string, ReadonlySet<string>>;
    /** The directory the audit walked, absolute; absent for a remote tree. Reaches a check as `ctx.audit.root` (#5109). */
    root?: string;
  } = {},
): Promise<AuditFinding[]> {
  const { root, ...rest } = opts;
  return auditFilesWith(inputs, {
    ...rest,
    checksProvider: opts.checksProvider ?? defaultChecksProvider,
    entitiesProvider: opts.entitiesProvider ?? defaultEntitiesProvider,
    audit: root !== undefined ? { root: auditRootDir(root) } : {},
  });
}
