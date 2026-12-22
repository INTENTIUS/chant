/**
 * GCP Config Connector YAML serializer.
 *
 * Converts Chant declarables to multi-document K8s YAML output
 * for Config Connector resources with apiVersion, kind, metadata, and spec.
 */

import { isNodeUnavailable } from "@intentius/chant/node-builtin";
import { readPackagedJson } from "@intentius/chant/packaged-json";
import type { Declarable } from "@intentius/chant/declarable";
import { isDeclarable, isPropertyDeclarable, isResourceDeclarable } from "@intentius/chant/declarable";
import { AttrRef } from "@intentius/chant/attrref";
import type { Serializer, SerializerResult, SerializeContext } from "@intentius/chant/serializer";
import { ownershipEntries, LABEL_OWNERSHIP_KEYS } from "@intentius/chant/ownership";
import type { LexiconOutput } from "@intentius/chant/lexicon-output";
import { walkValue, type SerializerVisitor } from "@intentius/chant/serializer-walker";
import { emitYAML } from "@intentius/chant/yaml";
import { INTRINSIC_MARKER } from "@intentius/chant/intrinsic";
import { isDefaultLabels, isDefaultAnnotations, type DefaultLabels, type DefaultAnnotations } from "./default-labels";

/**
 * GVK mapping entry — loaded from generated lexicon-gcp.json.
 */
interface GVKEntry {
  resourceType: string;
  kind: "resource" | "property";
  apiVersion?: string;
  gvkKind?: string;
  group?: string;
}

let cachedGVKMap: Record<string, GVKEntry> | null = null;

function getGVKMap(): Record<string, GVKEntry> {
  if (cachedGVKMap) return cachedGVKMap;
  try {
    cachedGVKMap = readPackagedJson<Record<string, GVKEntry>>("gcp/lexicon-gcp.json", import.meta.url, "generated/lexicon-gcp.json");
  } catch (err) {
    // In a page the data may be handed over after this call: don't cache its absence
    if (isNodeUnavailable(err)) return {};
    cachedGVKMap = {};
  }
  return cachedGVKMap!;
}

/**
 * Resolve entityType to apiVersion and kind.
 *
 * Exported for the read paths (./describe-resources.ts): the CNRM kind is the
 * key into the applier's mapper table, and the packaged map is the only place
 * that knows `GCP::Pubsub::Topic` is `PubSubTopic` rather than the naive
 * `PubsubTopic` the fallback derivation would produce.
 */
export function resolveGVK(entityType: string): { apiVersion: string; kind: string } | null {
  const gvkMap = getGVKMap();

  for (const entry of Object.values(gvkMap)) {
    if (entry.resourceType === entityType && entry.apiVersion && entry.gvkKind) {
      return { apiVersion: entry.apiVersion, kind: entry.gvkKind };
    }
  }

  // Fallback: derive from entity type string (GCP::Service::Kind → service.cnrm.cloud.google.com/v1beta1, Kind)
  return deriveGVKFromType(entityType);
}

/**
 * Derive GVK from a GCP type name.
 * "GCP::Compute::Instance" → { apiVersion: "compute.cnrm.cloud.google.com/v1beta1", kind: "ComputeInstance" }
 */
function deriveGVKFromType(entityType: string): { apiVersion: string; kind: string } | null {
  const parts = entityType.split("::");
  if (parts.length !== 3 || parts[0] !== "GCP") return null;

  const service = parts[1].toLowerCase();
  const shortKind = parts[2];
  const group = `${service}.cnrm.cloud.google.com`;
  const apiVersion = `${group}/v1beta1`;
  const kind = `${parts[1]}${shortKind}`;

  return { apiVersion, kind };
}

/**
 * GCP visitor for the generic serializer walker.
 */
