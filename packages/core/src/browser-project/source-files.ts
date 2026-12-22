/**
 * The files `chant graph` loads, picked from a folder held in memory: the walk
 * of `findInfraFiles` (../discovery/files.ts) and `discoverOps`
 * (../op/discover.ts) over a {@link ReadOnlyFs}. No Node import.
 *
 * Git is not asked. A path is ignored when a `.gitignore` in the listing says
 * so, from the repository root down. Two differences follow: a TRACKED file a
 * pattern matches is left out here and loaded by the command, and
 * `.git/info/exclude` and a person's global excludes are not read.
 */

// @ts-ignore — picomatch has no types declaration
import picomatch from "picomatch";
import { isLintOnlyFragmentText } from "../discovery/config-fragment";
import { discoveryGlobsOf } from "../discovery/globs";
import { searchProjectConfig } from "../discovery/project-config";
import { headHasDiscoveryMarker, isSourceFileName, SKIP_MARKER_HEAD_BYTES } from "../discovery/source-file";
import { walkTree, type WalkEntry } from "../discovery/walk-tree";
import { isOpFileName } from "../op/exported-ops";
import { basename, dirname, join, relative, resolve } from "../posix-path";
import type { ReadOnlyFs } from "../read-host";

export interface SourceFilesOptions {
  /** Absolute POSIX path of the directory `chant graph` would be given. */
  projectRoot: string;
  /** The evaluated config: `exclude`, `include` and `sourceDir` are read. */
  config: Record<string, unknown>;
  /** Absolute paths of the directories a workspace declaration gives to other members. */
  excludeDirs?: readonly string[];
}

const readable = <T>(read: () => T, otherwise: T): T => {
  try {
    return read();
  } catch {
    return otherwise;
  }
};

const isLintFragment = (fs: ReadOnlyFs, path: string): boolean => path.endsWith(".json") && readable(() => isLintOnlyFragmentText(fs.readFileSync(path, "utf-8")), false);

const configAbove = (fs: ReadOnlyFs, dir: string) => searchProjectConfig(dir, { exists: (p) => fs.existsSync(p), dirname, join, resolve });

/** The project config `dir` belongs to, lint-only fragments skipped (`findProjectConfigPastFragments` in ../config.ts). */
function projectConfigOf(fs: ReadOnlyFs, start: string): { dir: string; configPath?: string } {
  let found = configAbove(fs, start);
  while (found.configPath && isLintFragment(fs, found.configPath) && dirname(found.dir) !== found.dir) found = configAbove(fs, dirname(found.dir));
  return found;
}

// ── .gitignore ───────────────────────────────────────────────────────────────

interface IgnoreRule {
  negated: boolean;
  dirOnly: boolean;
  /** Takes a path relative to the `.gitignore`'s directory. */
  matches(path: string): boolean;
}

