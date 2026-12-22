import { getRuntime } from "../runtime-adapter";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { addExportedOps, isOpFileName, type DiscoveredOp, type OpDiscoveryResult } from "./exported-ops";
import { walkDiscovery, workspaceMemberDirs } from "../discovery/walk";
import { hasDiscoveryMarkerSync } from "../discovery/files";
import { resolveDiscoveryGlobs } from "../config";
import { isStewardDeclaration, type StewardDeclaration } from "./steward";
import { ensureTypeScriptLoader } from "../ts-loader";
import { esModuleNamespace } from "../module-interop";

export type { DiscoveredOp, OpDiscoveryResult } from "./exported-ops";

/** The git root `cwd` is inside, or undefined when it is in no repository. */
async function findGitRoot(cwd?: string): Promise<string | undefined> {
  const rt = getRuntime();
  const result = await rt.spawn(["git", "rev-parse", "--show-toplevel"], { cwd });
  if (result.exitCode !== 0) return undefined;
  return result.stdout.trim();
}

/**
 * The root the `*.op.ts` scan starts from (#2058): the nearest chant project
 * root — the directory holding `chant.config.ts`/`chant.config.json`, walking
 * up from `cwd` and never past the git root. #1675's convention keeps Op
 * files OUTSIDE `sourceDir` (`ops/` beside `src/`), which is why discovery
 * walks up at all — but "up" used to mean the git root unconditionally, so a
 * chant project nested in a larger checkout (a monorepo, behold's committed
 * examples) discovered every SIBLING project's Ops as its own. The config
 * file is the project boundary, the same one entity discovery respects.
 * With no config anywhere up to the git root, the git root stands —
 * #1675's original scope, kept for configless layouts.
 *
 * Outside any git repository the walk goes to the filesystem root, and the
 * config is all discovery needs (#2504): a demo copy, an unpacked tarball or
 * a fresh `chant init` before `git init`. Only a directory with neither a
 * config above it nor a git root has no Op root, and that is the error.
 */
async function findDiscoveryRoot(cwd?: string): Promise<string> {
  const found = await findGitRoot(cwd);
  const gitRoot = found === undefined ? undefined : resolve(found);
  let dir = resolve(cwd ?? process.cwd());
  for (;;) {
    if (existsSync(join(dir, "chant.config.ts")) || existsSync(join(dir, "chant.config.json"))) return dir;
    if (dir === gitRoot) break;
    const parent = dirname(dir);
    if (parent === dir) break; // filesystem root — cwd was outside the git root, or there is none
    dir = parent;
  }
  if (gitRoot === undefined) {
    throw new Error("Not in a git repository, and no chant.config.ts or chant.config.json above the current directory");
  }
  return gitRoot;
}

const isOpFile = (name: string, full: string): boolean => isOpFileName(name) && !hasDiscoveryMarkerSync(full);

/**
 * Every `*.op.ts` file below the Op root, through the one discovery walk
 * (`../discovery/walk.ts`, #2527). The walk down stops at child projects
 * whatever the root is, so a configless layout whose Op root is the git root
 * no longer collects its sibling projects' Ops. The project's
 * `exclude`/`include` globs and the skip marker apply.
 *
 * The globs come from evaluating the project config, which registers tsx
 * (#3976), so they are resolved only when an Op file could be found. A walk
 * that includes `**` first reaches every path any `include` could re-admit,
 * and stops at the first Op file. When it finds none, no globs could find
 * one either.
 */
async function collectOpFiles(root: string): Promise<string[]> {
  const excludeDirs = await workspaceMemberDirs(root);
  // A limit of 0 ends the walk at the first file it accepts.
  const any = { max: 0, truncated: false };
  walkDiscovery({ walker: "ops", root, globs: { root, exclude: [], include: ["**"] }, excludeDirs, limit: any, accept: isOpFile });
  if (!any.truncated) return [];
  return walkDiscovery({ walker: "ops", root, globs: await resolveDiscoveryGlobs(root), excludeDirs, accept: isOpFile });
}

/**
 * Discover all Op definitions from `*.op.ts` files under the nearest chant
 * project root (the directory holding `chant.config.ts`/`.json`, walking up
 * from `cwd`), or under the git root when no config exists — see
 * {@link findDiscoveryRoot} (#2058).
 *
 * An Op may be the file's default export or a named one, and a file may hold
 * several. See `opsExportedBy` in `./exported-ops.ts` (#2171).
 */
export async function discoverOps(opts?: { cwd?: string }): Promise<OpDiscoveryResult> {
  const errors: string[] = [];
  const ops = new Map<string, DiscoveredOp>();

  const root = await findDiscoveryRoot(opts?.cwd);
  const files = await collectOpFiles(root);

  const found: OpDiscoveryResult = { ops, errors };
  for (const filePath of files) {
    try {
      ensureTypeScriptLoader();
      addExportedOps(found, filePath, esModuleNamespace((await import(filePath)) as Record<string, unknown>));
    } catch (err) {
      errors.push(`${filePath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return found;
}

export interface DiscoveredSteward {
  declaration: StewardDeclaration;
  filePath: string;
  exportName: string;
}

export interface StewardDiscoveryResult {
  stewards: Map<string, DiscoveredSteward>;
  /** Files that could not be imported. */
  errors: string[];
  /** Stewards dropped because they would be a second writer: a name or an Op another steward already has. */
  conflicts: string[];
}

/**
 * Every steward declared in the project's `*.op.ts` files (#2731), found the
 * way {@link discoverOps} finds Ops, keyed by the steward's name.
 *
 * Refuses, as errors, the two ways a project could end up with two writers:
 * two stewards of one name, and one Op listed by two stewards. The steward
 * declared first (in file walk order) keeps its entry; the other is dropped
 * and reported in `conflicts`.
 */
export async function discoverStewards(opts?: { cwd?: string }): Promise<StewardDiscoveryResult> {
  const errors: string[] = [];
  const conflicts: string[] = [];
  const stewards = new Map<string, DiscoveredSteward>();
  const opOwner = new Map<string, string>();

  const root = await findDiscoveryRoot(opts?.cwd);
  const files = await collectOpFiles(root);

  for (const filePath of files) {
    let mod: Record<string, unknown>;
    try {
      ensureTypeScriptLoader();
      mod = esModuleNamespace((await import(filePath)) as Record<string, unknown>);
    } catch (err) {
      errors.push(`${filePath}: ${err instanceof Error ? err.message : String(err)}`);
      continue;
    }
    const seen = new Set<unknown>();
    const exportNames = ["default", ...Object.keys(mod).filter((k) => k !== "default")];
    for (const exportName of exportNames) {
      const value = mod[exportName];
      if (!isStewardDeclaration(value) || seen.has(value)) continue;
      seen.add(value);
      const prior = stewards.get(value.name);
      if (prior) {
        conflicts.push(`Duplicate steward "${value.name}" in ${filePath} and ${prior.filePath}`);
        continue;
      }
      const claimed = value.ops.find((op) => opOwner.has(op.name));
      if (claimed) {
        conflicts.push(
          `${filePath}: steward "${value.name}" lists op "${claimed.name}", which steward "${opOwner.get(claimed.name)}" already runs. ` +
            `Two stewards running one Op are two writers; list it on one of them.`,
        );
        continue;
      }
      for (const op of value.ops) opOwner.set(op.name, value.name);
      stewards.set(value.name, { declaration: value, filePath, exportName });
    }
  }

  return { stewards, errors, conflicts };
}
