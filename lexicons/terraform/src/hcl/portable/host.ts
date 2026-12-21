/**
 * What the HCL reader needs from its surroundings, passed in rather than
 * imported, so the same reader runs over Node's file system (`../node-host.ts`)
 * and over a caller's in a browser (`../../browser.ts`). Nothing in this
 * folder imports a Node built-in; `../../browser.test.ts` bundles it for the
 * browser to hold that.
 */

import type { Hcl2Json } from "@intentius/chant/terraform/hcl2json";

/**
 * The read-only, synchronous file-system calls the reader makes, named and
 * shaped as `node:fs`'s so that module satisfies it as it is. Paths are
 * absolute, as the reader resolves them; a call on a missing path throws, as
 * Node's does.
 */
export interface ReadOnlyFs {
  existsSync(path: string): boolean;
  statSync(path: string): { isFile(): boolean; isDirectory(): boolean };
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: "utf-8"): string;
}

/** The path operations the reader makes, shaped as `node:path`'s. */
export interface ReaderPath {
  isAbsolute(path: string): boolean;
  resolve(...paths: string[]): string;
  relative(from: string, to: string): string;
  join(...paths: string[]): string;
}

export interface ReaderHost {
  fs: ReadOnlyFs;
  path: ReaderPath;
  /** The parser a call uses when it was handed none. Called only when one is needed. */
  hcl2json: () => Promise<Hcl2Json>;
}
