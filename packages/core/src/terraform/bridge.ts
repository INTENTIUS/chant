/**
 * Boundary bridging for the strangler-fig carve (#197) — the centerpiece.
 *
 * Carving a resource cuts edges. This generates the edits to the Terraform you
 * LEAVE BEHIND so its plan stays valid once the resource is chant-owned:
 *
 *  - inbound edge  → the survivor loses its reference to the carved resource.
 *    Bridge: add a `data` source for the (now chant-managed) resource and
 *    rewrite the survivor's `type.name.attr` references to `data.type.name.attr`.
 *    The provider's data-source shape (`data-source-shape.ts`, #2034) decides
 *    both halves — the data type and body, and the attribute path survivors
 *    read through, which need not be the resource's own.
 *    Required immediately, or `terraform plan` errors on the dangling ref.
 *    An `output` block reading the carved resource is such a survivor (#1638):
 *    same data source, same textual rewrite, applied to the output's value.
 *
 *  - outbound edge → the carved resource read a value from a survivor. That
 *    value must enter chant from outside synthesis, as a deploy-time input.
 *    Deferred until apply; here we only record the provenance.
 *
 * Pure text transform over the original `.tf` content — no wasm, no shell, no
 * mutation. The command layer writes the results and (optionally) diffs them
 * into a git-applyable patch. A carve never destroys or recreates; the runbook
 * is reversible via `terraform import`.
 */

import { deferredParamName, indexDeferredParamName, type CarveReport } from "./carve";
import type { CarveEmitSource } from "./manifest";
import { rewriteReadPath, type DataSourceShape, type ShapeField } from "./data-source-shape";
import { exciseResourceBlocks, type ExciseTarget } from "./excise";

/** How one carved resource is read back, and the literals to render it with. */
export interface CarvedDataSource {
  /**
   * The type's data-source shape (`dataSourceShapeOf`): the `data` type, its
   * arguments and where each comes from, and the survivor path translation.
   */
  shape?: DataSourceShape;
  /**
   * Literals resolved from the carved block, keyed by the shape field's source
   * path — `{ bucket: "myapp-assets-prod" }`, or for a manifest
   * `{ "manifest.apiVersion": "v1", "manifest.metadata.name": "app-config" }`.
   */
  values?: Record<string, string>;
}

export interface DataSourceBlock {
  /** Carved resource address the data source stands in for. */
  address: string;
  /**
   * The `data` type. Usually the carved resource's own type; the shape can
   * name another, as `kubernetes_manifest` reads back through
   * `data "kubernetes_resource"` (#2034).
   */
  type: string;
  name: string;
  hcl: string;
}

export interface FileRewrite {
  path: string;
  original: string;
  rewritten: string;
  changed: boolean;
  /** Carved addresses whose own `resource` block was removed from this file (#998). */
  excised: string[];
}

export interface DeferredInput {
  survivor: string;
  carved: string;
  attrs: string[];
  /** Build-parameter name(s) the input becomes in the emitted project (#998). */
  params: string[];
  note: string;
}

export interface BridgePlan {
  target: string;
  dataSources: DataSourceBlock[];
  rewrites: FileRewrite[];
  deferredInputs: DeferredInput[];
  /** Every carved address whose own block the rewrites remove, across files. */
  excised: string[];
  /**
   * `output` blocks whose value the rewrites repoint at a data source (#1638),
   * as `output.<name>`. They are inbound edges like any other — listed
   * separately only because the patch is a one-line expression edit.
   */
  outputRewrites: string[];
  runbook: string;
}

/**
 * `aws_s3_bucket.assets` → a regex matching that reference head plus the
 * attribute path that follows it, not already `data.`-prefixed. The path is
 * captured because the data source may expose it under a different attribute:
 * a survivor reading `kubernetes_manifest.app_config.manifest.data.x` has to
 * come out as `data.kubernetes_resource.app_config.object.data.x`.
 */
function referenceRegex(address: string): RegExp {
  const escaped = address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // (?<!data\.) — do not double-prefix an existing data source reference.
  return new RegExp(`(?<!data\\.)\\b${escaped}\\b((?:\\.[A-Za-z_][A-Za-z0-9_-]*)*)`, "g");
}

const IDENTIFY_TODO = "  # TODO: identify the resource (its name/id was interpolated in the source)";

/** `terraform fmt` aligns the `=` of consecutive assignments; so do we. */
function alignedAssignments(pairs: Array<[string, string]>, indent: string): string[] {
  const width = Math.max(...pairs.map(([key]) => key.length));
  return pairs.map(([key, value]) => `${indent}${key.padEnd(width)} = ${JSON.stringify(value)}`);
}

/** Resolved `[name, value]` pairs, or null when a required field has no literal. */
function resolveFields(fields: readonly ShapeField[], values: Record<string, string>): Array<[string, string]> | null {
  const pairs: Array<[string, string]> = [];
  for (const field of fields) {
    const value = values[field.from];
    if (value === undefined) {
      if (field.required) return null;
      continue;
    }
    pairs.push([field.name, value]);
  }
  return pairs;
}

