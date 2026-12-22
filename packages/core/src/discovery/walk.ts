/**
 * The one discovery walk (chant#2527).
 *
 * Every command that decides which files chant reads walks the tree here:
 * source discovery (`./files.ts`'s `findInfraFiles`, behind build, graph,
 * list, explain and lexicon detection), `chant lint`, component discovery,
 * Op discovery and the `chant audit` walk. They used to have five walkers
 * with five sets of rules. v0.80.0 warned about every file whose status the
 * convergence changes (#2571), and this module is that convergence. It is on
 * #2525's level-0 exception list.
 *
 * The rules, for every walker:
 *
 * - `node_modules` and `.git` are never entered.
 * - Dot-directories are skipped. The audit walk keeps `.github` and
 *   `.forgejo`, which hold the CI files it audits.
 * - `dist` is skipped.
 * - Git-ignored paths are skipped, nested `.gitignore` files, `.git/info/exclude`
 *   and the global excludes file included, the way git itself decides. Only
 *   paths below the scan root are asked about: when the scan root is itself
 *   ignored, nothing under it is dropped for being ignored, so building or
 *   linting an ignored directory still reads it.
 * - When the scan root is inside a chant project, a child directory holding a
 *   project config is a boundary and is not entered. A `chant.config.json`
 *   holding only lint keys is a fragment, not a project config, and is not a
 *   boundary. A `chant.config.ts` always is one, since telling a lint-only one
 *   apart would mean running it. When the scan root is outside every project,
 *   every child project is read. Op discovery always stops at child projects
 *   below its root.
 * - The project's `exclude` globs (#2519) drop what they match, and its
 *   `include` globs re-admit what `exclude` or any rule above would skip.
 *   `node_modules`, `.git` and workspace members are the exceptions: include
 *   never re-admits them.
 * - Workspace members and group matches leave the root project's walk
 *   (#2525 rule 3), and only when a workspace declaration exists. Without one nothing is loaded and
 *   nothing is excluded; see {@link workspaceMemberDirs}.
 *
 * The walk is synchronous: the audit walk it replaced was, and the glob and
 * ignore facts are gathered once before it starts.
 */

import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { findProjectConfig, findWorkspaceRoot } from "../project-root";
import { isLintOnlyFragment } from "../config";
import { partsBelow, walkTree, type DiscoveryWalker, type WalkOptions } from "./walk-tree";

export { AUDIT_DOT_DIRS, type DiscoveryWalker, type WalkOptions } from "./walk-tree";

// ── Git ──────────────────────────────────────────────────────────────────────

/**
 * The untracked paths git ignores under `root`, absolute, with fully ignored
 * directories listed once. One `git ls-files` call. A tree outside git, a
 * missing `git`, or a root that is itself ignored yields an empty set: ignore
 * rules are asked only about paths below the scan root.
 */
export function gitIgnoredBelow(root: string): Set<string> {
  let out: string;
  try {
    out = execFileSync("git", ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"], {
      cwd: root,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch {
    return new Set();
  }
  const ignored = new Set<string>();
  const abs = resolve(root);
  for (const entry of out.split("\0")) {
    if (entry === "") continue;
    const rel = entry.endsWith("/") ? entry.slice(0, -1) : entry;
    // `./` (or `.`): the scan root is itself ignored.
    if (rel === "." || rel === "") return new Set();
    ignored.add(join(abs, rel));
  }
  return ignored;
}

// ── Boundaries ───────────────────────────────────────────────────────────────

/** A directory that holds a project config: `chant.config.ts`, or a `chant.config.json` that is not a lint-only fragment. */
export function isProjectBoundary(dir: string): boolean {
  if (existsSync(join(dir, "chant.config.ts"))) return true;
  const json = join(dir, "chant.config.json");
  return existsSync(json) && !isLintOnlyFragment(json);
}

/** Whether child projects end the walk from `root`: always for Ops, otherwise when `root` is inside a project. */
export function childProjectsAreBoundaries(walker: DiscoveryWalker, root: string): boolean {
  return walker === "ops" || findProjectConfig(root).configPath !== undefined;
}

// ── Workspace members ────────────────────────────────────────────────────────

/**
 * The directories a workspace declaration moves out of the root project's
 * discovery (#2525 rule 3), absolute and strictly below `root`, or none:
 * every member's directory but the root's, and every group match
 * (`rootExclusions` in `../workspace/declaration.ts`).
 *
 * Level 0 pays for `findWorkspaceRoot`, which only tests whether a
 * `chant.workspace.json` or `.jsonc` exists from `root` up to the git root,
 * and loads nothing. Only when a declaration is found are the workspace
 * modules loaded to read it. A declaration that fails to read excludes
 * nothing here; `chant workspace ls` is where its errors are reported. This
 * is the only place discovery asks about workspaces; the walkers pass the
 * result as `excludeDirs`.
 */
export async function workspaceMemberDirs(root: string): Promise<string[]> {
  const found = findWorkspaceRoot(root);
  if (!found) return [];
  const start = resolve(root);
  const [{ readDeclaration, resolveGroups, rootExclusions }, { workingTree }] = await Promise.all([
    import("../workspace/declaration"),
    import("../workspace/tree"),
  ]);
  let dirs: string[];
  try {
    const tree = workingTree(found.dir);
    const declaration = readDeclaration(tree);
    dirs = rootExclusions(declaration, resolveGroups(declaration, tree)).map((e) => resolve(found.dir, e.dir));
  } catch {
    return [];
  }
  return dirs.filter((d) => partsBelow(start, d) !== undefined);
}

// ── Markers ──────────────────────────────────────────────────────────────────

/** The first `bytes` of a file as UTF-8, or "" when it can't be read. */
export function readHead(file: string, bytes: number): string {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    return buf.toString("utf8", 0, n);
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// ── The walk ─────────────────────────────────────────────────────────────────

/** Walk `opts.root` under the rules in the module doc and return the files `accept` took. */
export function walkDiscovery(opts: WalkOptions): string[] {
  return walkTree(opts, {
    readdir: (dir) => readdirSync(dir, { withFileTypes: true }),
    stat: (path) => statSync(path),
    ignored: gitIgnoredBelow(opts.root),
    boundaries: childProjectsAreBoundaries(opts.walker, opts.root),
    isProjectBoundary,
  });
}
