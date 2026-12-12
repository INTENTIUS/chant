/**
 * `chant carve emit --index <ref> [--node <id>]` (#5629): adopt a Terraform
 * resource from a node of an index when its state cannot be read.
 *
 * The node is written the way `chant import --index` writes it
 * (../../lifecycle/index-import.ts, through the lexicon's `indexImport` seam
 * and `templateGenerator()`), and carve's part is applied to that IR:
 *
 * - a deferred input (an argument the block reads from a survivor) replaces
 *   the property the carve provider maps it to, as a parameter of the
 *   generated source defaulted to the value the node holds;
 * - a property the block declares as a literal and the listing does not hold
 *   is taken from the block, with a header line naming it;
 * - a folded sub-resource's properties are read from its own block, and fill
 *   in only what the listing does not already hold on the parent.
 *
 * Without `--node` the node is found by the lexicon's identity rule
 * (`indexIdentity`) over the block's literal arguments. Exactly one candidate
 * is taken. An identity written as an expression, an identity the service
 * assigns, no candidate, or several, is refused with the candidates named, so
 * the person can pass `--node`.
 *
 * Pure apart from what the lexicon's generator does. No cloud call.
 */
import type { GeneratedFile } from "../../import/generator";
import type { ParameterIR } from "../../import/parser";
import type { IRNode } from "../../graph-ir";
import type { LexiconPlugin } from "../../lexicon";
import { formatIndexRef } from "../../lifecycle/index-join";
import { indexVersionName, type IndexDocument } from "../../lifecycle/index-document";
import { planIndexImport, type IndexImportPlan } from "../../lifecycle/index-import";
import { indexDeferredParamName, type CarveReport } from "../../terraform/carve";
import { carveIdentityAttr, type CarveProvider, type DeferredParam, type FoldedContribution } from "../../terraform/carve-provider";
import { renderIndexImport } from "./import-index";

/** A block argument that is not configuration of the resource itself. */
const META_ARGS = new Set(["count", "for_each", "depends_on", "lifecycle", "provider", "provisioner", "connection"]);

/** How many candidates a refusal names before it says how many more there are. */
const CANDIDATES_SHOWN = 20;

/** A Terraform block's arguments, split into literals and the names of those written as expressions. */
export interface BlockArguments {
  literals: Record<string, unknown>;
  expressions: string[];
}

/** Split an hcl2json block body: an argument holding an interpolation anywhere is an expression. */
export function blockArguments(block: unknown): BlockArguments {
  const literals: Record<string, unknown> = {};
  const expressions: string[] = [];
  if (!block || typeof block !== "object" || Array.isArray(block)) return { literals, expressions };
  for (const [key, value] of Object.entries(block as Record<string, unknown>)) {
    if (META_ARGS.has(key)) continue;
    if (JSON.stringify(value)?.includes("${")) expressions.push(key);
    else literals[key] = value;
  }
  return { literals, expressions: expressions.sort() };
}

/** The first block hcl2json holds for a resource address, or undefined. */
export function resourceBlock(tree: { resource?: Record<string, Record<string, unknown[]>> }, type: string, name: string): unknown {
  const blocks = tree.resource?.[type]?.[name];
  return Array.isArray(blocks) ? blocks[0] : blocks;
}

export interface IndexAdoptInput {
  /** The Terraform address being carved. */
  select: string;
  tfType: string;
  report: CarveReport;
  provider: CarveProvider;
  /** The selected block's arguments. */
  args: BlockArguments;
  /** Each folded carve-set member's arguments, by address. */
  foldArgs: ReadonlyMap<string, BlockArguments>;
  docs: readonly IndexDocument[];
  /** `--node`: the node to adopt, skipping the identity rule. */
  nodeId?: string;
  plugins: readonly LexiconPlugin[];
}

