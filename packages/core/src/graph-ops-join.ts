import type { Declarable } from "./declarable";
import { Op } from "./op/builders";
import type { OpDiscoveryResult } from "./op/exported-ops";
import { basename, resolve } from "./posix-path";
import { setProvenance } from "./provenance";

/**
 * Add each Op in `found` that discovery did not load (`sourceFiles`) to
 * `entities` as a `Chant::Op`, and return the keys added. The join half of
 * `mergeProjectOps` (./graph-ops.ts), with no Node import, so a browser joins
 * the Ops it evaluated the same way.
 */
export function joinOps(entities: Map<string, Declarable>, sourceFiles: readonly string[], found: OpDiscoveryResult): string[] {
  const added: string[] = [];
  const loaded = new Set(sourceFiles.map((f) => resolve(f)));
  for (const { config, filePath } of found.ops.values()) {
    if (loaded.has(resolve(filePath))) continue;
    const key = basename(filePath).replace(/\.ts$/, "").replace(/\.op$/, "");
    if (entities.has(key)) continue;
    const entity = Op(config) as unknown as Declarable;
    setProvenance(entity, { sourceFile: resolve(filePath) });
    entities.set(key, entity);
    added.push(key);
  }
  return added;
}
