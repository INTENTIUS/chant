/**
 * Which files `chant plan policy <path...>` runs (#5654).
 *
 * A path is a policy file or a directory. A directory contributes the
 * TypeScript and JavaScript files directly inside it, sorted by name; test
 * files (`*.test.*`, `*.spec.*`) and declaration files are left out, and so
 * are subdirectories, which is where shared helpers go. Every file that runs
 * must export at least one plan policy, so a file that was meant to be a
 * policy and exports none is an error rather than a silent pass. A path that
 * does not exist, or that yields no files, is an error too.
 *
 * A policy file is `.ts`, `.mts`, `.js` or `.mjs` (#5664). A `.cts` or
 * `.cjs` file is refused rather than skipped, so a policy written in one
 * cannot pass by not running.
 *
 * Symbolic links (#5659). The child may read each named path, and Node's
 * permission model follows a link inside an allowed directory wherever it
 * points. So a named directory that holds a link, at any depth, whose real
 * path is outside that directory is refused, and a link that stays inside is
 * read as its target. A named path that is itself a link is read at its
 * real path: it is what the caller named.
 */
import { lstatSync, readdirSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { isInside, realOrResolved } from "../discovery/sandbox/bundle-guard";

const POLICY_FILE = /\.m?[jt]s$/;
const COMMONJS_FILE = /\.c[jt]s$/;
const LEFT_OUT = /(\.d\.(m|c)?ts|\.(test|spec)\.(m|c)?[jt]s)$/;
const EXTENSIONS = ".ts, .mts, .js or .mjs";

export class PolicyFilesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyFilesError";
  }
}

/** One policy file and the named path it came from. */
export interface PolicyFile {
  /** The file, absolute, as named or listed. */
  file: string;
  /** The named path, real path: the directory, or the file itself. The child that runs the file may read this. */
  readPath: string;
  /** The directory the file's imports may come from: the named directory, or a named file's own directory. */
  bundleRoot: string;
}

/** Every link under `dir` whose real path is outside `root`, as `<link> -> <target>`. */
function linksOutside(dir: string, root: string, out: string[]): void {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isSymbolicLink()) {
      const target = realOrResolved(full);
      if (!isInside(target, root)) out.push(`${full} -> ${safeReadlink(full) ?? target}`);
    } else if (e.isDirectory()) {
      linksOutside(full, root, out);
    }
  }
}

function safeReadlink(path: string): string | undefined {
  try {
    return readlinkSync(path);
  } catch {
    return undefined;
  }
}

/** The policy files `paths` name, in order, each once, with what each may read. */
export function resolvePolicyPaths(paths: readonly string[], cwd: string = process.cwd()): PolicyFile[] {
  if (paths.length === 0) throw new PolicyFilesError("name at least one policy file or directory");
  const out: PolicyFile[] = [];
  const seen = new Set<string>();
  const add = (f: PolicyFile): void => {
    if (!seen.has(f.file)) {
      seen.add(f.file);
      out.push(f);
    }
  };
  for (const given of paths) {
    const abs = resolve(cwd, given);
    let real: string;
    let isDir: boolean;
    try {
      real = realpathSync(abs);
      isDir = statSync(real).isDirectory();
    } catch {
      throw new PolicyFilesError(`${given} does not exist`);
    }
    if (!isDir) {
      if (COMMONJS_FILE.test(real) && !LEFT_OUT.test(real)) {
        throw new PolicyFilesError(`${given} is a CommonJS file; a policy is a ${EXTENSIONS} file`);
      }
      if (!POLICY_FILE.test(real) || LEFT_OUT.test(real)) {
        throw new PolicyFilesError(`${given} is not a policy file: a policy is a ${EXTENSIONS} file`);
      }
      add({ file: abs, readPath: real, bundleRoot: resolve(real, "..") });
      continue;
    }
    const escaping: string[] = [];
    linksOutside(real, real, escaping);
    if (escaping.length > 0) {
      throw new PolicyFilesError(
        `${given} holds a symbolic link to a path outside it, which a policy could read through: ${escaping.join(", ")}. Remove the link or copy what it points to into the directory`,
      );
    }
    const files: string[] = [];
    for (const e of readdirSync(real, { withFileTypes: true })) {
      if (LEFT_OUT.test(e.name)) continue;
      const full = join(real, e.name);
      let isFile = e.isFile();
      if (e.isSymbolicLink()) {
        // Inside the directory, checked above: read as its target.
        try {
          isFile = lstatSync(realpathSync(full)).isFile();
        } catch {
          isFile = false;
        }
      }
      if (!isFile) continue;
      if (COMMONJS_FILE.test(e.name)) {
        throw new PolicyFilesError(`${given} holds ${e.name}, a CommonJS file; a policy is a ${EXTENSIONS} file, and a helper goes in a subdirectory`);
      }
      if (POLICY_FILE.test(e.name)) files.push(e.name);
    }
    files.sort();
    if (files.length === 0) throw new PolicyFilesError(`${given} holds no policy files (${EXTENSIONS})`);
    for (const f of files) add({ file: join(abs, f), readPath: real, bundleRoot: real });
  }
  return out;
}

/** The absolute policy files `paths` name, in order, each once. */
export function resolvePolicyFiles(paths: readonly string[], cwd: string = process.cwd()): string[] {
  return resolvePolicyPaths(paths, cwd).map((f) => f.file);
}
