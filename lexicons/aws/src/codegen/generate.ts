/**
 * AWS CloudFormation generation pipeline — uses core generatePipeline
 * with AWS-specific fetch, parse, naming, and generation callbacks.
 */

import { existsSync } from "fs";
import { join } from "path";
import {
  generatePipeline,
  writeGeneratedArtifacts,
  type GenerateOptions,
  type GenerateResult,
  type GeneratePipelineConfig,
  type AugmentResult,
} from "@intentius/chant/codegen/generate";
import { fetchSchemaZip } from "../spec/fetch";
import { assertPinnedSpec } from "../spec/pin";
import { parseCFNSchema, cfnShortName, type SchemaParseResult } from "../spec/parse";
import { fetchCfnLintPatches, applyPatches } from "./patches";
import { fetchCfnLintExtensions, loadExtensionSchemas, type ExtensionConstraint } from "./extensions";
import {
  applyEnumOverlay,
  assertOverlayCoverage,
  enumOverlayByType,
  enumOverlayEntries,
  redundantOverlayWarnings,
  type EnumOverlayApplication,
  type EnumOverlayEntry,
} from "./enum-overlay";
import {
  applyPropertyOverlay,
  assertPropertyOverlayCoverage,
  propertyOverlayByType,
  propertyOverlayEntries,
  redundantPropertyOverlayWarnings,
  type PropertyOverlayApplication,
  type PropertyOverlayEntry,
} from "./property-overlay";
import { samResources } from "./sam";
import { fallbackResources } from "./fallback";
import { NamingStrategy, publishedNames, propertyTypeName, extractDefName } from "./naming";
import { generateLexiconJSON, lambdaRuntimeDeprecations } from "./generate-lexicon";
import { generateTypeScriptDeclarations } from "./generate-typescript";
import {
  generateRuntimeIndex as coreGenerateRuntimeIndex,
  type RuntimeIndexEntry,
  type RuntimeIndexPropertyEntry,
} from "@intentius/chant/codegen/generate-runtime-index";
import { awsLintData } from "./lint-data";

export type { GenerateOptions, GenerateResult };

// AWS-specific state shared between pipeline callbacks
let awsConstraints = new Map<string, ExtensionConstraint[]>();
/** chant #1459 — spec type → already-published TS name, reset per `generate()` call. */
let awsReservedNames: Record<string, string> = {};
/**
 * Curated enum overlay state (chant #1497), reset per `generate()` call.
 *
 * The overlay runs in `parseSchema` rather than `augmentSchemas` on purpose:
 * `augmentSchemas` is skipped for a caller-supplied schema set because it
 * fetches, and the overlay fetches nothing. Running it per schema keeps a
 * fixture-driven run and a real run on the same code path.
 */
let awsOverlay: Map<string, EnumOverlayEntry[]> = new Map();
let awsOverlayApplications: EnumOverlayApplication[] = [];
let awsOverlaySeenTypes = new Set<string>();
let awsOverlayStrict = false;
/** Backfilled properties (chant #3953), reset per `generate()` call; strictness and seen types are shared with the enum overlay. */
let awsPropertyOverlay: Map<string, PropertyOverlayEntry[]> = new Map();
let awsPropertyOverlayApplications: PropertyOverlayApplication[] = [];

