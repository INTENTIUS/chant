/**
 * The rule catalog with the lexicons' own entries loaded. The catalog itself,
 * its types and `auditRule` are `./catalog-core.ts`, which has no Node import;
 * this module adds the part that loads lexicon plugins.
 */

import { catalogLexicons, mergeAuditCatalogs, type RuleMeta } from "./catalog-core";

export * from "./catalog-core";

/**
 * Resolve the effective audit catalog for a set of lexicons: core's static
 * `RULE_CATALOG` with each active lexicon's contributed `auditCatalog()` merged
 * on top (a lexicon's own entry wins for its ids). This is the aggregation seam
 * (#687, epic #350) that lets per-provider metadata move out of core into the
 * lexicon that owns the rules, while the auditor — which already loads those
 * lexicons to run the rules — reads one merged catalog. Tolerant: a lexicon
 * that can't be loaded or contributes no catalog is skipped.
 */
export async function resolveAuditCatalog(lexicons: string[]): Promise<Record<string, RuleMeta>> {
  const needed = catalogLexicons(lexicons);
  const contributed: (Record<string, RuleMeta> | undefined)[] = [];
  if (needed.length === 0) return mergeAuditCatalogs(contributed);
  // Lazy import so importing this module doesn't pull in the plugin/config graph
  // (matches ./core.ts's `load` — see #408). Loaded one at a time (rather than
  // the bulk `loadPlugins`, which aborts on the first failure) so one
  // not-yet-installed lexicon (e.g. terraform, #2085) doesn't drop every other
  // lexicon's contributed catalog back to the static core map.
  const { loadPlugin } = await import("../cli/plugins");
  for (const name of needed) {
    let plugin: { auditCatalog?(): Record<string, RuleMeta> };
    try {
      plugin = await loadPlugin(name);
    } catch {
      continue; // a lexicon package isn't installed, its catalog just doesn't contribute.
    }
    contributed.push(plugin?.auditCatalog?.());
  }
  return mergeAuditCatalogs(contributed);
}
