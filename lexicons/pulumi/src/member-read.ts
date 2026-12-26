/**
 * The pulumi member reader, with no Node import: it takes a host
 * ({@link ReaderHost}) for the file system, and the environment as a value.
 * `./workspace-member.ts` hands it Node's; `./browser.ts` hands it the
 * caller's. What it reads and draws is described in `./workspace-member.ts`.
 */
import { DECLARABLE_MARKER, type Declarable } from "@intentius/chant/declarable";
import type { EntityReference } from "@intentius/chant/graph-ir";
import type { EngineFacts } from "@intentius/chant/engine-facts";
import { isPulumiNodeless, pulumiNodeKey } from "@intentius/chant/pulumi-urn";
import { parseYAML } from "@intentius/chant/yaml";
import { PULUMI_ENGINE_GRAPH_FILE, readPlungeEngineGraph } from "./engine-graph";
import { pulumiMemberEngineOn } from "./member-engine-read";
import type { ReaderHost } from "./member-host";
import { PULUMI_EXPORT_FILE, type PulumiMemberRead } from "./member-report";
import { referenceProps } from "./reference-props";

export interface PulumiMemberConfig {
  /** The member's directory, absolute. */
  dir: string;
  /** Names the entities (`<label>/...`): the member's name. */
  label?: string;
  /** What runs the stack, when the config says; see `./run.ts`'s `pulumiMemberEngine`. The graph read ignores it. */
  engine?: "pulumi" | "plunge";
  /** The stack the drift read passes as `--stack`, when the config says. The graph read ignores it. */
  stack?: string;
}

/** What the read found, carried on the graph's `meta.pulumiMember`. */
export interface PulumiMemberReport {
  /** The export read: relative to the member's directory, or `<store>:<env>/<key>` for the index store's. */
  export?: string;
  /** Where the export came from (#4546): the index store, or the checked-in file. Absent on a read before #4546. */
  exportSource?: "store" | "file";
  objects: number;
  /** False when the member has no readable export. */
  exported: boolean;
  /** Why nothing was read; set with `exported: false`. */
  reason?: string;
  /**
   * How many `deployment.pending_operations` the export records, set only
   * when there are some (#4468). Pulumi writes one for each step an update
   * started and never finished, so a non-zero count means the last update was
   * interrupted and the stack may hold resources its state does not. PUL002
   * reports it.
   */
  pendingOperations?: number;
  /**
   * The member's checked-in {@link PULUMI_ENGINE_GRAPH_FILE} (#4529), set
   * only for a member on plunge that has one. `read: false` with `reason`
   * when it could not be read; the graph is then the export's alone.
   */
  engineGraph?: PulumiMemberEngineGraphReport;
}

/** What the read took from a plunge member's engine graph (#4529). */
export interface PulumiMemberEngineGraphReport {
  /** The file, relative to the member's directory. */
  file: string;
  read: boolean;
  /** Why it was not read; set with `read: false`. */
  reason?: string;
  /** The stack plunge read, from `meta.engineGraph.scope`. */
  stack?: string;
  /** When plunge's record read started, from `meta.engineGraph.observedAt`. */
  observedAt?: string;
  /** How many of the graph's nodes carry facts the document gave. */
  facts?: number;
  /** How many `property` edges joined the graph. */
  propertyEdges?: number;
}

interface ExportedResource {
  urn?: unknown;
  id?: unknown;
  inputs?: unknown;
  outputs?: unknown;
  type?: unknown;
  parent?: unknown;
  dependencies?: unknown;
}

/** `name` from the member's `Pulumi.yaml`, or undefined when it has none or does not parse. */
export function pulumiProjectName({ fs, path }: ReaderHost, dir: string): string | undefined {
  const file = path.join(dir, "Pulumi.yaml");
  if (!fs.existsSync(file)) return undefined;
  try {
    const doc = parseYAML(fs.readFileSync(file, "utf-8")) as { name?: unknown };
    return typeof doc?.name === "string" && doc.name.length > 0 ? doc.name : undefined;
  } catch {
    return undefined;
  }
}