const awsPipelineConfig: GeneratePipelineConfig<SchemaParseResult> = {
  fetchSchemas: async (opts) => {
    const schemas = await fetchSchemaZip(opts.force);
    // #1390 — the registry schema has no version in its URL and is republished
    // constantly, so without this any prepack regenerates against whatever
    // CloudFormation shipped that morning.
    assertPinnedSpec(schemas);
    return schemas;
  },

  parseSchema: (typeName, data) => {
    awsOverlaySeenTypes.add(typeName);
    // Properties first, so an enum overlay entry could name a backfilled one.
    const backfilled = applyPropertyOverlay(data, awsPropertyOverlay.get(typeName) ?? []);
    awsPropertyOverlayApplications.push(...backfilled.applications);
    const entries = awsOverlay.get(typeName) ?? [];
    const overlaid = applyEnumOverlay(typeName, backfilled.data, entries, { strict: awsOverlayStrict });
    awsOverlayApplications.push(...overlaid.applications);
    const result = parseCFNSchema(overlaid.data);
    if (!result.resource.typeName) return null;
    return result;
  },

  createNaming: (results) => new NamingStrategy(results, awsReservedNames),

  augmentSchemas: async (schemas, opts, log) => {
    const warnings: Array<{ file: string; error: string }> = [];

    // Fetch and apply cfn-lint patches
    try {
      log("Fetching cfn-lint patches...");
      const patchesDir = await fetchCfnLintPatches(opts.force);
      const { schemas: patched, stats } = applyPatches(schemas, patchesDir);
      schemas = patched;
      log(`Applied ${stats.patchesApplied} patches across ${stats.resourcesFixed} resources`);
      for (const s of stats.skipped) {
        log(`Skipped known-stale patch ${s.stale.typeName}/${s.stale.patchFile}: ${s.stale.reason} (${s.error.message})`);
      }
      for (const w of stats.warnings) {
        warnings.push({ file: `${w.typeName}/${w.patchFile}`, error: w.error.message });
      }
      for (const r of stats.retirable) {
        warnings.push({
          file: `${r.typeName}/${r.patchFile}`,
          error: `listed in KNOWN_STALE_PATCHES (src/codegen/patches.ts) but did not fail; retire the entry`,
        });
      }
    } catch (err) {
      log(`WARNING: failed to fetch cfn-lint patches: ${err}`);
    }

    // Fetch extension constraints (stored for use in generateRegistry)
    try {
      log("Fetching cfn-lint extensions...");
      const extensionsDir = await fetchCfnLintExtensions(opts.force);
      // We'll apply these later in generateRegistry — store them
      // The parsedTypes set isn't available yet, so we load all and filter later
      awsConstraints = loadExtensionSchemas(extensionsDir, new Set(schemas.keys()));
      log(`Loaded extension constraints for ${awsConstraints.size} resource types`);
    } catch (err) {
      log(`WARNING: failed to fetch cfn-lint extensions: ${err}`);
      awsConstraints = new Map();
    }

    return { schemas, warnings };
  },

  augmentResults: (results, _opts, log) => {
    const warnings: Array<{ file: string; error: string }> = [];

    // Add SAM resources
    results.push(...samResources());
    log("Added SAM resources");

    // Add fallback resources for missing priority types
    const parsedTypes = new Set(results.map((r) => r.resource.typeName));
    for (const fb of fallbackResources()) {
      if (!parsedTypes.has(fb.resource.typeName)) {
        results.push(fb);
        parsedTypes.add(fb.resource.typeName);
        warnings.push({
          file: fb.resource.typeName,
          error: `Priority resource missing from schema zip; using fallback`,
        });
      }
    }

    // Re-filter extension constraints now that we have the full type set
    // (augmentSchemas loaded them before parsing, so we already have them)

    // A curated enum that reached nothing is a stale entry (chant #1497), and
    // the only place it can be noticed is here, once every schema has been seen.
    assertOverlayCoverage(enumOverlayEntries(), awsOverlaySeenTypes, awsOverlayStrict);
    const applied = awsOverlayApplications.filter((a) => a.outcome === "applied").length;
    log(`Applied ${applied} curated enum overlay entries`);
    warnings.push(...redundantOverlayWarnings(awsOverlayApplications));

    assertPropertyOverlayCoverage(propertyOverlayEntries(), awsOverlaySeenTypes, awsOverlayStrict);
    const backfilled = awsPropertyOverlayApplications.filter((a) => a.outcome === "applied").length;
    log(`Backfilled ${backfilled} properties the pinned spec predates`);
    warnings.push(...redundantPropertyOverlayWarnings(awsPropertyOverlayApplications));

    log(`Total: ${results.length} resource schemas`);
    return { results, warnings };
  },

  generateRegistry: (results, naming) => {
    const runtimeDeprecations = lambdaRuntimeDeprecations();
    return generateLexiconJSON(
      results,
      naming as NamingStrategy,
      awsConstraints,
      runtimeDeprecations,
    );
  },

  generateTypes: (results, naming) => {
    return generateTypeScriptDeclarations(results, naming as NamingStrategy);
  },

  generateRuntimeIndex: (results, naming) => {
    return generateRuntimeIndex(results, naming as NamingStrategy);
  },
};

