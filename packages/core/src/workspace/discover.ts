/**
 * `chant workspace graph <dir> --discover` (#5095): the graph of a directory
 * that has no `chant.workspace.json`, read as if a declaration listed what
 * the kinds' probes find there. Nothing is written inside the directory.
 *
 * The walk visits every directory under `<dir>`, leaving out `node_modules`
 * and directories whose names start with a dot (`.git` among them), and
 * resolves each with {@link resolveKind}, by probe and precedence. What it
 * finds becomes a declaration held in memory, which {@link discoveredTree}
 * lays over the files as `chant.workspace.json` at the root. The read then
 * goes through the same path as a declared one: the same plan, reader
 * projects, member cache and composition.
 *
 * A claimed directory is a member unless one of these holds, and each case is
 * listed in `discovered` with its outcome:
 *
 * - `tie`: two or more kinds share the highest precedence, or two packages'
 *   kinds of one name both claim it (#5598). It is not read.
 * - `module`: a `.tf` file under `<dir>` calls it through a local `source`
 *   (`./` or `../`) in a `module` block, so it is a module, read with the root
 *   that calls it.
 * - `inside-member`: it sits inside another member's directory. Members don't
 *   nest (#2524 D2), except inside the root member `.`.
 *
 * Kinds come from the built-in kinds and from the `@intentius` packages that
 * publish a `./workspace-kinds` file and are installed beside the running
 * chant ({@link discoveryKinds}). A `node_modules` inside `<dir>` supplies
 * none, so discovering a directory loads no package it carries.
 *
 * A member's name comes from its path relative to `<dir>`
 * ({@link discoveredMemberNames}), so it stays the same across revisions.
 */

import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { CHANT_INSTALL, dataExportTarget } from "./class-data";
import { WorkspaceReadError } from "./declaration";
import { createKindRegistry, KINDS_SUBPATH, readPackageKinds, type MemberKind } from "./kinds";
import { gitTop, gitTree, joinPath, resolveCommit, workingTree, type WorkspaceTree } from "./tree";
import type { LocatedWorkspace } from "./which-chant";
import { workspaceNameOf, type DiscoveryKinds, type KindPackage } from "./discover-core";

export {
  type DiscoveryOutcome, type DiscoveredEntry, type KindPackage, type DiscoveryKinds, localModuleSources,
  discoveredMemberNames, type Discovery, discover, DISCOVERED_DECLARATION, discoveredTree, declares,
} from "./discover-core";

/** Paths are kept with `/`, as a tree's are. */
const toPosix = (p: string) => p.split("\\").join("/");

/**
 * Every `@intentius` package that publishes `./workspace-kinds`, found the way
 * Node resolves a bare import from `from`: in `node_modules/@intentius` of
 * `from` and each directory above it, the nearest copy of a name winning.
 * Sorted by name.
 */
export function kindPackagesBeside(from: string = CHANT_INSTALL): KindPackage[] {
  const found = new Map<string, KindPackage>();
  for (let at = resolve(from); ; at = dirname(at)) {
    const scope = join(at, "node_modules", "@intentius");
    let names: string[] = [];
    try {
      names = readdirSync(scope);
    } catch {
      // No scope here.
    }
    for (const n of names.sort()) {
      const dir = join(scope, n);
      try {
        const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf-8")) as Record<string, unknown>;
        if (typeof pkg.name !== "string" || typeof pkg.version !== "string" || found.has(pkg.name)) continue;
        if (typeof dataExportTarget(pkg, KINDS_SUBPATH) !== "string") continue;
        found.set(pkg.name, { package: pkg.name, version: pkg.version, dir });
      } catch {
        // Not a package, or not readable: it supplies nothing.
      }
    }
    if (dirname(at) === at) break;
  }
  return [...found.values()].sort((a, b) => (a.package < b.package ? -1 : 1));
}

/**
 * The registry a discovery reads with: the built-in kinds and every kind the
 * packages beside the running chant supply. A name two packages both supply
 * is kept once for each, as `loadKindRegistry` keeps it (#5598): a directory
 * the probes of both claim is a tie, and one that only one of them claims is a
 * member with `kindPackage` naming that package. Never throws.
 */
export function discoveryKinds(from: string = CHANT_INSTALL): DiscoveryKinds {
  const packages = kindPackagesBeside(from);
  const problems: string[] = [];
  const extra: MemberKind[] = [];
  for (const p of packages) {
    const read = readPackageKinds(p.dir, p.package);
    problems.push(...read.problems);
    extra.push(...read.kinds);
  }
  return { registry: createKindRegistry(extra), packages, problems };
}

/** The workspace name a discovered read gives `dir`: its base name, made a valid name. */
export function discoveredWorkspaceName(dir: string): string {
  return workspaceNameOf(basename(dir));
}

/**
 * The working tree under `root` without the symbolic links to directories, so
 * the walk stays inside `root` and can't go round a loop. A link to a file is
 * kept.
 */
function withoutDirLinks(tree: WorkspaceTree, root: string): WorkspaceTree {
  return {
    ...tree,
    list: (path) =>
      tree.list(path)?.filter((e) => {
        if (e.type !== "dir") return true;
        try {
          return !lstatSync(join(root, ...joinPath(path, e.name).split("/"))).isSymbolicLink();
        } catch {
          return false;
        }
      }),
  };
}

/**
 * Where a discovered read of `dir` reads: the working tree, or for `at` the
 * commit's tree under `dir`, before the declaration is laid over it. Throws
 * a {@link WorkspaceReadError}: for `at`, `not-a-git-repository` and
 * `revision-unknown`.
 */
export function locateDiscovered(dir: string, at?: string): Omit<LocatedWorkspace, "tree"> & { base: WorkspaceTree } {
  const rootOnDisk = resolve(dir);
  const top = gitTop(rootOnDisk);
  const rel = top ? toPosix(relative(top, realpathSync(rootOnDisk))) : undefined;
  const root = rel === undefined || rel.startsWith("..") ? rootOnDisk : rel === "" ? "." : rel;
  if (at === undefined) return { base: withoutDirLinks(workingTree(rootOnDisk), rootOnDisk), root, rootOnDisk, at: null, top };
  if (!top) throw new WorkspaceReadError("not-a-git-repository", "--at reads git objects, and this directory is not in a git repository");
  const commit = resolveCommit(top, at);
  if (!commit) throw new WorkspaceReadError("revision-unknown", `--at ${at} names no commit in this repository`);
  return { base: gitTree(top, commit, root === "." ? "" : root), root, rootOnDisk, at: commit, top };
}
