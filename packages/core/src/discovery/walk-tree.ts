/**
 * The discovery walk itself, over a tree the caller hands in. No Node import:
 * `./walk.ts` runs it over Node's file system with git's ignore list, and
 * ../browser-project/source-files.ts over a folder held in a browser. The
 * rules are described in `./walk.ts`.
 */

// @ts-ignore — picomatch has no types declaration
import picomatch from "picomatch";
import type { DiscoveryGlobs } from "./globs";
import { isAbsolute, join, relative, resolve } from "../posix-path";

/** The commands that walk the tree. */
export type DiscoveryWalker = "source" | "lint" | "components" | "ops" | "audit";

/** Dot-directories the audit walk enters anyway, since they hold the CI files it audits. */
export const AUDIT_DOT_DIRS: ReadonlySet<string> = new Set([".github", ".forgejo"]);

/** Directories no rule and no glob ever lets the walk into. */
const NEVER_ENTER = new Set(["node_modules", ".git"]);

/** One walk: which walker, where from, which files it wants, and the facts only some walkers have. */
export interface WalkOptions {
  walker: DiscoveryWalker;
  /** The directory the walk starts from. Joined onto, never resolved, so relative roots give relative paths. */
  root: string;
  /**
   * Which files the walker wants, by name and full path. Called only for a
   * file every rule above has let through, so a marker check here reads only
   * files that could be returned.
   */
  accept: (name: string, fullPath: string) => boolean;
  /**
   * The project's discovery globs. Omitted, none apply. Callers that can load
   * the project config resolve them with `resolveDiscoveryGlobs`.
   */
  globs?: DiscoveryGlobs;
  /** Sort each directory's entries by name. The audit walk does, for a stable limit. */
  sorted?: boolean;
  /** Follow symlinked directories and files. `chant lint` always did; the others never did. */
  followSymlinks?: boolean;
  /**
   * The audit walk's file limit. Every file the walk takes counts, accepted or
   * not; `truncated` is set once a file past the limit is met.
   */
  limit?: { max: number; truncated: boolean };
  /**
   * Called for a dot-directory the walk skips. Returning true takes the
   * directory's own path as a file without entering it (the audit walk's
   * `.terraform`, which TF023 reports by its presence).
   */
  takeSkippedDir?: (name: string, fullPath: string) => boolean;
  /**
   * Paths the git-ignore rule leaves alone, to be judged by the caller. The
   * audit walk keeps Terraform state paths for TF023, which has its own
   * `.gitignore` reading.
   */
  keepIgnored?: (fullPath: string) => boolean;
  /** Directories that leave this walk, absolute. See `workspaceMemberDirs` in `./walk.ts`. */
  excludeDirs?: readonly string[];
  /**
   * `chant audit --exclude`: a path (or a directory above it) this run leaves
   * out. Nothing re-admits it, not `include`. A path it matches is reported to
   * `onCommandExcluded` instead of being taken, and does not count toward `limit`.
   */
  commandExcluded?: (fullPath: string) => boolean;
  onCommandExcluded?: (fullPath: string) => void;
}

// ── Globs ────────────────────────────────────────────────────────────────────

/** A project's `exclude` and `include` globs, compiled against the config's directory. */
interface CompiledGlobs {
  /** True when an `exclude` pattern matches the path or a directory above it. */
  excluded(full: string): boolean;
  /** True when an `include` pattern matches the path or a directory above it. */
  included(full: string): boolean;
  /** True when some `include` pattern names a path strictly below directory `full`. */
  includeBelow(full: string): boolean;
}

