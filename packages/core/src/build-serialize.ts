/**
 * From entities to each lexicon's output: the half of a build that comes after
 * discovery and before the manifest. No Node import, so `./build.ts` runs it
 * over a project on disk and `./audit/browser.ts` over entities a page built.
 */

import type { Declarable } from "./declarable";
import { splitReceiptEntities } from "./effect-receipt";
import { LexiconOutput, isLexiconOutput } from "./lexicon-output";
import { isScenario } from "./lifecycle/scenario";
import { isOpEntity } from "./op/resource";
import type { OwnershipMarker } from "./ownership";
import { isSecretDeclaration } from "./secret-provenance";
import type { Serializer, SerializerResult } from "./serializer";
import type { TelemetryAttribution } from "./telemetry-attribution";
import { isAttrRefLike } from "./utils";

/**
 * Is this entity a member of a lexicon stack?
 *
 * Four kinds are not, and every one of them is serializer-neutral: a
 * `LexiconOutput` is collected separately, a secret provenance declaration
 * (#1828) and a plan scenario (#1292) are data lint and the CLI read off the
 * entity map, and an Op (#2118) builds to its own `op.json` rather than
 * through a lexicon serializer.
 *
 * {@link partitionByLexicon} has skipped all four since each landed, and
 * {@link computeStackGraph}'s walk did not — so an entity with no `lexicon`
 * (a `LexiconOutput`) entered `edges`, `order` and `waves` as `undefined`
 * while `nodes`, built from the partition, could never contain it (#2480).
 * One predicate for both sites, so they cannot drift apart again.
 */
export function isStackMember(entity: Declarable): boolean {
  return (
    !isLexiconOutput(entity) &&
    !isSecretDeclaration(entity) &&
    !isScenario(entity) &&
    !isOpEntity(entity)
  );
}

/**
 * Partitions entities by their lexicon field.
 * Property-kind Declarables are included in the same partition as their parent
 * (they get inlined during serialization).
 *
 * @param entities - Map of entity name to Declarable
 * @returns Map of lexicon name to Map of entity name to Declarable
 */
export function partitionByLexicon(
  entities: Map<string, Declarable>
): Map<string, Map<string, Declarable>> {
  const partitions = new Map<string, Map<string, Declarable>>();

  for (const [name, entity] of entities) {
    // The four serializer-neutral kinds, each explained on {@link isStackMember}:
    // a LexiconOutput is collected separately, and a secret declaration
    // (#1828), a plan scenario (#1292) and an Op (#2118) are read off the
    // entity map rather than routed through a lexicon serializer. Keeping them
    // out of every partition is what stops a "No serializer found" warning
    // firing for a pseudo-lexicon.
    if (!isStackMember(entity)) continue;
    const lexicon = entity.lexicon;
    if (!partitions.has(lexicon)) {
      partitions.set(lexicon, new Map());
    }
    partitions.get(lexicon)!.set(name, entity);
  }

  return partitions;
}

/**
 * Collect LexiconOutput instances from all entity property trees.
 * Walks entity properties recursively to find LexiconOutput values.
 */
export function collectLexiconOutputs(
  entities: Map<string, Declarable>
): LexiconOutput[] {
  const outputs: LexiconOutput[] = [];
  const visited = new Set<unknown>();

  function walk(value: unknown): void {
    if (value === null || value === undefined || typeof value !== "object") {
      return;
    }
    if (visited.has(value)) return;
    visited.add(value);

    if (isLexiconOutput(value)) {
      outputs.push(value);
      return;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item);
      }
      return;
    }

    for (const val of Object.values(value as Record<string, unknown>)) {
      walk(val);
    }
  }

  for (const [name, entity] of entities) {
    if (isLexiconOutput(entity as unknown)) {
      const lexiconOutput = entity as unknown as LexiconOutput;
      // A literal-valued output (chant #1121) has no source entity at all —
      // it isn't a reference to anything, so it must not fall back to the
      // output's OWN map key the way an AttrRef whose parent didn't resolve
      // would. Leaving `sourceEntity` empty keeps `getOutputValue()`'s
      // (never-reached, for a literal) `Fn::GetAtt` fallback from ever being
      // handed a bogus source, and keeps consumers that read `sourceEntity`
      // directly (e.g. `graph-ir.ts`'s cross-stack export, the build
      // manifest) from reporting the output as its own source.
      if (lexiconOutput._literalValue === null) {
        // Resolve source entity name from the WeakRef parent identity
        const parent = lexiconOutput._sourceParent?.deref();
        let sourceName = name;
        if (parent) {
          for (const [entityName, e] of entities) {
            if (e === parent) {
              sourceName = entityName;
              break;
            }
          }
        }
        lexiconOutput._setSourceEntity(sourceName);
      }
      outputs.push(lexiconOutput);
      continue;
    }

    if ("props" in entity && typeof entity.props === "object" && entity.props !== null) {
      // Set source entity name for any LexiconOutputs found in props
      const prevLength = outputs.length;
      walk(entity.props);
      for (let i = prevLength; i < outputs.length; i++) {
        // Same #1121 guard as above — a literal has no source entity to name.
        if (!outputs[i].sourceEntity && outputs[i]._literalValue === null) {
          outputs[i]._setSourceEntity(name);
        }
      }
    }
  }

  return outputs;
}

