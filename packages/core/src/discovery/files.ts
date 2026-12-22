import { open } from "node:fs/promises";
import { relative, sep, isAbsolute } from "node:path";
// @ts-ignore — picomatch has no types declaration
import picomatch from "picomatch";
import { resolveDiscoveryGlobs, type DiscoveryGlobs } from "../config";
import { headHasDiscoveryMarker, isSourceFileName, SKIP_MARKER_HEAD_BYTES } from "./source-file";
import { readHead, walkDiscovery, workspaceMemberDirs } from "./walk";

export { GENERATED_MARKER, SKIP_MARKER, hasSkipMarker, isSourceFileName } from "./source-file";

/**
 * Whether a file's head carries the {@link GENERATED_MARKER} or the
 * {@link SKIP_MARKER}. Reads only the head. The generated marker is looked for
 * in the first 256 bytes, as it always was.
 */
export async function hasDiscoveryMarker(file: string): Promise<boolean> {
  let fh;
  try {
    fh = await open(file, "r");
    const { buffer, bytesRead } = await fh.read({ buffer: Buffer.alloc(SKIP_MARKER_HEAD_BYTES), position: 0 });
    return headHasDiscoveryMarker(buffer.toString("utf8", 0, bytesRead));
  } catch {
    return false;
  } finally {
    await fh?.close();
  }
}

/** Whether a file's head carries the {@link GENERATED_MARKER} or the {@link SKIP_MARKER}. The synchronous form of {@link hasDiscoveryMarker}. */
export function hasDiscoveryMarkerSync(file: string): boolean {
  return headHasDiscoveryMarker(readHead(file, SKIP_MARKER_HEAD_BYTES));
}

/**
 * Compile a project's `exclude`/`include` globs (#2519) into a predicate that
 * is true for a file discovery must skip, or `undefined` when there is nothing
 * to skip.
 *
 * Each pattern is matched, with picomatch and dot files included, against the
 * file's path relative to `globs.root` (forward slashes) and against the path
 * of every directory above it, so a pattern naming a directory covers
 * everything under it. A file is skipped when some `exclude` pattern matches
 * and no `include` pattern does: `include` always wins. Files outside
 * `globs.root` are never skipped. The discovery walk (`./walk.ts`) applies the
 * same rule, and also lets `include` re-admit what its default rules skip.
 */
export function compileDiscoveryFilter(globs: DiscoveryGlobs | undefined): ((file: string) => boolean) | undefined {
  if (!globs || globs.exclude.length === 0) return undefined;
  const excluded = picomatch(globs.exclude, { dot: true });
  const included = globs.include.length > 0 ? picomatch(globs.include, { dot: true }) : () => false;
  return (file: string): boolean => {
    const rel = relative(globs.root, file);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
    const parts = rel.split(sep);
    const candidates = parts.map((_, i) => parts.slice(0, i + 1).join("/"));
    return candidates.some((c) => excluded(c)) && !candidates.some((c) => included(c));
  };
}

/** Options for {@link findInfraFiles}. */
export interface FindInfraFilesOptions {
  /**
   * The project's discovery globs. Omitted, they are read from the project
   * config `path` belongs to ({@link resolveDiscoveryGlobs}); `null` applies none.
   */
  globs?: DiscoveryGlobs | null;
}

/**
 * Find every TypeScript infrastructure file under `path`, through the one
 * discovery walk (`./walk.ts`, #2527): test and spec files, chant-generated
 * files, skip-marked files and whatever the walk's rules and the project's
 * globs skip are left out. Walked from the root of a project with no
 * `sourceDir`, its top-level `scripts/` and `migrations/` are left out too (#4794, #4921,
 * `ROOT_SOURCE_EXCLUDES`), unless `include` brings it back.
 */
export async function findInfraFiles(path: string, options?: FindInfraFilesOptions): Promise<string[]> {
  const globs = options?.globs === null ? undefined : (options?.globs ?? (await resolveDiscoveryGlobs(path, { sourceWalk: true })));
  return walkDiscovery({
    walker: "source",
    root: path,
    globs,
    excludeDirs: await workspaceMemberDirs(path),
    accept: (name, full) => isSourceFileName(name) && !hasDiscoveryMarkerSync(full),
  });
}

/**
 * Find the files under `path` that `accept` wants, through the same walk and
 * the same project globs as {@link findInfraFiles}: a lexicon that reads
 * source of its own beside the TypeScript (the sql lexicon's `.sql` files)
 * sees exactly the tree source discovery sees, so `dist`, git-ignored paths,
 * child projects and the project's `exclude` globs are left out for it too.
 */
export async function findSourceFiles(path: string, accept: (name: string, full: string) => boolean, options?: FindInfraFilesOptions): Promise<string[]> {
  const globs = options?.globs === null ? undefined : (options?.globs ?? (await resolveDiscoveryGlobs(path, { sourceWalk: true })));
  return walkDiscovery({
    walker: "source",
    root: path,
    globs,
    excludeDirs: await workspaceMemberDirs(path),
    accept,
  });
}