/**
 * Run the full AWS generation pipeline.
 */
export async function generate(opts: GenerateOptions = {}): Promise<GenerateResult> {
  // Reset shared state
  awsConstraints = new Map();
  awsOverlay = enumOverlayByType();
  awsOverlayApplications = [];
  awsOverlaySeenTypes = new Set();
  awsPropertyOverlay = propertyOverlayByType();
  awsPropertyOverlayApplications = [];
  // A fixture set is a trimmed subset, so an entry it never reaches is
  // expected; a run over the real zip has no such excuse.
  awsOverlayStrict = !opts.schemaSource;
  // chant #1459 — names already published keep pointing at the types that
  // published them. Skipped for a caller-supplied schema set, exactly as
  // `augmentSchemas` is (see the pipeline's `opts.schemaSource` guard): a
  // fixture run must depend on its fixtures, not on what the lexicon last
  // shipped.
  awsReservedNames = opts.schemaSource ? {} : publishedNames();
  return generatePipeline(awsPipelineConfig, opts);
}

/**
 * Write generated artifacts to disk.
 */
export function writeGeneratedFiles(result: GenerateResult, baseDir: string): void {
  writeGeneratedArtifacts({
    baseDir,
    files: {
      "lexicon-aws.json": result.lexiconJSON,
      "lint-data.json": awsLintData(result.lexiconJSON),
      "index.d.ts": result.typesDTS,
      "index.ts": result.indexTS,
      "runtime.ts": [
        "/**",
        " * Runtime factory constructors — re-exported from core.",
        " */",
        'export { createResource, createProperty } from "@intentius/chant/runtime";',
        "",
      ].join("\n"),
    },
  });
}

/**
 * Generate the runtime index.ts with factory constructor exports.
 */
function generateRuntimeIndex(
  results: SchemaParseResult[],
  naming: NamingStrategy,
): string {
  const resourceEntries: RuntimeIndexEntry[] = [];
  const propertyEntries: RuntimeIndexPropertyEntry[] = [];

  for (const r of results) {
    const cfnType = r.resource.typeName;
    const tsName = naming.resolve(cfnType);
    if (!tsName) continue;

    // Build attrs map: TS key (underscores) → CF attr name (dots)
    const attrs: Record<string, string> = {};
    for (const a of r.resource.attributes) {
      const tsKey = a.name.replace(/\./g, "_").replace(/\*/g, "Item");  // Subscribers.*.Status → Subscribers_Item_Status
      attrs[tsKey] = a.name;                      // maps to "Endpoint.Address" for GetAtt
    }

    resourceEntries.push({ tsName, resourceType: cfnType, attrs });

    for (const alias of naming.aliases(cfnType)) {
      resourceEntries.push({ tsName: alias, resourceType: cfnType, attrs });
    }

    // Property types
    const shortName = cfnShortName(cfnType);
    const ptAliases = naming.propertyTypeAliases(cfnType);
    for (const pt of r.propertyTypes) {
      const defName = extractDefName(pt.name, shortName);
      const ptName = propertyTypeName(tsName, defName);
      const ptCfnType = `${cfnType}.${pt.specType}`;
      propertyEntries.push({ tsName: ptName, resourceType: ptCfnType });

      if (ptAliases) {
        const aliasName = ptAliases.get(defName);
        if (aliasName) {
          propertyEntries.push({ tsName: aliasName, resourceType: ptCfnType });
        }
      }
    }
  }

  return coreGenerateRuntimeIndex(resourceEntries, propertyEntries, {
    lexiconName: "aws",
    intrinsicReExports: {
      names: ["Sub", "Ref", "GetAtt", "If", "Join", "Select", "Split", "Base64", "Equals", "And", "Or", "Not"],
      from: "../intrinsics",
    },
    pseudoReExports: {
      names: ["AWS", "StackName", "Region", "AccountId", "StackId", "URLSuffix", "NoValue", "NotificationARNs", "Partition"],
      from: "../pseudo",
    },
  });
}
