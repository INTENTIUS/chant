/**
 * Shared helper for WK8506: the top-level keys the lexicon says each kind
 * declares (#5111), keyed by `apiVersion/kind`, read from the packaged
 * `lexicon-k8s.json` the way ./crd-schema-helpers.ts reads the CRD spec
 * schemas. Excluded from check auto-discovery by the "helper" filename filter.
 */

import { isNodeUnavailable } from "@intentius/chant/node-builtin";
import { readPackagedJson } from "@intentius/chant/packaged-json";
import type { K8sManifest } from "./k8s-helpers";

interface LexiconEntry {
  kind: "resource" | "property";
  apiVersion?: string;
  gvkKind?: string;
  topLevelFields?: string[];
}

let cachedRegistry: Map<string, string[]> | null = null;

/**
 * Declared top-level keys of every kind the lexicon ships, keyed by
 * `<apiVersion>/<kind>`. A kind with no schema is not in the map.
 */
export function getTopLevelFieldsRegistry(): Map<string, string[]> {
  if (cachedRegistry) return cachedRegistry;
  const registry = new Map<string, string[]>();
  try {
    // Read on first use, so importing this module needs no file.
    const lexicon = readPackagedJson<Record<string, LexiconEntry>>("k8s/lexicon-k8s.json", import.meta.url, "../../generated/lexicon-k8s.json");
    for (const entry of Object.values(lexicon)) {
      if (entry.kind === "resource" && entry.apiVersion && entry.gvkKind && entry.topLevelFields) {
        const key = `${entry.apiVersion}/${entry.gvkKind}`;
        if (!registry.has(key)) registry.set(key, entry.topLevelFields);
      }
    }
  } catch (err) {
    // In a page with no data the rule is reported as not run.
    if (isNodeUnavailable(err)) throw err;
    // Lexicon JSON not yet generated: empty registry, the check passes.
  }
  cachedRegistry = registry;
  return registry;
}

/** Test seam: replace the registry (pass `null` to reload from the lexicon JSON). */
export function setTopLevelFieldsRegistry(registry: Map<string, string[]> | null): void {
  cachedRegistry = registry;
}

/** The keys a manifest's kind declares, or undefined when the lexicon has no schema for it. */
export function declaredTopLevelFields(manifest: K8sManifest): string[] | undefined {
  if (typeof manifest.apiVersion !== "string" || typeof manifest.kind !== "string") return undefined;
  return getTopLevelFieldsRegistry().get(`${manifest.apiVersion}/${manifest.kind}`);
}