/** What the checks compare the config and the export with: the project's name, and the engine its files name (PUL009, PUL015). */
export function pulumiMemberFacts(host: ReaderHost, member: PulumiMemberConfig, env: Record<string, string | undefined>): Pick<PulumiMemberRead, "project" | "implied"> {
  const project = pulumiProjectName(host, member.dir);
  const implied = member.engine ? pulumiMemberEngineOn(host, member.dir, undefined, { env }) : undefined;
  return { ...(project ? { project } : {}), ...(implied ? { implied: { engine: implied.engine, because: implied.because } } : {}) };
}

/** An export the index store held for the member, read by the caller (#4546). */
export interface PulumiMemberStoredExport {
  doc: unknown;
  /** The store, for messages. */
  where: string;
  /** `<env>/<stack>__pulumi-export`. */
  key: string;
}

export function readPulumiMemberOn(
  host: ReaderHost,
  opts: { member: PulumiMemberConfig; stored?: PulumiMemberStoredExport; env: Record<string, string | undefined> },
): {
  entities: Map<string, Declarable>;
  warnings: string[];
  report: PulumiMemberReport;
  /** The parsed export, when there is one that reads as JSON. The post-synth checks read it; `meta` does not carry it. */
  doc?: unknown;
} {
  const { member } = opts;
  const { fs, path } = host;
  const label = member.label ?? path.basename(member.dir);
  const missing = (reason: string) => ({
    entities: new Map<string, Declarable>(),
    warnings: [`pulumi member "${label}" was not read: ${reason}`],
    report: { objects: 0, exported: false, reason } as PulumiMemberReport,
  });

  const file = path.join(member.dir, PULUMI_EXPORT_FILE);
  const stored = opts.stored;
  const exportName = stored ? `${stored.where}:${stored.key}` : PULUMI_EXPORT_FILE;
  if (!stored && !fs.existsSync(file)) {
    return missing(
      `no export in the index store and no ${PULUMI_EXPORT_FILE} in the member; an apply through chant's pulumi-up writes the export to the store, or run \`pulumi stack export --file ${PULUMI_EXPORT_FILE}\` and check it in (the graph read does not run the program)`,
    );
  }
  let resources: ExportedResource[];
  let pendingOperations = 0;
  let doc: { deployment?: { resources?: unknown; pending_operations?: unknown } };
  try {
    doc = (stored ? stored.doc : JSON.parse(fs.readFileSync(file, "utf-8"))) as { deployment?: { resources?: unknown; pending_operations?: unknown } };
    const list = doc?.deployment?.resources;
    if (list !== undefined && !Array.isArray(list)) return missing(`${exportName} has a deployment.resources that is not a list`);
    resources = (list ?? []) as ExportedResource[];
    const pending = doc?.deployment?.pending_operations;
    pendingOperations = Array.isArray(pending) ? pending.length : 0;
  } catch (e) {
    return missing(`${PULUMI_EXPORT_FILE} is not readable JSON: ${(e as Error).message}`);
  }

  const keyOf = new Map<string, string>();
  for (const r of resources) {
    if (typeof r?.urn !== "string" || typeof r.type !== "string" || isPulumiNodeless(r.type)) continue;
    const tail = pulumiNodeKey(r.urn);
    if (tail !== null) keyOf.set(r.urn, `${label}/${tail}`);
  }

  const warnings: string[] = [];
  const engine = pulumiMemberEngineOn(host, member.dir, member.engine, { env: opts.env }).engine === "plunge" ? readMemberEngineGraph(host, member.dir, label, warnings) : undefined;

  const entities = new Map<string, Declarable>();
  let withFacts = 0;
  let propertyEdges = 0;
  for (const r of resources) {
    const key = typeof r?.urn === "string" ? keyOf.get(r.urn) : undefined;
    if (!key) continue;
    const urn = r.urn as string;
    const references = new Map<string, EntityReference>();
    const add = (to: string | undefined, via: string, grain: "instance" | "property") => {
      if (to && to !== key) references.set(`${to}|${via}|${grain}`, { to, viaAttr: via, grain });
    };
    const node = (u: unknown) => (typeof u === "string" ? keyOf.get(u) : undefined);
    add(node(r.parent), "parent", "instance");
    for (const d of Array.isArray(r.dependencies) ? r.dependencies : []) add(node(d), "dependencies", "instance");
    for (const e of engine?.propertyEdges.get(urn) ?? []) {
      const before = references.size;
      add(node(e.to), e.viaAttr, "property");
      if (references.size > before) propertyEdges++;
    }
    // The component that registered it (#5403): the export's `parent`, when that is a node.
    const component = node(r.parent);
    const entity = {
      lexicon: "pulumi",
      entityType: r.type as string,
      kind: "resource",
      props: referenceProps(r),
      references: [...references.values()],
      ...(component && component !== key ? { component } : {}),
      [DECLARABLE_MARKER]: true,
    } as unknown as Declarable;
    const facts = engine?.facts.get(urn);
    if (facts) {
      // Not enumerable: core's `entityFacts` reads it onto `IRNode.facts`, and a
      // chant older than #4529 does not project it into the node's attrs.
      Object.defineProperty(entity, "facts", { value: facts, enumerable: false });
      withFacts++;
    }
    entities.set(key, entity);
  }

  const report: PulumiMemberReport = { export: exportName, exportSource: stored ? "store" : "file", objects: entities.size, exported: true };
  if (pendingOperations > 0) report.pendingOperations = pendingOperations;
  if (engine) report.engineGraph = engine.report.read ? { ...engine.report, facts: withFacts, propertyEdges } : engine.report;
  return { entities, warnings, report, doc };
}

