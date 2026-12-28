/**
 * Where a CI product's command finds its config file: the nearest one from
 * the directory it runs in up to the repository's root, which is the first
 * directory that holds `.git`. Outside a repository only the directory itself
 * is looked in, so a stray file above it never configures a run.
 *
 * ```ts
 * const found = findProductConfig(process.cwd(), { names: ["acme.yml", "acme.yaml"], product });
 * if (found?.notice) console.error(found.notice);
 * ```
 *
 * A config that sits above the directory carries a `notice` naming it, which
 * the command prints on stderr. Paths inside the config stay relative to
 * `dir`, where the file is.
 */

import { existsSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { CiProduct } from "./contract";
import { olderProductDefault, productDefault } from "./defaults";

export interface FindProductConfigOptions {
  /** The file names, in the order they are looked for. */
  names: readonly string[];
  product: CiProduct;
  /** What two of the names in one directory are: refused (the default), or the first one taken. */
  several?: "refuse" | "first";
}

export interface FoundProductConfig {
  /** The file. */
  path: string;
  /** Its directory. */
  dir: string;
  /** The line to print when the file is not in the directory the command runs in. */
  notice?: string;
}

/** Two config files in one directory. */
export class ProductConfigLookupError extends Error {}

/** The directories a config is looked for in, nearest first. */
export function productConfigDirs(cwd: string, lookup: "repository" | "directory" = "repository"): string[] {
  const dirs = [resolve(cwd)];
  if (lookup === "directory") return dirs;
  // A worktree's and a submodule's .git is a file.
  while (!existsSync(join(dirs.at(-1)!, ".git"))) {
    const parent = dirname(dirs.at(-1)!);
    if (parent === dirs.at(-1)) return dirs.slice(0, 1);
    dirs.push(parent);
  }
  return dirs;
}

/** Whether `path` is a file, or a link to one. A directory of the config's name is no config. */
function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The config file a command run in `cwd` uses, or undefined when there is none. */
export function findProductConfig(cwd: string, options: FindProductConfigOptions): FoundProductConfig | undefined {
  const { names, product } = options;
  const id = "config.lookup";
  const dirs = productConfigDirs(cwd, productDefault<"repository" | "directory">(id, product));
  for (const dir of dirs) {
    const here = names.filter((n) => isFile(join(dir, n)));
    if (here.length === 0) continue;
    if (here.length > 1 && options.several !== "first") throw new ProductConfigLookupError(`${dir} has ${here.join(" and ")}; keep one`);
    const path = join(dir, here[0]!);
    if (dir === dirs[0]) return { path, dir };
    const shown = relative(dirs[0]!, path).split(sep).join("/");
    const before = olderProductDefault(id, product) === "directory" ? `; before, a run here used no config` : "";
    return { path, dir, notice: `${product}: using ${shown}${before}` };
  }
  return undefined;
}
