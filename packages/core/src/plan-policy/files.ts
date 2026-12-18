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
 */
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const POLICY_FILE = /\.(m|c)?[jt]s$/;
const LEFT_OUT = /(\.d\.(m|c)?ts|\.(test|spec)\.(m|c)?[jt]s)$/;

export class PolicyFilesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PolicyFilesError";
  }
}

/** The absolute policy files `paths` name, in order, each once. */
export function resolvePolicyFiles(paths: readonly string[], cwd: string = process.cwd()): string[] {
  if (paths.length === 0) throw new PolicyFilesError("name at least one policy file or directory");
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (file: string): void => {
    if (!seen.has(file)) {
      seen.add(file);
      out.push(file);
    }
  };
  for (const given of paths) {
    const abs = resolve(cwd, given);
    let isDir: boolean;
    try {
      isDir = statSync(abs).isDirectory();
    } catch {
      throw new PolicyFilesError(`${given} does not exist`);
    }
    if (!isDir) {
      if (!POLICY_FILE.test(abs) || LEFT_OUT.test(abs)) {
        throw new PolicyFilesError(`${given} is not a policy file: a policy is a .ts, .mts, .js or .mjs file`);
      }
      add(abs);
      continue;
    }
    const files = readdirSync(abs, { withFileTypes: true })
      .filter((e) => e.isFile() && POLICY_FILE.test(e.name) && !LEFT_OUT.test(e.name))
      .map((e) => e.name)
      .sort();
    if (files.length === 0) throw new PolicyFilesError(`${given} holds no policy files (.ts, .mts, .js or .mjs)`);
    for (const f of files) add(join(abs, f));
  }
  return out;
}
