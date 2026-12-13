/**
 * Resource Graph's type names as azure lexicon kinds (#4521).
 *
 * behold#1029 lists Azure through Resource Graph, which lowercases every
 * type and joins a child to its parent with `/`
 * (`microsoft.network/virtualnetworks/subnets`). The lexicon's kinds come
 * from the ARM schema ids, mixed case with `_` between a child and its parent
 * (`Microsoft.Network/virtualNetworks_subnets`). So the mapping is a lookup:
 * every kind, through {@link armType} and lowercased, is the listed type it
 * answers to. ARM type names are case-insensitive, so no two kinds share one.
 *
 * A Resource Graph row has ARM's resource shape (`properties` beside
 * `location`, `sku`, `identity`), and the deep reader flattens that shape
 * before the hooks run (./deep-observe.ts `buildLiveProperties`), so an
 * indexed row is flattened the same way.
 */
import type { ListedTypeMapping } from "@intentius/chant/lifecycle/type-listing";
import { armType } from "./arm-type";
import { buildLiveProperties, type ArmResourceShowResponse } from "./deep-observe";
import { loadApiVersions } from "./serializer";

/**
 * Resource Graph lists resource groups from its ResourceContainers table
 * under this type, not under the ARM type `Microsoft.Resources/resourceGroups`.
 */
export const RESOURCE_GROUP_LISTED_TYPE = "microsoft.resources/subscriptions/resourcegroups";

/** `Microsoft.Network/virtualNetworks_subnets` as Resource Graph spells it: `microsoft.network/virtualnetworks/subnets`. */
export function azureListedTypeForKind(kind: string): string {
  if (kind.toLowerCase() === "microsoft.resources/resourcegroups") return RESOURCE_GROUP_LISTED_TYPE;
  return armType(kind).toLowerCase();
}

/** Listed type to kind, over a set of kinds. */
export function azureListedTypeIndex(kinds: Iterable<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const kind of kinds) out.set(azureListedTypeForKind(kind), kind);
  return out;
}

let cachedIndex: Map<string, string> | null | undefined;

/** Built from the generated registry, or null in a checkout that has not generated. */
function generatedIndex(): Map<string, string> | null {
  if (cachedIndex !== undefined) return cachedIndex;
  try {
    cachedIndex = azureListedTypeIndex(loadApiVersions().keys());
  } catch {
    cachedIndex = null;
  }
  return cachedIndex;
}

/**
 * The azure kind for a Resource Graph type, or undefined. Without a registry
 * nothing maps: Resource Graph's lowercase spelling cannot be turned back
 * into the kind's casing by rule.
 */
export function azureKindForListedType(listedType: string, index: Map<string, string> | null = generatedIndex()): string | undefined {
  return index?.get(listedType.toLowerCase());
}

/** A Resource Graph row in the tree the deep reader compares. */
export function azureObservedTree(properties: Record<string, unknown>): Record<string, unknown> {
  return buildLiveProperties(properties as ArmResourceShowResponse);
}

/**
 * Resource Graph types the lister reads as rows although they sit under
 * another type: resource groups (ResourceContainers, under the subscription).
 */
const LISTED_AS_ROWS = new Set([RESOURCE_GROUP_LISTED_TYPE]);

/**
 * The listed types of every child kind (at any depth) the lexicon knows
 * under `listedType`, less those the lister reads as rows. Resource Graph
 * holds no row for most of them (a storage account's containers, a Service
 * Bus namespace's queues), so a listing is not exhaustive for them. Without
 * a registry the answer is empty.
 */
export function azureUnlistedChildTypes(listedType: string, index: Map<string, string> | null = generatedIndex()): string[] {
  if (!index) return [];
  const prefix = `${listedType.toLowerCase()}/`;
  return [...index.keys()].filter((t) => t.startsWith(prefix) && !LISTED_AS_ROWS.has(t)).sort();
}

export const azureListedTypes: ListedTypeMapping = {
  substrate: "azure",
  kindFor: (listedType) => azureKindForListedType(listedType),
  observedTree: (properties) => azureObservedTree(properties),
  unlistedChildTypes: (listedType) => azureUnlistedChildTypes(listedType),
};