/**
 * Detect cross-lexicon AttrRefs by walking each entity's property tree.
 * For each AttrRef whose parent entity belongs to a different lexicon than
 * the consuming entity, auto-create a LexiconOutput.
 *
 * @param entities - Map of entity name to Declarable
 * @returns Array of auto-detected LexiconOutput instances
 */
export function detectCrossLexiconRefs(
  entities: Map<string, Declarable>
): LexiconOutput[] {
  const outputs: LexiconOutput[] = [];
  // Track by "sourceEntityName_attribute" to avoid duplicates
  const seen = new Set<string>();

  // Build a reverse lookup: object identity -> entity name
  const objectToName = new Map<object, string>();
  for (const [name, entity] of entities) {
    objectToName.set(entity as object, name);
  }

  function walk(
    value: unknown,
    consumingLexicon: string,
    visited: Set<unknown>
  ): void {
    if (value === null || value === undefined || typeof value !== "object") {
      return;
    }
    if (visited.has(value)) return;
    visited.add(value);

    // Duck-type, not `instanceof` (chant #1137): a lexicon built against a
    // separate copy of `@intentius/chant` produces AttrRefs that fail
    // `instanceof AttrRef` here but carry the same shape. Without this, a
    // real cross-lexicon reference silently falls through to the generic
    // object walk below instead of auto-creating a `LexiconOutput`, and the
    // whole `Outputs` entry for it vanishes (same failure shape as #1122).
    if (isAttrRefLike(value)) {
      const parent = value.parent.deref();
      if (!parent) return;

      const parentLexicon = (parent as Record<string, unknown>).lexicon;
      if (typeof parentLexicon !== "string") return;

      if (parentLexicon !== consumingLexicon) {
        // Find the parent's entity name
        const parentName = objectToName.get(parent);
        if (!parentName) return;

        const key = `${parentName}_${value.attribute}`;
        if (!seen.has(key)) {
          seen.add(key);
          outputs.push(LexiconOutput.auto(value, parentName));
        }
      }
      return;
    }

    // Skip LexiconOutput instances — these are explicit outputs
    if (isLexiconOutput(value)) return;

    // Do not descend into a whole resource entity (e.g. `Ref(bucket)` embeds
    // the resource object). Every resource instance carries a latent AttrRef
    // for *every* attribute in its spec (see runtime.ts) — most are never
    // referenced and, for config-gated attributes (S3 `WebsiteURL`,
    // `MetadataConfiguration.*`), don't exist at deploy time unless the
    // matching config block is set. Harvesting those as cross-lexicon outputs
    // emits `Fn::GetAtt` outputs for nonexistent attributes, which real
    // CloudFormation rejects (#959). Only an explicitly-accessed attribute
    // (a standalone AttrRef value, handled above) should produce an output.
    if (objectToName.has(value as object)) return;

    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item, consumingLexicon, visited);
      }
      return;
    }

    for (const val of Object.values(value as Record<string, unknown>)) {
      walk(val, consumingLexicon, visited);
    }
  }

  for (const [, entity] of entities) {
    const visited = new Set<unknown>();
    const consumingLexicon = entity.lexicon;

    // Walk entity-level properties (AttrRefs could be direct properties)
    for (const val of Object.values(entity as unknown as Record<string, unknown>)) {
      walk(val, consumingLexicon, visited);
    }

    // Walk props if present
    if (
      "props" in entity &&
      typeof entity.props === "object" &&
      entity.props !== null
    ) {
      walk(entity.props, consumingLexicon, visited);
    }
  }

  return outputs;
}