export type IndexAdoptResult =
  | {
      ok: true;
      node: IRNode;
      /** `<scope key>@<version>` of the document holding the node. */
      version: string;
      files: GeneratedFile[];
      params: DeferredParam[];
      folded: FoldedContribution[];
      warnings: string[];
      plan: IndexImportPlan;
    }
  | { ok: false; error: string };

const byString = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function describeNode(n: IRNode): string {
  const parts = [`native id ${n.nativeId ?? n.physicalId ?? "(none)"}`];
  if (n.location) parts.push(`location ${n.location}`);
  return `${n.id}  (${parts.join(", ")})`;
}

function candidateLines(nodes: readonly IRNode[], nativeType: string): string {
  if (nodes.length === 0) return `\nThe index holds no ${nativeType} node.`;
  const shown = nodes.slice(0, CANDIDATES_SHOWN).map((n) => `  ${describeNode(n)}`);
  const more = nodes.length > CANDIDATES_SHOWN ? [`  and ${nodes.length - CANDIDATES_SHOWN} more`] : [];
  return `\n${nodes.length === 1 ? "The" : `The ${nodes.length}`} ${nativeType} node${nodes.length === 1 ? "" : "s"} in the index:\n${[...shown, ...more].join("\n")}`;
}

function listedTypeOf(n: IRNode): string {
  return n.listedType ?? n.kind;
}

/** The version a document is, as a store ref names it. */
export function indexDocumentVersion(doc: IndexDocument): string {
  try {
    return formatIndexRef(doc.stamp.scopeKey, indexVersionName(doc.stamp.observedAt, doc.stamp.digest));
  } catch {
    return `${doc.stamp.scopeKey}@${doc.stamp.observedAt}`;
  }
}

function isScalar(v: unknown): v is string | number | boolean {
  return typeof v === "string" || typeof v === "number" || typeof v === "boolean";
}

/** The node an `--index` emit adopts, or the refusal. */
function resolveNode(input: IndexAdoptInput, plugin: LexiconPlugin, nativeType: string, nodes: readonly IRNode[]): IRNode | { error: string } {
  const { select, tfType, provider, args } = input;
  const typed = nodes.filter((n) => listedTypeOf(n) === nativeType || n.kind === nativeType);

  if (input.nodeId !== undefined) {
    const node = nodes.find((n) => n.id === input.nodeId);
    if (!node) return { error: `No node ${input.nodeId} in the index.${candidateLines(typed, nativeType)}` };
    if (listedTypeOf(node) !== nativeType && node.kind !== nativeType) {
      return { error: `Node ${node.id} is of type ${listedTypeOf(node)}, and ${select} carves to ${nativeType}.${candidateLines(typed, nativeType)}` };
    }
    return node;
  }

  const hint = `Pass --node <id> to name the node to adopt.`;
  const identityAttr = carveIdentityAttr(tfType);
  if (identityAttr && args.expressions.includes(identityAttr.split(".")[0])) {
    return {
      error:
        `${select} cannot be matched to an index node: its identity (${identityAttr}) is an expression in the Terraform source, ` +
        `and without the state there is no value to match. ${hint}${candidateLines(typed, nativeType)}`,
    };
  }
  const identity = plugin.indexIdentity;
  if (!identity) {
    return { error: `${select} cannot be matched to an index node: the ${plugin.name} lexicon has no identity rule (indexIdentity). ${hint}${candidateLines(typed, nativeType)}` };
  }
  const props = provider.declaredProps?.(tfType, args.literals) ?? {};
  const declared = identity.declaredIdentity(nativeType, props);
  if (declared.kind === "unmatchable") {
    return { error: `${select} cannot be matched to an index node: ${declared.detail}. ${hint}${candidateLines(typed, nativeType)}` };
  }
  const key = (n: IRNode) => identity.nodeKey?.(n) ?? n.nativeId;
  const matches = nodes.filter(
    (n) => (declared.entityKind ? n.kind === declared.entityKind : listedTypeOf(n) === declared.listedType) && key(n) === declared.identifier,
  );
  if (matches.length === 0) {
    return { error: `No node in the index has the identity ${select} declares (${declared.listedType} ${declared.identifier}). ${hint}${candidateLines(typed, nativeType)}` };
  }
  if (matches.length > 1) {
    return {
      error:
        `${matches.length} nodes in the index have the identity ${select} declares (${declared.listedType} ${declared.identifier}), ` +
        `so the match is refused. ${hint}\n${matches.map((n) => `  ${describeNode(n)}`).join("\n")}`,
    };
  }
  return matches[0];
}