function gcpVisitor(entityNames: Map<Declarable, string>): SerializerVisitor {
  // Config Connector resolves a `*Ref: { name }` by the target's metadata.name,
  // which is its declared name or else the kebab-cased logical id (#4242).
  const cnrmNames = new Map<string, string>();
  for (const [entity, logical] of entityNames) cnrmNames.set(logical, cnrmName(logical, entity));
  const resolve = (logical: string) => cnrmNames.get(logical) ?? logical;
  return {
    attrRef: (name, _attr) => resolve(name),
    resourceRef: (name) => ({ name: resolve(name) }),
    propertyDeclarable: (entity, walk) => {
      if (!isResourceDeclarable(entity) || typeof entity.props !== "object" || entity.props === null) {
        return undefined;
      }
      const props = entity.props as Record<string, unknown>;
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(props)) {
        if (value !== undefined) {
          result[key] = walk(value);
        }
      }
      return Object.keys(result).length > 0 ? result : undefined;
    },
  };
}

/**
 * The metadata.name a resource is written with: a string `metadata.name` in its
 * props, else its logical id in kebab case.
 */
export function cnrmName(logical: string, entity: Declarable): string {
  return cnrmNameOf(logical, isResourceDeclarable(entity) ? entity.props : undefined);
}

/** {@link cnrmName} from a resource's props, for callers holding props rather than the declarable. */
export function cnrmNameOf(logical: string, props: unknown): string {
  const declared = (props as { metadata?: { name?: unknown } } | undefined)?.metadata?.name;
  return typeof declared === "string" && declared.length > 0 ? declared : kebabName(logical);
}

/**
 * Declared props with each reference to another resource replaced as the
 * serializer writes it (#4251): an attribute reference (`neg.name`) becomes the
 * target's metadata.name, and a resource placed whole becomes `{ name }`.
 * `logicalOf` maps a target's props object to its logical id, for a reference
 * that does not carry one. Other values, pseudo-parameters included, are kept.
 */
