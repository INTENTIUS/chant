/**
 * Shared taggable resource lookup — loads from the generated lexicon JSON.
 *
 * Lazy-loaded and cached for the lifetime of the process.
 */

import { isNodeUnavailable } from "@intentius/chant/node-builtin";
import { readPackagedJson } from "@intentius/chant/packaged-json";

interface LexiconEntry {
  kind: string;
  resourceType: string;
  tagging?: { taggable: boolean; tagOnCreate: boolean; tagUpdatable: boolean };
  [key: string]: unknown;
}

let _cached: Set<string> | undefined;

/**
 * Load taggable resource types from the lexicon JSON.
 * Result is cached after first call.
 */
export function loadTaggableResources(): Set<string> {
  if (_cached) return _cached;

  const set = new Set<string>();
  try {
    const data = readPackagedJson<Record<string, LexiconEntry>>("azure/lexicon-azure.json", import.meta.url, "generated/lexicon-azure.json");

    for (const [_name, entry] of Object.entries(data)) {
      if (entry.kind === "resource" && entry.resourceType && entry.tagging?.taggable) {
        set.add(entry.resourceType);
      }
    }
  } catch (err) {
    // In a page the data may be handed over after this call: don't cache its absence
    if (isNodeUnavailable(err)) return set;
    // Lexicon not available — skip
  }

  _cached = set;
  return set;
}
