/**
 * What the cloudformation and cdk member reader needs from its surroundings, passed in rather than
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
  join(...paths: string[]): string;
  basename(path: string, ext?: string): string;
  extname(path: string): string;
}

export interface ReaderHost {
  fs: ReadOnlyFs;
  path: ReaderPath;
}

function basename(path: string, ext?: string): string {
  const trimmed = path.replace(/\/+$/, "");
  const name = trimmed.slice(trimmed.lastIndexOf("/") + 1);
  return ext && name !== ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name;
}

function extname(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}

/** `node:path`'s posix form of these, over core's import-free one. */
export const posixReaderPath: ReaderPath = {
  join: posixPath.join,
  basename,
  extname,
};