/** What {@link serializeEntities} hands each serializer besides its entities. */
export interface SerializeOptions {
  ownership?: OwnershipMarker;
  telemetry?: TelemetryAttribution;
  config?: Record<string, unknown>;
}

export interface SerializedEntities {
  /** Lexicon name to its serialized output. */
  outputs: Map<string, string | SerializerResult>;
  partitions: Map<string, Map<string, Declarable>>;
  lexiconOutputs: LexiconOutput[];
  warnings: string[];
}

/** Serialize a build's entities, each lexicon's with its own serializer. */
export function serializeEntities(entities: Map<string, Declarable>, serializers: readonly Serializer[], options?: SerializeOptions): SerializedEntities {
  const warnings: string[] = [];

  // Step 5: Partition entities by lexicon
  const partitions = partitionByLexicon(entities);

  // Build a serializer lookup by name
  const serializersByName = new Map<string, Serializer>();
  for (const serializer of serializers) {
    serializersByName.set(serializer.name, serializer);
  }

  // Step 6: Collect explicit LexiconOutputs from all entities
  const explicitOutputs = collectLexiconOutputs(entities);

  // Step 6b: Auto-detect cross-lexicon AttrRefs
  const autoOutputs = detectCrossLexiconRefs(entities);

  // Merge: explicit outputs take precedence over auto-detected ones.
  // Match by parent object identity + attribute to detect collisions.
  const explicitRefs = explicitOutputs.map((o) => ({
    parent: o._sourceParent?.deref(),
    attribute: o.sourceAttribute,
  }));
  const lexiconOutputs = [
    ...explicitOutputs,
    ...autoOutputs.filter((auto) => {
      const autoParent = auto._sourceParent?.deref();
      return !explicitRefs.some(
        (e) => e.parent === autoParent && e.attribute === auto.sourceAttribute
      );
    }),
  ];

  // Group outputs by source lexicon.
  // Intrinsic-based outputs (sourceLexicon === "") have no source entity to derive a lexicon from,
  // so they are included in every lexicon's output list.
  const outputsByLexicon = new Map<string, LexiconOutput[]>();
  const unassignedOutputs: LexiconOutput[] = [];
  for (const output of lexiconOutputs) {
    if (!output.sourceLexicon) {
      unassignedOutputs.push(output);
      continue;
    }
    if (!outputsByLexicon.has(output.sourceLexicon)) {
      outputsByLexicon.set(output.sourceLexicon, []);
    }
    outputsByLexicon.get(output.sourceLexicon)!.push(output);
  }

  // Step 7: Serialize each lexicon's entities
  const outputs = new Map<string, string | SerializerResult>();
  for (const [lexiconName, lexiconEntities] of partitions) {
    const serializer = serializersByName.get(lexiconName);
    // #1832: effect receipts are withheld from the apply-bound entity set at
    // this seam — the narrowest choke point every applier's input flows
    // through, since appliers consume the serialized outputs assembled here.
    // Receipts ride `SerializeContext.receipts` instead, so a lexicon can
    // render them for visibility (#1835) without them ever entering the
    // document an applier writes (or prunes) from. The `effect()` step is the
    // sole receipt writer (epic #1703, decision 3).
    const { applyBound, receipts } = splitReceiptEntities(lexiconEntities);
    if (serializer) {
      const lexiconLexiconOutputs = [
        ...(outputsByLexicon.get(lexiconName) ?? []),
        ...unassignedOutputs,
      ];
      const serialized = serializer.serialize(applyBound, lexiconLexiconOutputs, {
        ownership: options?.ownership,
        config: options?.config,
        ...(options?.telemetry ? { telemetry: options.telemetry } : {}),
        ...(receipts.size > 0 ? { receipts } : {}),
      });
      // Collect any non-fatal serializer diagnostics into the build warnings.
      if (typeof serialized !== "string" && serialized.warnings) {
        for (const w of serialized.warnings) warnings.push(w);
      }
      outputs.set(lexiconName, serialized);
    } else if (applyBound.size === 0 && receipts.size > 0) {
      // A partition holding only receipts (the core factory's "chant"
      // pseudo-lexicon) has nothing apply-bound to serialize; that is the
      // designed shape until a lexicon materializes the receipt (#1835), not
      // a missing-serializer problem.
    } else {
      warnings.push(`No serializer found for lexicon "${lexiconName}". List the lexicon in chant.config.ts.`);
    }
  }

  return { outputs, partitions, lexiconOutputs, warnings };
}
