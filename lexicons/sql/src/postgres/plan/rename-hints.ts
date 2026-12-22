/**
 * The rename hints a Postgres statement carries in its comments. No Node
 * import, so `../../declared-outputs.ts` also runs in a browser.
 */
import { previouslyIn } from "../../core/normalize";
import { identValue } from "../parser";

/** The rename hints in a statement: the object's (a comment before the CREATE) and each column's (a comment on its line). */
export function renameHints(ddl: string): { previously?: string; columns: Record<string, string> } {
  const lines = ddl.split("\n");
  const createAt = lines.findIndex((l) => /\bCREATE\b/i.test(l.replace(/--.*$/, "")));
  const before = lines.slice(0, Math.max(createAt, 0)).map((l) => l.trim()).filter((l) => l.startsWith("--"));
  const columns: Record<string, string> = {};
  for (const line of lines.slice(createAt + 1)) {
    const m = /^\s*("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)\b.*?(--.*)$/.exec(line);
    if (!m) continue;
    const prev = previouslyIn([m[2]!]);
    if (prev) columns[identValue(m[1]!)] = identValue(prev);
  }
  const prev = previouslyIn(before);
  return { ...(prev ? { previously: prev } : {}), columns };
}
