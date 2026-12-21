/**
 * Which files of a directory are a root's configuration (chant#4457), over
 * Node's file system. The rules and the listers are `./portable/files.ts`.
 *
 * The host here is `node:fs` and `node:path` only, not `./node-host.ts`:
 * the readers that never parse HCL (`state/backend.ts`, `changed-roots.ts`,
 * the pin bundle) list files through this module and must not reach the
 * parser's loader.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as portable from "./portable/files";

const nodeFiles = { fs, path };

export * from "./portable/files";

/**
 * The configuration files directly under `dir` a root run by `binary` reads,
 * by name, in filename order. Non-recursive, matching Terraform's module
 * scoping; directories named like a file are left out. Throws when `dir`
 * cannot be read.
 */
export function listConfigFiles(dir: string, binary?: string): string[] {
  return portable.listConfigFiles(nodeFiles, dir, binary);
}

/** {@link listConfigFiles}, empty when `dir` cannot be read. */
export function listConfigFilesSafe(dir: string, binary?: string): string[] {
  return portable.listConfigFilesSafe(nodeFiles, dir, binary);
}