export function resolveCnrmRefs(value: unknown, logicalOf: (props: unknown) => string | undefined): unknown {
  if (value instanceof AttrRef) {
    const parent = value.parent.deref() as Declarable | undefined;
    const props = parent && isResourceDeclarable(parent) ? parent.props : undefined;
    const logical = value.getLogicalName() ?? logicalOf(props);
    return logical === undefined ? value : cnrmNameOf(logical, props);
  }
  if (Array.isArray(value)) return value.map((v) => resolveCnrmRefs(v, logicalOf));
  if (value === null || typeof value !== "object") return value;
  if (isDeclarable(value)) {
    const props = isResourceDeclarable(value) ? value.props : undefined;
    const logical = logicalOf(props);
    return logical === undefined ? value : { name: cnrmNameOf(logical, props) };
  }
  if (INTRINSIC_MARKER in (value as object)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = resolveCnrmRefs(v, logicalOf);
  return out;
}

function kebabName(logical: string): string {
  return logical.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

/**
 * Convert a value to YAML-compatible form using the walker.
 */
function toYAMLValue(value: unknown, entityNames: Map<Declarable, string>): unknown {
  return walkValue(value, entityNames, gcpVisitor(entityNames));
}

/**
 * A warning for each output of a gcp resource (#4181). Config Connector YAML
 * has no outputs section, and a field such as `status.uri` exists only once
 * the resource is applied, so the build cannot write the value anywhere. An
 * output with no source lexicon (a literal or an intrinsic) is passed to
 * every lexicon and is left to one that writes outputs.
 */
function unwritableOutputWarnings(outputs: LexiconOutput[] | undefined): string[] {
  return (outputs ?? [])
    .filter((o) => o.sourceLexicon === "gcp")
    .map((o) =>
      `gcp: output "${o.outputName}" (${o.sourceEntity || "?"}.${o.sourceAttribute}) is not written: Config Connector YAML has no outputs, so the value exists only after apply. Read it from the live resource instead.`,
    );
}

/**
 * GCP Config Connector YAML serializer implementation.
 */
export const gcpSerializer: Serializer = {
  name: "gcp",
  rulePrefix: "WGC",

  serialize(entities: Map<string, Declarable>, outputs?: LexiconOutput[], context?: SerializeContext): string | SerializerResult {
    // Build reverse map: entity → name
    const entityNames = new Map<Declarable, string>();
    for (const [name, entity] of entities) {
      entityNames.set(entity, name);
    }

    // Collect default labels and annotations. Ownership markers are stamped as
    // labels (Config Connector resources carry them in metadata.labels).
    let defaultLabelEntries: Record<string, unknown> = context?.ownership
      ? { ...ownershipEntries(LABEL_OWNERSHIP_KEYS, context.ownership) }
      : {};
    // #4252: a member's project, once, in chant.config's `gcp.project`. It
    // resolves GCP.ProjectId and is written as each resource's project-id
    // annotation, which apply and the readers take ahead of the env vars.
    const configProject = gcpConfigProject(context?.config);
    let defaultAnnotationEntries: Record<string, unknown> = configProject ? { [PROJECT_ID_ANNOTATION]: configProject } : {};

    for (const [, entity] of entities) {
      if (isDefaultLabels(entity)) {
        defaultLabelEntries = { ...defaultLabelEntries, ...(entity as DefaultLabels).labels };
      }
      if (isDefaultAnnotations(entity)) {
        defaultAnnotationEntries = { ...defaultAnnotationEntries, ...(entity as DefaultAnnotations).annotations };
      }
    }

    const documents: string[] = [];
    const unresolved: UnresolvedPseudo[] = [];

    for (const [name, entity] of entities) {
      if (isPropertyDeclarable(entity)) continue;
      if (isDefaultLabels(entity) || isDefaultAnnotations(entity)) continue;

      const entityType = (entity as unknown as Record<string, unknown>).entityType as string;
      const gvk = resolveGVK(entityType);
      if (!gvk) continue;

      const props = resolvePseudoParameters(
        toYAMLValue(isResourceDeclarable(entity) ? entity.props : undefined, entityNames),
        name,
        unresolved,
        configProject,
      ) as Record<string, unknown> | undefined;

      if (!props) continue;

      // Build the Config Connector manifest structure
      const manifest: Record<string, unknown> = {
        apiVersion: gvk.apiVersion,
        kind: gvk.kind,
      };

      // Build metadata
      const metadata: Record<string, unknown> = props.metadata as Record<string, unknown> ?? {};
      if (!metadata.name) {
        metadata.name = kebabName(name);
      }

      // Merge default labels
      if (Object.keys(defaultLabelEntries).length > 0) {
        const existingLabels = (metadata.labels ?? {}) as Record<string, unknown>;
        metadata.labels = { ...defaultLabelEntries, ...existingLabels };
      }

      // Merge default annotations (resolve PseudoParameters to env-var strings)
      if (Object.keys(defaultAnnotationEntries).length > 0) {
        const resolvedAnnotations: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(defaultAnnotationEntries)) {
          resolvedAnnotations[k] = resolveAnnotationValue(v);
        }
        const existingAnnotations = (metadata.annotations ?? {}) as Record<string, unknown>;
        metadata.annotations = { ...resolvedAnnotations, ...existingAnnotations };
      }

      manifest.metadata = metadata;

      // All Config Connector resources use spec
      const spec: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(props)) {
        if (key !== "metadata") {
          spec[key] = value;
        }
      }
      if (Object.keys(spec).length > 0) {
        manifest.spec = spec;
      }

      const yamlDoc = emitK8sManifest(manifest);
      documents.push(yamlDoc);
    }

    if (unresolved.length > 0) throw new Error(unresolvedMessage(unresolved));

    const primary = documents.join("\n---\n");
    const warnings = unwritableOutputWarnings(outputs);
    return warnings.length > 0 ? { primary, warnings } : primary;
  },
};

const PROJECT_ID_ANNOTATION = "cnrm.cloud.google.com/project-id";

/** The `gcp.project` a chant.config declares, if any (#4252). */
export function gcpConfigProject(config: Record<string, unknown> | undefined): string | undefined {
  const project = (config?.gcp as { project?: unknown } | undefined)?.project;
  return typeof project === "string" && project.length > 0 ? project : undefined;
}

/**
 * Pseudo-parameter → environment variable mapping.
 * Config Connector annotations must be plain strings, so PseudoParameters
 * are resolved from environment variables at build time.
 */
