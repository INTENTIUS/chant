/**
 * `@intentius/chant-lexicon-terraform/browser`: the HCL reader with no Node
 * import, for a page that reads a folder in the browser.
 *
 * The caller hands over a read-only file system ({@link ReadOnlyFs}) and an
 * HCL parser ({@link Hcl2Json}), and gets back what `chant graph` builds for
 * the same `terraform.roots`: the entities, the warnings and the graph IR.
 * The reader is the one the Node path runs (`./hcl/portable/`), handed the
 * caller's file system in place of Node's. Lint and the state locations
 * `chant graph` adds are not read here.
 *
 * `./browser.test.ts` bundles this file for the browser and fails on any Node
 * built-in it reaches, and holds its result equal to the Node reader's.
 */

import type { Declarable } from "@intentius/chant/declarable";
import { applyDetail, type DetailLevel } from "@intentius/chant/graph-detail";
import { buildGraphIr, GRAPH_IR_VERSION, withInstanceNodes, type GraphIR } from "@intentius/chant/graph-ir";
import * as posixPath from "@intentius/chant/posix-path";
import type { Hcl2Json } from "@intentius/chant/terraform/hcl2json";
import type { TerraformRootConfig } from "./config";
import type { ReaderHost, ReadOnlyFs } from "./hcl/portable/host";
import type { CallModuleType } from "./hcl/portable/descend";
import { renderTerraformRoots } from "./hcl/portable/roots";

export type { ReadOnlyFs } from "./hcl/portable/host";
export type { Hcl2Json } from "@intentius/chant/terraform/hcl2json";
export type { GraphIR } from "@intentius/chant/graph-ir";
export type { TerraformRootConfig } from "./config";
export { TERRAFORM_BROWSER_ENTRY_FLOOR } from "./chant-floors";

export interface ReadTerraformRootsOptions {
  /** The folder, read-only. Every path the reader asks for is absolute. */
  fs: ReadOnlyFs;
  /** The HCL parser, `@cdktn/hcl2json`'s `parse` and `getReferencesInExpression`. */
  hcl2json: Hcl2Json;
  /** Absolute POSIX path of the project in `fs`; a relative root `dir` resolves against it. */
  projectRoot: string;
  /** `terraform.roots`: root name to its config, `dir` at least. */
  roots: Readonly<Record<string, TerraformRootConfig>>;
  /** `terraform.binary`. `tofu` or `choudoufu` also reads `.tofu` files. */
  binary?: string;
  /** `terraform.callModuleType`, `"local"` by default. */
  callModuleType?: CallModuleType;
  /** `terraform.moduleRoot`: where module sources may resolve. The project root by default. */
  moduleRoot?: string;
}

export interface ReadTerraformGraphOptions extends ReadTerraformRootsOptions {
  /** `chant graph --detail`, 2 by default as there. */
  detail?: DetailLevel;
}

export interface TerraformRootsRead {
  /** One entity per block, keyed `<root>/<address>` and `<root>/module.<name>/<address>`. */
  entities: Map<string, Declarable>;
  /** A root or module that was not read, and why, one line each. */
  warnings: string[];
}

export interface TerraformGraphRead extends TerraformRootsRead {
  /** The graph IR as `chant graph --format ir` prints it. */
  ir: GraphIR & { version: number };
}

function hostOf(opts: ReadTerraformRootsOptions): ReaderHost {
  return { fs: opts.fs, path: posixPath, hcl2json: () => Promise.resolve(opts.hcl2json) };
}

/** Parse each root, and the local modules it calls, into entities. */
export async function readTerraformRoots(opts: ReadTerraformRootsOptions): Promise<TerraformRootsRead> {
  return renderTerraformRoots(hostOf(opts), {
    projectRoot: opts.projectRoot,
    roots: opts.roots,
    hcl2json: opts.hcl2json,
    ...(opts.binary !== undefined ? { binary: opts.binary } : {}),
    ...(opts.callModuleType !== undefined ? { callModuleType: opts.callModuleType } : {}),
    ...(opts.moduleRoot !== undefined ? { moduleRoot: opts.moduleRoot } : {}),
  });
}

/** {@link readTerraformRoots}, and the graph IR built from the entities as `chant graph` builds it. */
export async function readTerraformGraph(opts: ReadTerraformGraphOptions): Promise<TerraformGraphRead> {
  const { entities, warnings } = await readTerraformRoots(opts);
  const ir = applyDetail(withInstanceNodes(buildGraphIr(entities, opts.projectRoot), entities), opts.detail ?? 2);
  return { entities, warnings, ir: { version: GRAPH_IR_VERSION, ...ir } };
}

function enoent(syscall: string, path: string): Error {
  return Object.assign(new Error(`ENOENT: no such file or directory, ${syscall} '${path}'`), { code: "ENOENT", syscall, path });
}

/**
 * A {@link ReadOnlyFs} over files held in memory, keyed by absolute POSIX
 * path. A directory exists when a file sits under it.
 */
export function memoryFs(files: Readonly<Record<string, string>> | Iterable<readonly [string, string]>): ReadOnlyFs {
  const entries = Symbol.iterator in files ? [...(files as Iterable<readonly [string, string]>)] : Object.entries(files);
  const texts = new Map<string, string>();
  const dirs = new Map<string, Set<string>>([["/", new Set()]]);
  for (const [raw, text] of entries) {
    const path = posixPath.resolve("/", raw);
    texts.set(path, text);
    let child = path;
    for (let parent = posixPath.resolve(child, ".."); child !== "/"; child = parent, parent = posixPath.resolve(child, "..")) {
      const names = dirs.get(parent) ?? dirs.set(parent, new Set()).get(parent)!;
      names.add(child.slice(parent === "/" ? 1 : parent.length + 1));
    }
  }
  const at = (p: string) => posixPath.resolve("/", p);
  return {
    existsSync: (p) => texts.has(at(p)) || dirs.has(at(p)),
    statSync(p) {
      const path = at(p);
      const file = texts.has(path);
      if (!file && !dirs.has(path)) throw enoent("stat", p);
      return { isFile: () => file, isDirectory: () => !file };
    },
    readdirSync(p) {
      const names = dirs.get(at(p));
      if (!names) throw enoent("scandir", p);
      return [...names].sort();
    },
    readFileSync(p) {
      const text = texts.get(at(p));
      if (text === undefined) throw enoent("open", p);
      return text;
    },
  };
}