/** Plan and render the adoption of one index node for a carve. */
export function adoptFromIndex(input: IndexAdoptInput): IndexAdoptResult {
  const { select, tfType, provider, report } = input;
  const plugin = input.plugins.find((p) => p.name === provider.lexicon);
  if (!plugin) return { ok: false, error: `The ${provider.lexicon} lexicon is not loaded, so no index node can be written for ${select}.` };
  if (!plugin.indexImport) return { ok: false, error: `The ${provider.lexicon} lexicon has no index import codegen (indexImport), so no index node can be written for ${select}.` };
  if (!plugin.templateGenerator) return { ok: false, error: `The ${provider.lexicon} lexicon has no template generator, so no index node can be written for ${select}.` };
  const codegen = plugin.indexImport;
  const nativeType = provider.tiers[tfType]?.mapsTo;
  if (!nativeType) return { ok: false, error: `${tfType} has no native type on record, so no index node can stand for ${select}.` };

  const seen = new Set<string>();
  const nodes: IRNode[] = [];
  const docOf = new Map<string, IndexDocument>();
  for (const d of input.docs) {
    for (const n of d.graph.nodes) {
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      nodes.push(n);
      docOf.set(n.id, d);
    }
  }
  nodes.sort((a, b) => byString(a.id, b.id));

  const resolved = resolveNode(input, plugin, nativeType, nodes);
  if ("error" in resolved) return { ok: false, error: resolved.error };
  const node = resolved;

  let plan: IndexImportPlan;
  try {
    plan = planIndexImport(input.docs, { nodes: [node.id] }, [plugin]);
  } catch (err) {
    return { ok: false, error: `Could not plan the import of ${node.id}: ${err instanceof Error ? err.message : String(err)}` };
  }
  const imported = plan.report.resources.find((r) => r.node === node.id);
  const group = plan.groups[0];
  if (!imported || imported.status !== "imported" || !group || group.ir.resources.length !== 1) {
    return { ok: false, error: `Node ${node.id} cannot be written: ${imported?.reason ?? imported?.status ?? "it was not selected"}.` };
  }

  const resource = group.ir.resources[0];
  const logicalId = resource.logicalId;
  let props: Record<string, unknown> = { ...resource.properties };
  const parameters: ParameterIR[] = [...group.ir.parameters];
  const header: string[] = [`${logicalId}: adopted by chant carve emit for ${select} from index node ${node.id}; the Terraform state was not read.`];
  const setBy = new Set<string>();

  // Deferred inputs: a value the block read from a survivor enters as a
  // parameter of the generated source, defaulted to what the node holds.
  const params: DeferredParam[] = [];
  const byName = new Map<string, DeferredParam>();
  for (const edge of report.outbound) {
    for (const tfAttr of edge.via ?? []) {
      const name = indexDeferredParamName(tfAttr);
      const prev = byName.get(name);
      byName.set(name, {
        name,
        tfAttr,
        survivor: prev && prev.survivor !== edge.survivor ? `${prev.survivor}, ${edge.survivor}` : edge.survivor,
        attrs: [...new Set([...(prev?.attrs ?? []), ...edge.attrs])].sort(),
        default: prev?.default,
      });
    }
  }
  for (const p of [...byName.values()].sort((a, b) => byString(a.name, b.name))) {
    const prop = provider.propertyOf?.(tfType, p.tfAttr);
    if (!prop) {
      header.push(`${logicalId}: ${p.tfAttr} read ${p.survivor}.${p.attrs.join("/")} in Terraform and maps to no single property; the value stays as the index holds it`);
      continue;
    }
    if (!codegen.requiredParameter) {
      header.push(`${logicalId}.${prop} read ${p.survivor}.${p.attrs.join("/")} in Terraform; the ${plugin.name} lexicon declares no parameter for it, so the value stays as the index holds it`);
      continue;
    }
    const held = props[prop];
    const def = isScalar(held) ? held : undefined;
    const declared = codegen.requiredParameter(p.name, { node, logicalId, path: prop });
    parameters.push({
      ...declared,
      description: `was ${p.survivor}.${p.attrs.join("/")} in Terraform (deferred deploy-time input)`,
      ...(def !== undefined ? { defaultValue: def } : {}),
    });
    props[prop] = codegen.parameterReference(p.name);
    setBy.add(prop);
    params.push({ ...p, default: def });
    header.push(
      `${logicalId}.${prop} read ${p.survivor}.${p.attrs.join("/")} in Terraform; it is the parameter ${p.name}` +
        (def !== undefined ? `, defaulted to the value the index holds` : `, with no default: the index listing did not hold it`),
    );
  }

  // What the block declares as a literal and the listing does not hold.
  const declaredProps = provider.declaredProps?.(tfType, input.args.literals) ?? {};
  for (const key of Object.keys(declaredProps).sort()) {
    if (setBy.has(key) || props[key] !== undefined) continue;
    props[key] = declaredProps[key];
    setBy.add(key);
    header.push(`${logicalId}.${key} is taken from ${select} in the Terraform source; the index listing did not hold it`);
  }

  // An argument written as an expression whose property the listing does not hold.
  for (const tfAttr of input.args.expressions) {
    const prop = provider.propertyOf?.(tfType, tfAttr);
    if (!prop || setBy.has(prop) || props[prop] !== undefined) continue;
    header.push(`${logicalId}.${prop} is an expression in the Terraform source (${tfAttr}) and the index listing did not hold it; add it before building if the resource needs it`);
  }

  // Folded sub-resources: the listing may already hold their settings on the
  // parent (a bucket's model holds its versioning). Each fold fills in only
  // what the parent's node does not hold.
  const folded: FoldedContribution[] = [];
  for (const member of report.carveSet.filter((m) => m.foldedInto)) {
    const fargs = input.foldArgs.get(member.address);
    const contributed = member.type && fargs ? provider.foldProps?.(member.type, fargs.literals) : undefined;
    if (!contributed) {
      header.push(`${logicalId}: folded ${member.address} has no mapping from its literal arguments; check its settings against the emitted resource`);
      folded.push({ address: member.address, props: [] });
      continue;
    }
    const keys = Object.keys(contributed).sort();
    for (const key of keys) {
      if (setBy.has(key) || props[key] !== undefined) continue;
      props[key] = contributed[key];
      setBy.add(key);
      header.push(`${logicalId}.${key} is taken from ${member.address} in the Terraform source; the index listing did not hold it`);
    }
    folded.push({ address: member.address, props: keys });
  }

  group.ir = { ...group.ir, resources: [{ ...resource, properties: props }], parameters };
  group.header = [...header, ...group.header];

  const { files, warnings } = renderIndexImport(plan, [plugin]);
  if (files.length === 0) return { ok: false, error: `The ${plugin.name} lexicon wrote no source for ${node.id}${warnings.length ? `: ${warnings.join("; ")}` : ""}.` };

  return {
    ok: true,
    node,
    version: indexDocumentVersion(docOf.get(node.id)!),
    files,
    params: params.sort((a, b) => byString(a.name, b.name)),
    folded,
    warnings,
    plan,
  };
}
