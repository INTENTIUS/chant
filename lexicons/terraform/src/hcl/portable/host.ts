/**
 * What the HCL reader needs from its surroundings, passed in rather than
 * imported, so the same reader runs over Node's file system (`../node-host.ts`)
 * and over a caller's in a browser (`../../browser.ts`). Nothing in this
 * folder imports a Node built-in; `../../browser.test.ts` bundles it for the
 * browser to hold that.
 */

import type { ReadOnlyFs } from "@intentius/chant/read-host";
import type { Hcl2Json } from "@intentius/chant/terraform/hcl2json";

export type { ReadOnlyFs } from "@intentius/chant/read-host";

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
