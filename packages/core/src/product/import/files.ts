/** What the platform readers (`./spacelift.ts`, `./env0.ts`) share: opening a repository's YAML, and reading a path in it (#5710). */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseYAMLDocument } from "../../yaml";

export type Doc = Record<string, unknown>;
export const isMap = (v: unknown): v is Doc => v !== null && typeof v === "object" && !Array.isArray(v);

/** A file that could not be read as settings. The reader carries on without it; the product decides whether that stops the import. */
export interface ReadProblem {
  file: string;
  kind: "missing" | "not-yaml" | "not-a-map";
  /** `<file> is not YAML: …`. */
  message: string;
}

/** The settings in `file`, `{}` for an empty file, or undefined with the problem listed. */
export function readSettings(repo: string, file: string, problems: ReadProblem[]): Doc | undefined {
  const fail = (kind: ReadProblem["kind"], message: string): undefined => void problems.push({ file, kind, message: `${file} ${message}` });
  if (!existsSync(join(repo, file))) return fail("missing", "is not in the repository");
  let value: unknown;
  try {
    value = parseYAMLDocument(readFileSync(join(repo, file), "utf-8"));
  } catch (e) {
    return fail("not-yaml", `is not YAML: ${(e as Error).message}`);
  }
  if (value === null || value === undefined) return {};
  return isMap(value) ? value : fail("not-a-map", "is not a map of settings");
}

/** The first of `names` in the repository. */
export const firstPresent = (repo: string, names: readonly string[]): string | undefined => names.find((n) => existsSync(join(repo, n)));

/** A directory as a path from the repository's root: `./envs/dev/` is `envs/dev`, the root is `.`. Undefined when it leaves the repository. */
export function repoPath(dir: unknown): string | undefined {
  if (typeof dir !== "string") return undefined;
  const parts = dir.trim().split("/").filter((p) => p !== "" && p !== ".");
  if (dir.trim().startsWith("/") || parts.includes("..")) return undefined;
  return parts.length > 0 ? parts.join("/") : ".";
}

/** Where a platform's hook runs: before or after a run's init, plan or apply. */
export interface HookMoment {
  side: "before" | "after";
  phase: "init" | "plan" | "apply";
}