/**
 * The `data` block standing in for the carved resource. A shape whose required
 * arguments the carved block did not supply as literals renders the TODO body
 * instead of a block `terraform validate` would reject.
 */
function dataSourceHcl(shape: DataSourceShape, name: string, values: Record<string, string>): string {
  const body: string[] = [];
  const args = resolveFields(shape.args ?? [], values);
  if (args === null) return todoBlock(shape.type, name);
  if (args.length) body.push(...alignedAssignments(args, "  "));
  for (const block of shape.blocks ?? []) {
    const fields = resolveFields(block.fields, values);
    if (fields === null) return todoBlock(shape.type, name);
    if (!fields.length) continue;
    if (body.length) body.push("");
    body.push(`  ${block.name} {`, ...alignedAssignments(fields, "    "), "  }");
  }
  if (!body.length) body.push(IDENTIFY_TODO);
  return `data ${JSON.stringify(shape.type)} ${JSON.stringify(name)} {\n${body.join("\n")}\n}`;
}

function todoBlock(type: string, name: string): string {
  return `data ${JSON.stringify(type)} ${JSON.stringify(name)} {\n${IDENTIFY_TODO}\n}`;
}

export interface BridgeOptions {
  /**
   * How `carve emit` adopted the resource, from the carve manifest. An
   * `index` emit read no state, so its runbook has no `terraform state rm`
   * step and its way back is stopping before `carve apply`; its deferred
   * inputs are parameters of the emitted source.
   */
  source?: CarveEmitSource;
}

/**
 * Build the bridge plan for a carve.
 *
 * @param report    the boundary report (from `boundaryReport`)
 * @param files     every `.tf` file in the estate, as { path, content }
 * @param readBacks how each carved address is read back as a data source, and
 *                  the literals to render it with (`dataSourceShapeOf` +
 *                  the graph node's `dataSourceValues`)
 */
export function generateBridge(
  report: CarveReport,
  files: Array<{ path: string; content: string }>,
  readBacks: Map<string, CarvedDataSource>,
  options: BridgeOptions = {},
): BridgePlan {
  const fromIndex = options.source === "index";
  // Carved resources that something still depends on need a data source.
  const carvedWithInbound = new Map<string, { type: string; name: string; readBack: CarvedDataSource }>();
  for (const e of report.inbound) {
    const [type, ...rest] = e.carved.split(".");
    carvedWithInbound.set(e.carved, { type, name: rest.join("."), readBack: readBacks.get(e.carved) ?? {} });
  }

  const dataSources: DataSourceBlock[] = [...carvedWithInbound.entries()].map(([address, { type, name, readBack }]) => {
    const shape = readBack.shape ?? { type };
    return { address, type: shape.type, name, hcl: dataSourceHcl(shape, name, readBack.values ?? {}) };
  });

  // Excise the carve set's own blocks (#998): after `terraform state rm`, a
  // block left behind would re-create the resource on the next apply. Then
  // rewrite every remaining survivor reference into a data ref.
  const exciseTargets: ExciseTarget[] = report.carveSet
    .filter((m) => !m.address.startsWith("module."))
    .map((m) => {
      const [type, ...rest] = m.address.split(".");
      return { address: m.address, type, name: rest.join(".") };
    });
  const rewrites: FileRewrite[] = files.map(({ path, content }) => {
    const excision = exciseResourceBlocks(content, exciseTargets);
    let rewritten = excision.content;
    for (const [address, { type, name, readBack }] of carvedWithInbound) {
      const shape = readBack.shape;
      const head = `data.${shape?.type ?? type}.${name}`;
      rewritten = rewritten.replace(referenceRegex(address), (_match, path: string) => head + rewriteReadPath(shape, path));
    }
    return { path, original: content, rewritten, changed: rewritten !== content, excised: excision.excised };
  });
  const excised = rewrites.flatMap((r) => r.excised);

  const deferredInputs: DeferredInput[] = report.outbound.map((e) => {
    const params = (e.via ?? []).map(fromIndex ? indexDeferredParamName : deferredParamName);
    const wiring = !params.length
      ? "supply this as a deploy-time input to the carved component at apply"
      : fromIndex
        ? `emit declares it as parameter ${params.map((p) => `\`${p}\``).join(", ")} of the emitted source, defaulted to the value the index holds`
        : `emit declares it as build param ${params.map((p) => `\`${p}\``).join(", ")} — override with --param at build`;
    return {
      survivor: e.survivor,
      carved: e.carved,
      attrs: e.attrs,
      params,
      note: `${e.carved} reads ${e.survivor}.${e.attrs.join(", ")} — ${wiring}.`,
    };
  });

  const outputRewrites = report.inbound
    .filter((e) => e.bridge === "tf-output-rewrite")
    .map((e) => e.survivor)
    .sort();

  return {
    target: report.target,
    dataSources,
    rewrites,
    deferredInputs,
    excised,
    outputRewrites,
    runbook: fromIndex
      ? buildIndexRunbook(report, dataSources, deferredInputs, excised, outputRewrites)
      : buildRunbook(report, dataSources, deferredInputs, excised, outputRewrites),
  };
}

/** The reversible, observe-first handoff runbook (#197). */
function buildRunbook(
  report: CarveReport,
  dataSources: DataSourceBlock[],
  deferred: DeferredInput[],
  excised: string[],
  outputRewrites: string[],
): string {
  const carvedAddrs = report.carveSet.map((m) => m.address);
  const L: string[] = [];
  L.push(`# Carve-out: ${report.target} → chant   [observe-first, reversible]`);
  L.push("");
  L.push(`Peelability ${report.peelability}. Carves ${carvedAddrs.length} Terraform resource(s) into chant, leaving the live resource untouched.`);
  L.push("");
  L.push("## 1. Review the emitted chant source");
  L.push("    (produced by `chant carve emit` — confirm it builds to a spec-true template)");
  L.push("");
  L.push("## 2. Stop Terraform managing the resource (does NOT destroy it)");
  L.push(`    terraform state rm ${carvedAddrs.join(" ")}`);
  L.push("");
  L.push("## 3. Confirm no destroy, then patch the survivors");
  L.push("    terraform plan   # expect 0 to destroy; refs to the carved resource now error");
  if (excised.length) {
    L.push(`    # the generated bridge patch removes the carved block(s): ${excised.join(", ")}`);
    L.push("    #   (without this, the next apply would re-create what state rm released)");
  }
  if (dataSources.length) {
    L.push("    # it also adds these data sources and rewires references:");
    for (const ds of dataSources) L.push(`    #   data.${ds.type}.${ds.name}  (for ${ds.address})`);
  } else if (!excised.length) {
    L.push("    # no inbound edges — no survivor patch needed.");
  }
  if (outputRewrites.length) {
    L.push(`    # and repoints these output block(s) at the data source: ${outputRewrites.join(", ")}`);
  }
  L.push("    terraform plan   # expect: in-place updates to the survivors only");
  L.push("    terraform apply");
  L.push("");
  L.push("## 4. Adopt the live resource into chant (now an orphan)");
  L.push("    chant carve emit --from <tf-dir> --select " + report.target + " --env <env>   # already done if you ran emit");
  L.push("    # then apply the ownership marker so chant owns it (carve apply, next step)");
  if (deferred.length) {
    L.push("");
    L.push("## Deferred deploy-time inputs (wire these when you turn the dial to apply)");
    for (const d of deferred) L.push(`    - ${d.note}`);
  }
  L.push("");
  L.push("## Rollback (any time before apply-graduation)");
  L.push(`    terraform import ${report.target} <physical-id>   # back under Terraform`);
  return L.join("\n");
}

