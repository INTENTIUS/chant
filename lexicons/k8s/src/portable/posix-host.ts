/**
 * The reader's host over a caller's read-only file system, with POSIX paths:
 * what the browser entries of this lexicon and the helm lexicon read through.
 */
import * as posixPath from "@intentius/chant/posix-path";
import type { ReaderHost, ReaderPath, ReadOnlyFs } from "./host";

export { memoryFs } from "@intentius/chant/read-host";

/** `node:path`'s posix `basename`, with no suffix argument. */
export function basename(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

export const posixReaderPath: ReaderPath = {
  sep: "/",
  basename,
  isAbsolute: posixPath.isAbsolute,
  resolve: posixPath.resolve,
  relative: posixPath.relative,
  join: posixPath.join,
};

export function posixHost(fs: ReadOnlyFs): ReaderHost {
  return { fs, path: posixReaderPath };
}