/** Path parts below `home`, or undefined for `home` itself or a path outside it. */
export function partsBelow(home: string, full: string): string[] | undefined {
  const rel = relative(home, resolve(full));
  if (rel === "" || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return undefined;
  return rel.split("/");
}

function compileGlobs(globs: DiscoveryGlobs | undefined): CompiledGlobs | undefined {
  if (!globs || (globs.exclude.length === 0 && globs.include.length === 0)) return undefined;
  const home = resolve(globs.root);
  const matcher = (patterns: string[]): ((full: string) => boolean) => {
    if (patterns.length === 0) return () => false;
    const match: (p: string) => boolean = picomatch(patterns, { dot: true });
    return (full) => {
      const parts = partsBelow(home, full);
      return parts !== undefined && parts.some((_, i) => match(parts.slice(0, i + 1).join("/")));
    };
  };
  // The literal directory part of each include pattern: `.cache/keep/**`
  // gives `.cache/keep`. The walk enters a skipped directory on the way to it.
  const bases = globs.include.map((p) => (picomatch.scan(p) as { base: string }).base).filter((b) => b !== "");
  return {
    excluded: matcher(globs.exclude),
    included: matcher(globs.include),
    includeBelow: (full) => {
      const parts = partsBelow(home, full);
      if (parts === undefined) return false;
      const rel = parts.join("/");
      return bases.some((b) => b.startsWith(`${rel}/`));
    },
  };
}

// ── The walk ─────────────────────────────────────────────────────────────────

/** One directory entry, shaped as `node:fs`'s `Dirent`. */
export interface WalkEntry {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

/** What the walk asks of the tree it walks, passed in so one walk runs over Node's file system and over a folder held in a browser. */
export interface WalkHost {
  /** A directory's entries. Throws when it can't be read; the walk then takes nothing from it. */
  readdir(dir: string): WalkEntry[];
  /** What a symlink points at. Asked only under `followSymlinks`. */
  stat?(path: string): { isDirectory(): boolean; isFile(): boolean };
  /** The git-ignored paths below the root, absolute, ignored directories listed once. */
  ignored: { readonly size: number; has(path: string): boolean };
  /** Whether child projects end the walk. */
  boundaries: boolean;
  /** Whether a directory holds a project config. */
  isProjectBoundary(dir: string): boolean;
}

/** Walk `opts.root` under the rules in `./walk.ts`'s module doc and return the files `accept` took. */
export function walkTree(opts: WalkOptions, host: WalkHost): string[] {
  const out: string[] = [];
  const globs = compileGlobs(opts.globs);
  const { ignored, boundaries, isProjectBoundary } = host;
  const excludeDirs = new Set((opts.excludeDirs ?? []).map((d) => resolve(d)));
  const dotDirsKept = opts.walker === "audit" ? AUDIT_DOT_DIRS : new Set<string>();
  const limit = opts.limit;

  const isIgnored = (full: string): boolean => ignored.size > 0 && ignored.has(resolve(full));

  /** Take a path; false once the limit is reached. */
  const take = (full: string): boolean => {
    if (limit && out.length >= limit.max) {
      limit.truncated = true;
      return false;
    }
    out.push(full);
    return true;
  };

  const kind = (dir: string, e: WalkEntry): "dir" | "file" | undefined => {
    if (e.isDirectory()) return "dir";
    if (e.isFile()) return "file";
    if (opts.followSymlinks && host.stat && e.isSymbolicLink()) {
      try {
        const s = host.stat(join(dir, e.name));
        return s.isDirectory() ? "dir" : s.isFile() ? "file" : undefined;
      } catch {
        return undefined;
      }
    }
    return undefined;
  };

  /**
   * Walk `dir`. `probing` is true below a directory a rule skipped that the
   * walk entered only because an `include` pattern names something inside
   * it: there, only what `include` matches is taken.
   */
  const walk = (dir: string, probing: boolean): boolean => {
    let entries: WalkEntry[];
    try {
      entries = host.readdir(dir);
    } catch {
      return true;
    }
    if (opts.sorted) entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (limit?.truncated) return false;
      const full = join(dir, e.name);
      const type = kind(dir, e);
      if (type === "dir") {
        if (NEVER_ENTER.has(e.name) || excludeDirs.has(resolve(full))) continue;
        const dotSkip = e.name.startsWith(".") && !dotDirsKept.has(e.name);
        if (dotSkip && opts.takeSkippedDir?.(e.name, full)) {
          if (opts.commandExcluded?.(full)) {
            opts.onCommandExcluded?.(full);
            continue;
          }
          if (!take(full)) return false;
          continue;
        }
        const ruleSkip =
          dotSkip ||
          e.name === "dist" ||
          (isIgnored(full) && !opts.keepIgnored?.(full)) ||
          (boundaries && isProjectBoundary(full));
        if (ruleSkip || probing) {
          if (globs?.included(full)) {
            if (!walk(full, false)) return false;
          } else if (globs?.includeBelow(full)) {
            if (!walk(full, true)) return false;
          }
          continue;
        }
        if (!walk(full, false)) return false;
      } else if (type === "file") {
        const skipped =
          probing ||
          (isIgnored(full) && !opts.keepIgnored?.(full)) ||
          (globs?.excluded(full) ?? false);
        if (skipped && !globs?.included(full)) continue;
        if (!opts.accept(e.name, full)) continue;
        if (opts.commandExcluded?.(full)) {
          opts.onCommandExcluded?.(full);
          continue;
        }
        if (!take(full)) return false;
      }
    }
    return true;
  };

  walk(opts.root, false);
  return out;
}