/**
 * A plunge member's checked-in engine graph, indexed by URN, or undefined
 * when the member has none. One that does not read leaves a warning and a
 * report saying why, and the graph is the export's alone.
 */
function readMemberEngineGraph(
  { fs, path }: ReaderHost,
  dir: string,
  label: string,
  warnings: string[],
): { facts: Map<string, EngineFacts>; propertyEdges: Map<string, { to: string; viaAttr: string }[]>; report: PulumiMemberEngineGraphReport } | undefined {
  const file = path.join(dir, PULUMI_ENGINE_GRAPH_FILE);
  if (!fs.existsSync(file)) return undefined;
  const unread = (reason: string) => {
    warnings.push(`pulumi member "${label}": ${PULUMI_ENGINE_GRAPH_FILE} was not read: ${reason}; the graph has no engine facts`);
    return { facts: new Map(), propertyEdges: new Map(), report: { file: PULUMI_ENGINE_GRAPH_FILE, read: false, reason } };
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf-8")) as unknown;
  } catch (e) {
    return unread(`it is not readable JSON: ${(e as Error).message}`);
  }
  const read = readPlungeEngineGraph(parsed);
  if ("error" in read) return unread(read.error);
  const { graph } = read;
  const facts = new Map<string, EngineFacts>();
  for (const n of graph.nodes) if (n.facts) facts.set(n.urn, n.facts);
  const propertyEdges = new Map<string, { to: string; viaAttr: string }[]>();
  for (const e of graph.edges) {
    if (e.grain !== "property") continue;
    const list = propertyEdges.get(e.from) ?? [];
    list.push({ to: e.to, viaAttr: e.viaAttr });
    propertyEdges.set(e.from, list);
  }
  return {
    facts,
    propertyEdges,
    report: {
      file: PULUMI_ENGINE_GRAPH_FILE,
      read: true,
      ...(graph.scope ? { stack: graph.scope.stack } : {}),
      ...(graph.observedAt ? { observedAt: graph.observedAt } : {}),
    },
  };
}
