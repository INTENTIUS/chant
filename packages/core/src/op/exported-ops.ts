/**
 * The Ops an evaluated `*.op.ts` module exports. No Node import, so Op files
 * evaluated in a browser are read the way `./discover.ts` reads them from disk.
 */

import type { OpConfig } from "./types";
import { isStewardDeclaration } from "./steward";

export interface DiscoveredOp {
  config: OpConfig;
  filePath: string;
  /**
   * The export this Op arrived on: `"default"`, or the named export's own
   * name (#2171). Diagnostic only, and the reason a file may carry more than
   * one Op without either becoming ambiguous.
   */
  exportName: string;
}

export interface OpDiscoveryResult {
  ops: Map<string, DiscoveredOp>;
  errors: string[];
}

/** An Op file by name: `*.op.ts`, not a test or spec. */
export function isOpFileName(name: string): boolean {
  return name.endsWith(".op.ts") && !name.endsWith(".test.ts") && !name.endsWith(".spec.ts");
}

/** The `OpConfig` behind an exported value, or `undefined` when the value is not an Op. An Op entity carries its config on `.props` (`./resource.ts`); `name` and `phases` are what every consumer of a discovered Op reads. */
function opConfigOf(value: unknown): OpConfig | undefined {
  if (!value || typeof value !== "object") return undefined;
  const config = (value as { props?: unknown }).props as OpConfig | undefined;
  if (!config || typeof config.name !== "string" || !Array.isArray(config.phases)) return undefined;
  return config;
}

/**
 * Every Op a module exports, default first (#2171).
 *
 * Discovery used to read `mod.default` and nothing else, which made
 * `export default op` the only shape a runnable Op could take. That is also
 * the one export shape the fold path refuses (`../discovery/fold-import.ts`
 * scans for it by name and falls the whole file back to run), so an Op living
 * under a project's `sourceDir` cost that project its fold coverage, and took
 * every file importing it down too. Accepting a named export removes the
 * conflict without moving the fold's rule: the default export still works, so
 * every Op file written against the documented shape keeps running unchanged.
 *
 * Non-Op exports are skipped in silence, not reported. An Op file is ordinary
 * TypeScript and may export a helper, a config literal or a type alongside its
 * Op; only a file exporting no Op at all is worth an error.
 *
 * A file may carry more than one Op, and each is registered on its own. Ops
 * are keyed by their declared `config.name`, never by the export name or the
 * file, so two Ops in one file are no more ambiguous to `chant run` than two
 * Ops in two files, and the duplicate-name check in {@link discoverOps}
 * covers both the same way. The same object exported twice (`export default
 * op` alongside `export { op }`) is one Op, deduplicated by identity, not a
 * self-collision.
 *
 * Export order is the module namespace's own: `default` first by construction
 * here, then the named exports, which the ECMAScript specification requires a
 * namespace object to enumerate in sorted order. So the discovered set is
 * deterministic across runs and platforms.
 */
function opsExportedBy(mod: Record<string, unknown>): Array<{ exportName: string; config: OpConfig }> {
  const found: Array<{ exportName: string; config: OpConfig }> = [];
  const seen = new Set<unknown>();

  const consider = (exportName: string, value: unknown): void => {
    if (seen.has(value)) return;
    const config = opConfigOf(value);
    if (!config) return;
    seen.add(value);
    found.push({ exportName, config });
  };

  consider("default", mod.default);
  for (const exportName of Object.keys(mod)) {
    if (exportName === "default") continue;
    consider(exportName, mod[exportName]);
  }
  return found;
}

/** Add the Ops `mod`, the module at `filePath`, exports to `found`: a file with none, and a name another Op already took, are errors on it. */
export function addExportedOps(found: OpDiscoveryResult, filePath: string, mod: Record<string, unknown>): void {
  const exported = opsExportedBy(mod);

  // A file may hold a steward and no Op (#2731): the steward sits beside
  // the Ops it runs, and `discoverStewards` reads it from here.
  if (exported.length === 0 && Object.values(mod).some(isStewardDeclaration)) return;
  if (exported.length === 0) {
    found.errors.push(
      `${filePath}: exports no Op. Expected \`export default Op({...})\` or a named export such as \`export const deploy = Op({...})\``,
    );
    return;
  }

  for (const { exportName, config } of exported) {
    const prior = found.ops.get(config.name);
    if (prior !== undefined) {
      found.errors.push(
        prior.filePath === filePath
          ? `Duplicate Op name "${config.name}" declared twice in ${filePath}`
          : `Duplicate Op name "${config.name}" in ${filePath} and ${prior.filePath}`,
      );
      continue;
    }
    found.ops.set(config.name, { config, filePath, exportName });
  }
}