const PSEUDO_ENV_MAP: Record<string, { envVar: string; fallback: string }> = {
  "GCP::ProjectId": { envVar: "GCP_PROJECT_ID", fallback: "PROJECT_ID" },
  "GCP::Region": { envVar: "GCP_REGION", fallback: "us-central1" },
  "GCP::Zone": { envVar: "GCP_ZONE", fallback: "us-central1-a" },
};

interface UnresolvedPseudo {
  entity: string;
  ref: string;
  envVar: string;
}

/**
 * Replace each GCP pseudo-parameter (`{ Ref: "GCP::Region" }`) in a
 * serialized resource with its environment variable's value (#4200).
 * Config Connector has no parameters, so a `Ref` left in the YAML reaches
 * the API as an object. A variable that isn't set is recorded, and the
 * build refuses with every one named.
 */
function resolvePseudoParameters(value: unknown, entity: string, unresolved: UnresolvedPseudo[], project?: string): unknown {
  if (Array.isArray(value)) return value.map((v) => resolvePseudoParameters(v, entity, unresolved, project));
  if (value === null || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length === 1 && keys[0] === "Ref" && typeof obj.Ref === "string" && obj.Ref in PSEUDO_ENV_MAP) {
    const { envVar } = PSEUDO_ENV_MAP[obj.Ref];
    const resolved = (obj.Ref === "GCP::ProjectId" ? project : undefined) ?? globalThis.process?.env?.[envVar];
    if (resolved) return resolved;
    unresolved.push({ entity, ref: obj.Ref, envVar });
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = resolvePseudoParameters(v, entity, unresolved, project);
  return out;
}

function unresolvedMessage(unresolved: UnresolvedPseudo[]): string {
  const vars = [...new Set(unresolved.map((u) => u.envVar))];
  const lines = unresolved.map((u) => `  ${u.entity}: ${u.ref} needs ${u.envVar}`);
  return `gcp: ${vars.join(", ")} ${vars.length === 1 ? "is" : "are"} not set, and Config Connector YAML can't carry a pseudo-parameter. Set ${vars.length === 1 ? "it" : "them"} at build, or pass the value explicitly:\n${lines.join("\n")}`;
}

/**
 * Resolve an annotation value to a plain string.
 * PseudoParameter intrinsics are resolved from environment variables;
 * other values pass through unchanged.
 */
function resolveAnnotationValue(value: unknown): unknown {
  if (typeof value === "object" && value !== null && INTRINSIC_MARKER in value) {
    if ("toJSON" in value && typeof value.toJSON === "function") {
      const json = value.toJSON() as Record<string, unknown>;
      if (json && typeof json === "object" && "Ref" in json && typeof json.Ref === "string") {
        const mapping = PSEUDO_ENV_MAP[json.Ref];
        if (mapping) {
          return globalThis.process?.env?.[mapping.envVar] ?? mapping.fallback;
        }
      }
    }
    return String(value);
  }
  return value;
}

/**
 * Emit a key-value pair as YAML.
 */
function emitKeyValue(key: string, value: unknown): string {
  const yamlStr = emitYAML(value, 1);
  if (yamlStr.startsWith("\n")) {
    return `${key}:${yamlStr}`;
  }
  return `${key}: ${yamlStr}`;
}

/**
 * Emit a Config Connector manifest object as YAML.
 * Preserves key ordering: apiVersion, kind, metadata, spec.
 */
function emitK8sManifest(manifest: Record<string, unknown>): string {
  const orderedKeys = ["apiVersion", "kind", "metadata", "spec"];
  const lines: string[] = [];

  for (const key of orderedKeys) {
    if (manifest[key] !== undefined) {
      lines.push(emitKeyValue(key, manifest[key]));
    }
  }

  for (const [key, value] of Object.entries(manifest)) {
    if (!orderedKeys.includes(key) && value !== undefined) {
      lines.push(emitKeyValue(key, value));
    }
  }

  return lines.join("\n") + "\n";
}
