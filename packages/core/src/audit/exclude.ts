/**
 * `chant audit --exclude <glob>`: paths the audit leaves out.
 *
 * A glob is matched against a file's path relative to the audited directory,
 * in POSIX form (`a/b/c.json`), and also against each directory above the
 * file, so naming a directory (`work`) or ending a glob in `/**` (`work/**`)
 * leaves everything below it out. `**` crosses directories; a glob without a
 * slash matches only at the top (`*.json` is not `a/b.json`; write
 * `**` + `/*.json` for any depth). Dot-files match.
 *
 * The same `exclude` key in a project's `chant.config.json` already drops
 * paths from the audit walk, and `include` there can re-admit them. This is the
 * command-line form: it applies for one run, is counted, and nothing re-admits
 * what it leaves out.
 */

// @ts-ignore — picomatch has no types declaration
import picomatch from "picomatch";
import { relative, resolve, sep, isAbsolute } from "node:path";

/** The flag, named wherever the exclusion is reported. */
export const EXCLUDE_FLAG = "--exclude";

/** What a run left out: the globs given and how many files they matched. Recorded in the JSON report as `excluded`. */
export interface AuditExclusion {
  patterns: string[];
  count: number;
}

/** One glob as written, or an error message for a usage error. */
export function normalizeExcludeGlob(raw: string): { glob: string } | { error: string } {
  const bad = (why: string) => ({ error: `${EXCLUDE_FLAG} "${raw}" is not a valid glob: ${why}.` });
  if (typeof raw !== "string" || raw.trim() === "") return bad("it is empty");
  if (raw.includes("\0")) return bad("it contains a NUL character");
  let glob = raw.trim().replace(/\\(?![*?[\]{}()!+@\\])/g, "/");
  while (glob.startsWith("./")) glob = glob.slice(2);
  glob = glob.replace(/\/+$/, "");
  if (glob === "" || glob === ".") return bad("it names the audited path itself; leave the path out of the command instead");
  if (glob.startsWith("/") || isAbsolute(glob)) return bad("it must be relative to the audited path");
  if (glob.split("/").includes("..")) return bad("it must stay below the audited path");
  // picomatch reads an unclosed `[` or `{` as literal text, which is never what was meant.
  const open = { "[": 0, "{": 0 };
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "\\") i++;
    else if (c === "[") open["["]++;
    else if (c === "]" && open["["] > 0) open["["]--;
    else if (c === "{") open["{"]++;
    else if (c === "}" && open["{"] > 0) open["{"]--;
  }
  if (open["["] > 0) return bad("an opening [ has no closing ]");
  if (open["{"] > 0) return bad("an opening { has no closing }");
  try {
    picomatch(glob, { dot: true })("x");
  } catch (err) {
    return bad(err instanceof Error ? err.message : String(err));
  }
  return { glob };
}

/** Validate every glob. The first bad one is the error. */
export function parseExcludeGlobs(raw: readonly string[]): { globs: string[] } | { error: string } {
  const globs: string[] = [];
  for (const r of raw) {
    const n = normalizeExcludeGlob(r);
    if ("error" in n) return n;
    if (!globs.includes(n.glob)) globs.push(n.glob);
  }
  return { globs };
}

/** A predicate over absolute paths under `root`: true when a glob matches the path or a directory above it. */
export function compileExclude(root: string, globs: readonly string[]): (full: string) => boolean {
  if (globs.length === 0) return () => false;
  const home = resolve(root);
  const match: (p: string) => boolean = picomatch([...globs], { dot: true });
  return (full) => {
    const rel = relative(home, resolve(full));
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
    const parts = rel.split(sep);
    return parts.some((_, i) => match(parts.slice(0, i + 1).join("/")));
  };
}

/** The line every text report carries: "12 files excluded by --exclude (work/**)". */
export function exclusionNote(e: AuditExclusion): string {
  return `${e.count} ${e.count === 1 ? "file" : "files"} excluded by ${EXCLUDE_FLAG} (${e.patterns.join(", ")}).`;
}
