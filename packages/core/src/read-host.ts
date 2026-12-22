/**
 * The read-only file system a reader is handed in place of `node:fs`, so one
 * reader runs over a disk and over a folder a page holds. The lexicons'
 * `./browser` entries and `./workspace/browser.ts` read through it. No Node
 * import.
 */

import * as posixPath from "./posix-path";
import type { WorkspaceTree } from "./workspace/tree-path";

/**
 * The read-only, synchronous file-system calls a member reader makes, named and
 * shaped as `node:fs`'s so that module satisfies it as it is. Paths are
 * absolute, as the readers resolve them; a call on a missing path throws, as
 * Node's does.
 */
export interface ReadOnlyFs {
  existsSync(path: string): boolean;
  statSync(path: string): { isFile(): boolean; isDirectory(): boolean };
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: "utf-8"): string;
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

/**
 * The files under `root`, an absolute POSIX path in `fs`, as the workspace
 * code reads them: by paths relative to it.
 *
 * `fs` holds text, so a file whose bytes were not UTF-8 is known here only by
 * the replacement characters it decoded to. `bytes` throws for it: the digest
 * of the text would not be the file's.
 */
export function treeOf(fs: ReadOnlyFs, root: string): WorkspaceTree {
  const at = (path: string) => (path === "" ? root : posixPath.join(root, path));
  const stat = (path: string): "file" | "dir" | undefined => {
    try {
      const s = fs.statSync(at(path));
      return s.isDirectory() ? "dir" : s.isFile() ? "file" : undefined;
    } catch {
      return undefined;
    }
  };
  const read = (path: string) => fs.readFileSync(at(path), "utf-8");
  return {
    label: "",
    stat,
    list(path) {
      let names: string[];
      try {
        names = fs.readdirSync(at(path));
      } catch {
        return undefined;
      }
      return names.flatMap((name) => {
        const type = stat(path === "" ? name : `${path}/${name}`);
        return type ? [{ name, type }] : [];
      });
    },
    read,
    bytes(path) {
      const text = read(path);
      if (text.includes("\uFFFD")) throw new Error(`${path} is not UTF-8 text, and this file system holds text`);
      return new TextEncoder().encode(text);
    },
  };
}
