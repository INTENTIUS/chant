/**
 * A JSON file a package ships beside its compiled modules (a lexicon's
 * `generated/lexicon-<name>.json`), read from disk on Node and handed in by
 * the caller where there is none.
 *
 * On Node the file wins, so a check reads what it always read. In a page
 * `auditFolder` (./audit/browser.ts) hands over each lexicon's `packagedJson`
 * first: the entries and fields its checks read, under the same name.
 */

import type * as Fs from "node:fs";
import type * as Path from "node:path";
import { isNodeUnavailable, nodeBuiltin, NodeUnavailableError } from "./node-builtin";
import { moduleSourceDir } from "./module-source";

const provided = new Map<string, unknown>();

/** Hand over the file known as `name`, for {@link readPackagedJson} to return where there is no disk. */
export function providePackagedJson(name: string, data: unknown): void {
  provided.set(name, data);
}

/**
 * The parsed JSON at `relativePath` from the source directory of the module at
 * `moduleUrl`. `name` is the file's name in {@link providePackagedJson}
 * (`aws/lexicon-aws.json`). Throws when the file is missing, and
 * `NodeUnavailableError` where there is no Node and nothing was handed over.
 */
export function readPackagedJson<T>(name: string, moduleUrl: string, relativePath: string): T {
  let fs: typeof Fs;
  let path: typeof Path;
  try {
    fs = nodeBuiltin<typeof Fs>("node:fs");
    path = nodeBuiltin<typeof Path>("node:path");
  } catch (err) {
    if (!isNodeUnavailable(err)) throw err;
    if (provided.has(name)) return provided.get(name) as T;
    throw new NodeUnavailableError(`${name} was not provided`);
  }
  try {
    return JSON.parse(fs.readFileSync(path.join(moduleSourceDir(moduleUrl), relativePath), "utf-8")) as T;
  } catch (err) {
    // Node's modules without the package's files: a bundle on a worker.
    if (provided.has(name)) return provided.get(name) as T;
    throw err;
  }
}