function ignoreRules(text: string): IgnoreRule[] {
  return text.split(/\r?\n/).flatMap((line) => {
    let pattern = line.replace(/(?<!\\)\s+$/, "");
    if (pattern === "" || pattern.startsWith("#")) return [];
    const negated = pattern.startsWith("!");
    if (negated) pattern = pattern.slice(1);
    const dirOnly = pattern.endsWith("/");
    if (dirOnly) pattern = pattern.slice(0, -1);
    // A slash before the end anchors the pattern to this directory; without one it names an entry at any depth.
    const anchored = pattern.includes("/");
    const glob = pattern.replace(/^\//, "").replace(/\/\*\*$/, "/**/*");
    if (glob === "") return [];
    const match: (p: string) => boolean = picomatch(glob, { dot: true, nobrace: true, noextglob: true });
    return [{ negated, dirOnly, matches: (path: string) => match(anchored ? path : basename(path)) }];
  });
}

/** The paths the listing's `.gitignore` files ignore below `root`, asked one at a time as the walk meets them. */
export function ignoredBelow(fs: ReadOnlyFs, root: string): { size: number; has(path: string): boolean } {
  let top = root;
  while (!fs.existsSync(join(top, ".git")) && dirname(top) !== top) top = dirname(top);
  if (!fs.existsSync(join(top, ".git"))) top = "/";

  const rules = new Map<string, IgnoreRule[]>();
  const rulesIn = (dir: string): IgnoreRule[] => {
    let of = rules.get(dir);
    if (!of) rules.set(dir, (of = readable(() => ignoreRules(fs.readFileSync(join(dir, ".gitignore"), "utf-8")), [])));
    return of;
  };
  /** The nearest `.gitignore` with a pattern for the path decides, by its last one. */
  const has = (path: string): boolean => {
    const isDir = readable(() => fs.statSync(path).isDirectory(), false);
    for (let dir = dirname(path); ; dir = dirname(dir)) {
      const rule = rulesIn(dir).filter((r) => (!r.dirOnly || isDir) && r.matches(relative(dir, path))).at(-1);
      if (rule) return !rule.negated;
      if (dir === top || dirname(dir) === dir) return false;
    }
  };
  // Under a root that is itself ignored nothing is dropped for being ignored.
  for (let dir = root; dir !== top; dir = dirname(dir)) if (has(dir)) return { size: 0, has: () => false };
  return { size: 1, has };
}

// ── The walks ────────────────────────────────────────────────────────────────

function walk(fs: ReadOnlyFs, root: string, walker: "source" | "ops", opts: SourceFilesOptions, named: (name: string) => boolean): string[] {
  const { dir, configPath } = projectConfigOf(fs, root);
  const hasMarker = (path: string): boolean => {
    const text = readable(() => fs.readFileSync(path, "utf-8"), "");
    // The head is counted in bytes, as it is read from disk.
    return headHasDiscoveryMarker(new TextDecoder().decode(new TextEncoder().encode(text.slice(0, SKIP_MARKER_HEAD_BYTES)).subarray(0, SKIP_MARKER_HEAD_BYTES)));
  };
  return walkTree(
    {
      walker,
      root,
      globs: configPath ? discoveryGlobsOf(opts.config, { dir, startDir: root, sourceWalk: walker === "source" }) : undefined,
      excludeDirs: opts.excludeDirs,
      accept: (name, full) => named(name) && !hasMarker(full),
    },
    {
      readdir: (path) =>
        fs.readdirSync(path).map((name): WalkEntry => {
          const stat = readable(() => fs.statSync(join(path, name)), undefined);
          return { name, isDirectory: () => stat?.isDirectory() ?? false, isFile: () => stat?.isFile() ?? false, isSymbolicLink: () => false };
        }),
      ignored: ignoredBelow(fs, root),
      boundaries: walker === "ops" || configAbove(fs, root).configPath !== undefined,
      isProjectBoundary: (path) => {
        if (fs.existsSync(join(path, "chant.config.ts"))) return true;
        const json = join(path, "chant.config.json");
        return fs.existsSync(json) && !isLintFragment(fs, json);
      },
    },
  );
}

/**
 * The project's source files, absolute, as `chant graph <projectRoot>` picks
 * them. Bundle and evaluate each, and hand them to `projectGraph` in this order.
 */
export function sourceFilesOf(fs: ReadOnlyFs, opts: SourceFilesOptions): string[] {
  return walk(fs, resolve("/", opts.projectRoot), "source", opts, isSourceFileName);
}

/**
 * The project's Op files that {@link sourceFilesOf} does not return, absolute:
 * `*.op.ts` from the nearest directory at or above the project root holding a
 * config, else the repository root, else the project root. The ones above
 * `projectRoot` have no path relative to it without `..`, which `projectGraph` takes.
 */
export function opFilesOf(fs: ReadOnlyFs, opts: SourceFilesOptions): string[] {
  const projectRoot = resolve("/", opts.projectRoot);
  let root: string | undefined;
  for (let dir = projectRoot; root === undefined; dir = dirname(dir)) {
    if (["chant.config.ts", "chant.config.json", ".git"].some((name) => fs.existsSync(join(dir, name)))) root = dir;
    else if (dirname(dir) === dir) root = projectRoot;
  }
  const source = new Set(sourceFilesOf(fs, opts));
  return walk(fs, root, "ops", opts, isOpFileName).filter((f) => !source.has(f));
}