/**
 * The runbook for a carve emitted from an index node (`carve emit --index`).
 * The state could not be read, so there is no state entry to release and no
 * `terraform state rm` step. Nothing changes in the cloud before `carve
 * apply`, so the way back is stopping before it and leaving the survivor
 * patch unapplied.
 */
function buildIndexRunbook(
  report: CarveReport,
  dataSources: DataSourceBlock[],
  deferred: DeferredInput[],
  excised: string[],
  outputRewrites: string[],
): string {
  const carvedAddrs = report.carveSet.map((m) => m.address);
  const L: string[] = [];
  L.push(`# Carve-out: ${report.target} → chant   [observe-first, reversible, adopted from an index]`);
  L.push("");
  L.push(`Peelability ${report.peelability}. Carves ${carvedAddrs.length} Terraform resource(s) into chant, leaving the live resource untouched.`);
  L.push("The emitted source came from an index node: the Terraform state was not read, so there is no state entry to release.");
  L.push("");
  L.push("## 1. Review the emitted chant source");
  L.push("    (produced by `chant carve emit --index`: its header names every property the index listing did not hold)");
  L.push("");
  L.push("## 2. Patch the survivors");
  if (excised.length) {
    L.push(`    # the generated bridge patch removes the carved block(s): ${excised.join(", ")}`);
    L.push("    #   (so the Terraform source no longer declares what chant now holds)");
  }
  if (dataSources.length) {
    L.push("    # it also adds these data sources and rewires references:");
    for (const ds of dataSources) L.push(`    #   data.${ds.type}.${ds.name}  (for ${ds.address})`);
  } else if (!excised.length) {
    L.push("    # no inbound edges — no survivor patch needed.");
  }
  if (outputRewrites.length) {
    L.push(`    # and repoints these output block(s) at the data source: ${outputRewrites.join(", ")}`);
  }
  L.push("");
  L.push("## 3. Adopt the live resource into chant");
  L.push("    chant carve emit --from <tf-dir> --select " + report.target + " --index <ref>   # already done if you ran emit");
  L.push("    # then apply the ownership marker so chant owns it (carve apply, next step)");
  if (deferred.length) {
    L.push("");
    L.push("## Deferred deploy-time inputs (wire these when you turn the dial to apply)");
    for (const d of deferred) L.push(`    - ${d.note}`);
  }
  L.push("");
  L.push("## Rollback (any time before apply-graduation)");
  L.push("    Stop before `chant carve apply`: nothing in the cloud has changed until then.");
  L.push("    Leave the bridge patch unapplied, or revert it, and the Terraform source declares the resource again.");
  return L.join("\n");
}
