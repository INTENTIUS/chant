/**
 * What the pulumi member reader needs from its surroundings, passed in rather than
 * imported, so one reader runs over Node's file system (`./workspace-member.ts`)
 * and over a caller's in a browser (`./browser.ts`). No Node import here.
 *
 * The path shapes are those of the terraform lexicon's `./hcl/portable/host.ts`,
 * repeated because one lexicon does not depend on another.
 */
import * as posixPath from "@intentius/chant/posix-path";
import type { ReadOnlyFs } from "@intentius/chant/read-host";

export { memoryFs, type ReadOnlyFs } from "@intentius/chant/read-host";

/** The path operations the reader makes, shaped as `node:path`'s. */
export interface ReaderPath {
  isAbsolute(path: string): boolean;
  resolve(...paths: string[]): string;
  join(...paths: string[]): string;
  dirname(path: string): string;
  basename(path: string): string;
}

export interface ReaderHost {
  fs: ReadOnlyFs;
  path: ReaderPath;
}

function basename(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/** `node:path`'s posix form of these, over core's import-free one. */
export const posixReaderPath: ReaderPath = {
  isAbsolute: posixPath.isAbsolute,
  resolve: posixPath.resolve,
  join: posixPath.join,
  dirname: (path) => posixPath.resolve(path, ".."),
  basename,
};
