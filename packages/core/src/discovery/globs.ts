/**
 * A project's discovery globs, from its evaluated config. No Node import, so
 * the same rule picks files over a folder held in a browser
 * (../browser-project/source-files.ts).
 */

/**
 * The top-level directories a root build leaves out (#4794): a project with
 * no `sourceDir`, built from its own root, does not load `scripts/`, where a
 * script that runs on load (prints and exits) would take the build's place,
 * nor `migrations/` (#4921), whose `.sql` files are `ALTER`s of objects
 * declared elsewhere and whose backfill scripts run on load too. Matched
 * against the path relative to the project root, so only the project's own
 * top-level directories are skipped. The config's `include` brings one back.
 * Test and spec files are left out of every build already
 * (`isSourceFileName`).
 */
export const ROOT_SOURCE_EXCLUDES: readonly string[] = ["scripts", "migrations"];

/** A project's discovery globs (#2519) and the directory they are relative to. */
export interface DiscoveryGlobs {
  /** The directory holding the config that declared the globs. */
  root: string;
  exclude: string[];
  include: string[];
}

/**
 * The globs of a project whose config sits in `dir` (absolute), for a walk
 * that starts at `startDir` (absolute). `undefined` when none apply.
 */
export function discoveryGlobsOf(
  config: { exclude?: string[]; include?: string[]; sourceDir?: unknown },
  walk: { dir: string; startDir: string; sourceWalk?: boolean },
): DiscoveryGlobs | undefined {
  // #4794: a source walk from the root of a project with no sourceDir (a root build) leaves out ROOT_SOURCE_EXCLUDES.
  const rootBuild = walk.sourceWalk === true && config.sourceDir === undefined && walk.startDir === walk.dir;
  const exclude = [...(config.exclude ?? []), ...(rootBuild ? ROOT_SOURCE_EXCLUDES : [])];
  const include = config.include ?? [];
  if (exclude.length === 0 && include.length === 0) return undefined;
  return { root: walk.dir, exclude, include };
}
