/**
 * What the workspace member reader needs from its surroundings, passed in
 * rather than imported, so the same reader runs over Node's file system
 * (`../node-host.ts`) and over a caller's in a browser (`../browser.ts`).
 */

import type { ReadOnlyFs } from "@intentius/chant/read-host";

export type { ReadOnlyFs } from "@intentius/chant/read-host";

/** The path operations the reader makes, shaped as `node:path`'s. */
export interface ReaderPath {
  sep: string;
  basename(path: string): string;
  isAbsolute(path: string): boolean;
  resolve(...paths: string[]): string;
  relative(from: string, to: string): string;
  join(...paths: string[]): string;
}

/** One directory entry, as `node:fs`'s `Dirent` answers. */
export interface ReaderEntry {
  name: string;
  isFile(): boolean;
  isDirectory(): boolean;
}

export interface ReaderHost {
  fs: ReadOnlyFs;
  path: ReaderPath;
  /** A directory's entries in one call. Unset, the reader lists and stats each name. */
  entries?: (dir: string) => ReaderEntry[];
}
