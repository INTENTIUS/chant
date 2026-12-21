/**
 * The one shared HCL parse for the terraform lexicon, over Node's file system
 * and core's lazy-loaded parser. The parse itself, and what each function
 * does, is `./portable/parse.ts`; each function here hands it `nodeHost`.
 */

import type { Declarable } from "@intentius/chant/declarable";
import type { Hcl2Json } from "@intentius/chant/terraform/hcl2json";
import { nodeHost } from "./node-host";
import * as portable from "./portable/parse";
import type { TerraformFile, TerraformRootModeOptions } from "./portable/parse";

export * from "./portable/parse";
export { listConfigFiles, listConfigFilesSafe } from "./files";

/** {@link portable.listTerraformFiles} over Node's file system. */
export function listTerraformFiles(dir: string, binary?: string): string[] {
  return portable.listTerraformFiles(nodeHost, dir, binary);
}

/** {@link portable.listTerragruntFiles} over Node's file system. */
export function listTerragruntFiles(dir: string): string[] {
  return portable.listTerragruntFiles(nodeHost, dir);
}

/** {@link portable.readLiveSidecarFile} over Node's file system. */
export function readLiveSidecarFile(dir: string): TerraformFile | undefined {
  return portable.readLiveSidecarFile(nodeHost, dir);
}

/** {@link portable.blocksToEntities}, with core's parser when `hcl2json` is not given. */
export async function blocksToEntities(
  files: readonly TerraformFile[],
  root: string,
  hcl2json?: Hcl2Json,
  modeOptions?: TerraformRootModeOptions,
  sidecar?: TerraformFile,
  callers: readonly string[] = [],
): Promise<Map<string, Declarable>> {
  return portable.blocksToEntities(nodeHost, files, root, hcl2json, modeOptions, sidecar, callers);
}

/** {@link portable.parseTerraformRootDir} over Node's file system. */
export async function parseTerraformRootDir(
  dir: string,
  root: string,
  hcl2json?: Hcl2Json,
  modeOptions?: TerraformRootModeOptions,
  callers: readonly string[] = [],
): Promise<Map<string, Declarable>> {
  return portable.parseTerraformRootDir(nodeHost, dir, root, hcl2json, modeOptions, callers);
}

/** {@link portable.parseTerraformRootContent}, with core's parser when `hcl2json` is not given. */
export async function parseTerraformRootContent(
  content: string,
  root: string,
  hcl2json?: Hcl2Json,
  modeOptions?: TerraformRootModeOptions,
): Promise<Map<string, Declarable>> {
  return portable.parseTerraformRootContent(nodeHost, content, root, hcl2json, modeOptions);
}
