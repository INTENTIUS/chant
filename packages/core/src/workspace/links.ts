/**
 * Member links (#2524 D6, #2539; ws-008).
 *
 * A member link is stated once, on the consumer, as `{member, output}`, and it
 * is matched exactly against the outputs the producer exposes. Which outputs
 * a member exposes is up to its kind ({@link KindOutputs}): a `chant` member's
 * are read from its source, a nested workspace exposes none, and `other` and
 * kinds from a package expose what the kind and the entry list.
 *
 * A join nobody wrote down is inferred: a `chant` consumer's parameter is
 * matched to other members' outputs with the core {@link joinKey}, and the
 * join is labelled `exact` or `folded`. A parameter that matches two or more
 * outputs is an ambiguity row, not an edge. A declared link from the same
 * consumer to one of the matched outputs settles it: the inferred rows for
 * that parameter give way to the declared one, which is how an inferred edge
 * is promoted.
 *
 * A member whose kind has a link reader (#3932, `./kind-link-readers.ts`) also
 * states links in its own files, such as a dbt project's sources. Those rows
 * have origin `kind-reader` and carry the file and line that state them.
 *
 * Every row says how it was found (`declared`, `kind-reader` or `inferred:joinKey`), where it
 * resolved (`source`, or `live` for the rows of `check --live`, #2549) and its status. A link that
 * can't be resolved is kept, with the reason.
 *
 * {@link resolveLinks} takes the members' handles as plain data, so the same
 * rules serve `chant workspace check`, which reads the handles from source
 * (`sourceMemberHandles` in `./member-handles.ts`, which loads the TypeScript
 * parser), and `chant workspace graph`, which reads
 * them from each member's graph IR ({@link irMemberHandles}).
 */

import { joinKey, joinLabel, type JoinLabel } from "../join-key";
import type { Declaration, LinkDeclaration, Member } from "./declaration";
import type { KindRegistry, MemberKind } from "./kinds";
import type { MemberCollector } from "./compose-graph";
import type { KindLinkRead, KindReadLink } from "./kind-link-readers";

/**
 * The link kinds chant knows. Closed: a link of any other kind fails closed.
 * `output` reads a named output of the producer. `telemetry` (#2558, D22)
 * sends the consumer's telemetry to a pipeline or exporter of the producer's
 * collector.
 */
export const LINK_KINDS = ["output", "telemetry"] as const;
export const DEFAULT_LINK_KIND = "output";

/** The kind a link has when it names a collector target (#2558). */
export const TELEMETRY_LINK_KIND = "telemetry";

/** The OTLP protocols a telemetry link may state, as `OTEL_EXPORTER_OTLP_PROTOCOL` names them. */
export const TELEMETRY_PROTOCOLS = ["grpc", "http/protobuf", "http/json"] as const;

/**
 * How a row was found: written down in the declaration, read from the
 * member's own files by its kind's link reader (#3932), or inferred by the
 * named rule.
 */
export type LinkOrigin = "declared" | "kind-reader" | "inferred:joinKey";

/** One output or parameter of a member, as a join sees it. */
export interface JoinHandle {
  name: string;
  /** The node that holds it, when the reader knows one (a graph IR id). */
  node?: string;
  /** Names it had before, from a rename hint in the producer's source (#3931). */
  previously?: readonly string[];
}

/** What a member offers links, and what it reads. */
export interface MemberHandles {
  member: string;
  outputs: JoinHandle[];
  /** Parameters a join may feed. Only `chant` members have them. */
  inputs: JoinHandle[];
  /**
   * Whether `outputs` is every output the member exposes. When it isn't, a
   * link to a name not in the list is unresolved, not missing.
   */
  complete: boolean;
  /** Why the list is incomplete, or why the member exposes none. */
  why: string | null;
  /** True when the member's kind exposes no outputs at all. */
  exposesNone: boolean;
}

interface RowBase {
  consumer: string;
  kind: string;
  origin: LinkOrigin;
  resolves: "source" | "live";
  /** Why the row is not `resolved`, or null. */
  reason: string | null;
  /** A `kind-reader` row (#3932): the reader, and the file (from the workspace root) and line that state the link. */
  reader?: string;
  file?: string;
  line?: number;
}

/** A declared link, or an inferred join with one producer. */
export interface LinkRow extends RowBase {
  status: "resolved" | "missing" | "unresolved" | "invalid";
  producer: string;
  output: string;
  /** `exact` for every declared link; `exact` or `folded` for an inferred one. */
  label: JoinLabel;
  /** The consumer's parameter an inferred join feeds; null for a declared link. */
  input: string | null;
  /** The consumer's parameter node and the producer's output node, when known. */
  from?: string;
  to?: string;
  /** The declared link's JSON Pointer in the declaration. */
  pointer?: string;
  /** A telemetry link: the OTLP protocol it states (#2558). */
  protocol?: string;
  /** A telemetry link that found its target: what `output` named, a `pipeline` or an `exporter` of the producer's collector. */
  target?: "pipeline" | "exporter";
}

/**
 * What a telemetry link reads from the producers (#2558): each composed
 * member's collector, as `chant workspace graph` lists it, and which members
 * were composed. `chant workspace check` reads source and runs no member, so
 * it passes none and a telemetry link stays unresolved there.
 */
export interface TelemetryTargets {
  collectors: ReadonlyMap<string, MemberCollector>;
  composed: ReadonlySet<string>;
}

/**
 * A parameter that joins outputs of two or more producers (or two outputs of
 * one). For a `kind-reader` row whose file names no producer, `input` is the
 * output it reads, and the candidates are the members that could produce it.
 */
export interface AmbiguousRow extends RowBase {
  status: "ambiguous";
  input: string;
  from?: string;
  candidates: { producer: string; output: string; label: JoinLabel; to?: string }[];
}

export type LinkTableRow = LinkRow | AmbiguousRow;

/** A link between two members, in the shape the pipeline checks read (#2542). */
export interface MemberLinkPair {
  consumer: string;
  producer: string;
}

/**
 * The member pairs the declaration links, consumer first, once each, in
 * declaration order. Only links to a declared member other than the consumer
 * count.
 */
export function declaredMemberLinks(declaration: Declaration): MemberLinkPair[] {
  const names = new Set(declaration.members.map((m) => m.name));
  const seen = new Set<string>();
  const out: MemberLinkPair[] = [];
  for (const m of declaration.members) {
    for (const l of m.links) {
      const key = `${m.name}\0${l.member}`;
      if (l.member === m.name || !names.has(l.member) || seen.has(key)) continue;
      seen.add(key);
      out.push({ consumer: m.name, producer: l.member });
    }
  }
  return out;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Why a declared link's target is not a member it may name, or undefined. */
export function linkTargetProblem(declaration: Declaration, consumer: Member, link: LinkDeclaration): string | undefined {
  if (link.member === consumer.name) return `member ${consumer.name} links to itself; a link joins two members`;
  const entry = declaration.entries.find((e) => e.name === link.member);
  if (!entry) return `member ${consumer.name} links to ${link.member}, which is not a member of this workspace`;
  if (entry.type === "group") return `member ${consumer.name} links to ${link.member}, which is an example group; a group has no links`;
  return undefined;
}

/** Output names that fold to the same key as `name`, for a "did you mean" hint. */
function nearNames(name: string, outputs: JoinHandle[]): string[] {
  const key = joinKey(name);
  return [...new Set(outputs.filter((o) => o.name !== name && joinKey(o.name) === key).map((o) => o.name))].sort(cmp);
}

/**
 * Resolve every declared link and infer the joins nobody wrote down.
 * `handles` holds one entry per member whose handles were read; a member
 * missing from it is unresolved. Declared rows come first, in declaration
 * order; then the rows each member's kind reader found (`readLinks`, #3932),
 * in member and file order; inferred and ambiguous rows follow, sorted by
 * consumer and parameter.
 */
export function resolveLinks(
  declaration: Declaration,
  sourceHandles: ReadonlyMap<string, MemberHandles>,
  telemetry?: TelemetryTargets,
  readLinks?: ReadonlyMap<string, KindLinkRead>,
): LinkTableRow[] {
  const handles = withReaderOutputs(sourceHandles, readLinks);
  const rows: LinkTableRow[] = [];
  const declaredTargets = new Map<string, Set<string>>();

  for (const consumer of declaration.members) {
    for (const link of consumer.links) {
      const kind = link.kind ?? DEFAULT_LINK_KIND;
      const row: LinkRow = {
        consumer: consumer.name,
        producer: link.member,
        output: link.output,
        kind,
        origin: "declared",
        label: "exact",
        input: null,
        resolves: "source",
        status: "resolved",
        reason: null,
        pointer: link.pointer,
        ...(link.protocol ? { protocol: link.protocol } : {}),
      };
      rows.push(row);
      const targetProblem = linkTargetProblem(declaration, consumer, link);
      if (targetProblem) {
        row.status = "invalid";
        row.reason = targetProblem;
        continue;
      }
      (declaredTargets.get(consumer.name) ?? declaredTargets.set(consumer.name, new Set()).get(consumer.name)!).add(`${link.member}\0${link.output}`);
      if (!(LINK_KINDS as readonly string[]).includes(kind)) {
        row.status = "invalid";
        row.reason = `the link kind ${kind} is not one chant knows; known link kinds: ${LINK_KINDS.join(", ")}`;
        continue;
      }
      if (kind === TELEMETRY_LINK_KIND) {
        resolveTelemetryLink(row, telemetry);
        continue;
      }
      if (link.protocol) {
        row.status = "invalid";
        row.reason = `protocol applies to telemetry links; this link has kind ${kind}`;
        continue;
      }
      resolveOutput(row, handles);
    }
  }

  // Links a kind's reader found in the member's own files (#3932).
  for (const consumer of declaration.members) {
    const read = readLinks?.get(consumer.name);
    if (!read) continue;
    for (const link of read.links) {
      const row = readerRow(declaration, consumer, read, link, handles);
      rows.push(row);
      if (row.status !== "ambiguous") (declaredTargets.get(consumer.name) ?? declaredTargets.set(consumer.name, new Set()).get(consumer.name)!).add(`${row.producer}\0${row.output}`);
    }
  }

  // Inferred joins: a consumer's parameter against every other member's outputs.
  const inferred: LinkTableRow[] = [];
  for (const consumer of declaration.members) {
    const mine = handles.get(consumer.name);
    if (!mine) continue;
    const declared = declaredTargets.get(consumer.name) ?? new Set<string>();
    for (const input of mine.inputs) {
      const candidates: { producer: string; output: string; label: JoinLabel; to?: string }[] = [];
      for (const producer of declaration.members) {
        if (producer.name === consumer.name) continue;
        for (const o of handles.get(producer.name)?.outputs ?? []) {
          const label = joinLabel(input.name, o.name);
          if (!label) continue;
          if (candidates.some((c) => c.producer === producer.name && c.output === o.name)) continue;
          candidates.push({ producer: producer.name, output: o.name, label, ...(o.node ? { to: o.node } : {}) });
        }
      }
      if (candidates.length === 0) continue;
      // A declared link to one of the matches settles the parameter.
      if (candidates.some((c) => declared.has(`${c.producer}\0${c.output}`))) continue;
      const base = { consumer: consumer.name, kind: DEFAULT_LINK_KIND, origin: "inferred:joinKey" as const, resolves: "source" as const };
      if (candidates.length === 1) {
        const c = candidates[0];
        inferred.push({
          ...base,
          status: "resolved",
          reason: null,
          producer: c.producer,
          output: c.output,
          label: c.label,
          input: input.name,
          ...(input.node ? { from: input.node } : {}),
          ...(c.to ? { to: c.to } : {}),
        });
      } else {
        candidates.sort((a, b) => cmp(a.producer, b.producer) || cmp(a.output, b.output));
        const producers = new Set(candidates.map((c) => c.producer));
        inferred.push({
          ...base,
          status: "ambiguous",
          reason:
            producers.size > 1
              ? `parameter ${input.name} of ${consumer.name} matches outputs of ${[...producers].join(" and ")}`
              : `parameter ${input.name} of ${consumer.name} matches ${candidates.map((c) => c.output).join(" and ")} of ${candidates[0].producer}`,
          input: input.name,
          ...(input.node ? { from: input.node } : {}),
          candidates,
        });
      }
    }
  }
  inferred.sort((a, b) => cmp(a.consumer, b.consumer) || cmp(a.input ?? "", b.input ?? ""));
  return [...rows, ...inferred];
}

/**
 * `handles` with the outputs each member's kind reader found in its files
 * (#3935) added to the member's own. The member stays complete unless a gap
 * the reader flagged `outputs` left a name out. A member with no handles
 * (its directory is missing, or its kind unknown) gets none.
 */
export function withReaderOutputs(handles: ReadonlyMap<string, MemberHandles>, reads: ReadonlyMap<string, KindLinkRead> | undefined): ReadonlyMap<string, MemberHandles> {
  if (!reads) return handles;
  let out: Map<string, MemberHandles> | undefined;
  for (const [member, read] of reads) {
    const base = handles.get(member);
    const gaps = read.gaps.filter((g) => g.outputs);
    if (!base || (!read.outputs?.length && gaps.length === 0)) continue;
    const have = new Set(base.outputs.map((o) => o.name));
    const added = (read.outputs ?? []).filter((o) => !have.has(o.name) && have.add(o.name)).map((o) => ({ name: o.name }));
    const complete = base.complete && gaps.length === 0;
    const why = base.why ?? (gaps.length === 0 ? null : gaps.length === 1 ? gaps[0].message : `${gaps[0].message}, and ${gaps.length - 1} more`);
    (out ??= new Map(handles)).set(member, { ...base, outputs: [...base.outputs, ...added], complete, why: complete ? base.why : why, exposesNone: false });
  }
  return out ?? handles;
}

/** Match a declared or reader's output row against its producer's handles, setting its status and reason. */
function resolveOutput(row: LinkRow, handles: ReadonlyMap<string, MemberHandles>): void {
  const producer = handles.get(row.producer);
  const found = producer?.outputs.find((o) => o.name === row.output);
  if (found) {
    if (found.node) row.to = found.node;
    return;
  }
  if (!producer) {
    row.status = "unresolved";
    row.reason = `the outputs of ${row.producer} were not read`;
  } else if (producer.exposesNone) {
    row.status = "missing";
    row.reason = producer.why ?? `${row.producer} exposes no outputs`;
  } else if (!producer.complete) {
    row.status = "unresolved";
    row.reason = `${row.output} was not found in ${row.producer}, whose outputs could not all be read in source${producer.why ? ` (${producer.why})` : ""}`;
  } else {
    const renamed = [...new Set(producer.outputs.filter((o) => o.previously?.includes(row.output)).map((o) => o.name))].sort(cmp);
    const near = renamed.length ? [] : nearNames(row.output, producer.outputs);
    const known = producer.outputs.map((o) => o.name);
    row.status = "missing";
    row.reason =
      `${row.producer} has no output ${row.output}` +
      (renamed.length ? `; it was renamed to ${renamed.join(" or ")}, so link to that instead` : "") +
      (near.length ? `; did you mean ${near.join(" or ")}? Links match exactly` : "") +
      (known.length ? `; its outputs: ${[...new Set(known)].sort(cmp).join(", ")}` : "; it exposes no outputs");
  }
}

/**
 * The row for one link a kind's reader found (#3932). A link whose file names
 * its producer resolves like a declared one. One that doesn't is given the
 * producer that exposes its anchor (a dbt column's table); when none does,
 * and exactly one other member exposes outputs at all, that member, so a
 * dropped table is missing from the only place it could be. Otherwise the
 * row is ambiguous, and the message names the field that settles it.
 */
function readerRow(declaration: Declaration, consumer: Member, read: KindLinkRead, link: KindReadLink, handles: ReadonlyMap<string, MemberHandles>): LinkTableRow {
  const base = { consumer: consumer.name, kind: DEFAULT_LINK_KIND, origin: "kind-reader" as const, resolves: "source" as const, reader: read.reader, file: link.file, line: link.line };
  let producer = link.member;
  if (producer === null) {
    const anchor = link.anchor ?? link.output;
    const others = declaration.members.filter((m) => m.name !== consumer.name);
    const exposing = others.filter((m) => handles.get(m.name)?.outputs.some((o) => o.name === anchor));
    const possible = others.filter((m) => {
      const h = handles.get(m.name);
      return h !== undefined && !h.exposesNone;
    });
    if (exposing.length === 1) producer = exposing[0].name;
    else if (exposing.length === 0 && possible.length === 1) producer = possible[0].name;
    else {
      const candidates = (exposing.length > 0 ? exposing : possible).map((m) => ({ producer: m.name, output: link.output, label: "exact" as const }));
      const field = read.producerField ? `; set fields.${read.producerField} on ${consumer.name} to name it` : "";
      return {
        ...base,
        status: "ambiguous",
        input: link.output,
        candidates,
        reason:
          exposing.length > 1
            ? `${link.file}:${link.line} reads ${anchor}, which ${exposing.map((m) => m.name).join(" and ")} all expose${field}`
            : candidates.length > 0
              ? `${link.file}:${link.line} reads ${anchor}, which no member exposes, and ${consumer.name} does not say which of ${candidates.map((c) => c.producer).join(", ")} produces it${field}`
              : `${link.file}:${link.line} reads ${anchor}, and no other member exposes outputs`,
      };
    }
  }
  const row: LinkRow = { ...base, producer, output: link.output, label: "exact", input: null, status: "resolved", reason: null };
  const problem = linkTargetProblem(declaration, consumer, { member: producer } as LinkDeclaration);
  if (problem) {
    row.status = "invalid";
    row.reason = read.producerField ? `fields.${read.producerField}: ${problem}` : problem;
    return row;
  }
  resolveOutput(row, handles);
  return row;
}

/**
 * Resolve a telemetry link against the producer's collector (#2558): the
 * target exists (presence), and when the link states a protocol, the target
 * speaks it. A pipeline speaks what its receivers speak; an exporter speaks
 * what its definition says. A target whose protocols the collector's
 * definitions don't state leaves the link unresolved rather than failed.
 */
function resolveTelemetryLink(row: LinkRow, telemetry: TelemetryTargets | undefined): void {
  if (!telemetry) {
    row.status = "unresolved";
    row.reason = `the collector of ${row.producer} is read by chant workspace graph; chant workspace check reads source and runs no member`;
    return;
  }
  const collector = telemetry.collectors.get(row.producer);
  if (!collector) {
    if (!telemetry.composed.has(row.producer)) {
      row.status = "unresolved";
      row.reason = `the collector of ${row.producer} was not read: ${row.producer} was not composed`;
    } else {
      row.status = "missing";
      row.reason = `${row.producer} declares no collector: its build reports no collector pipelines or components`;
    }
    return;
  }
  const pipeline = collector.pipelines.find((p) => p.id === row.output);
  const exporter = pipeline ? undefined : collector.exporters.find((e) => e.id === row.output);
  if (!pipeline && !exporter) {
    row.status = "missing";
    row.reason =
      `${row.producer}'s collector has no pipeline or exporter ${row.output}` +
      `; pipelines: ${collector.pipelines.map((p) => p.id).join(", ") || "none"}` +
      `; exporters: ${collector.exporters.map((e) => e.id).join(", ") || "none"}`;
    return;
  }
  row.target = pipeline ? "pipeline" : "exporter";
  if (!row.protocol) return;
  const ids = pipeline ? pipeline.receivers : [exporter!.id];
  const speaks = [...new Set(collector.components.filter((c) => ids.includes(c.id)).flatMap((c) => c.protocols))];
  const what = pipeline ? `the receivers of pipeline ${row.output}` : `exporter ${row.output}`;
  if (speaks.length === 0) {
    row.status = "unresolved";
    row.reason = `${what} state no protocols, so ${row.protocol} could not be confirmed`;
  } else if (!speaks.includes(row.protocol)) {
    row.status = "invalid";
    row.reason = `${what} speak ${speaks.join(", ")}, and the link sends ${row.protocol}`;
  }
}

// ── Where the handles come from ──────────────────────────────────────────────

/**
 * The handles of a member whose kind lists its outputs, or exposes none.
 * Undefined for a kind whose outputs are read from the member (`chant`).
 */
export function kindHandles(m: Member, kind: MemberKind): MemberHandles | undefined {
  const outputs = kind.outputs;
  if (outputs.from === "none") {
    return { member: m.name, outputs: [], inputs: [], complete: true, why: `${m.name} is kind ${m.kind}, which exposes no outputs as link targets`, exposesNone: true };
  }
  if (outputs.from === "declared") {
    const names = [...new Set([...outputs.names, ...(m.outputs ?? [])])];
    return { member: m.name, outputs: names.map((name) => ({ name })), inputs: [], complete: true, why: null, exposesNone: false };
  }
  return undefined;
}

/** The part of a composed workspace graph (#2537) the links read. */
export interface ComposedHandles {
  /** Members whose IR was composed. */
  composed: readonly string[];
  /** The collectors those members report (#2558); a telemetry link resolves against them. */
  collectors?: readonly MemberCollector[];
  exports: readonly { member: string; name: string; node?: string; previously?: readonly string[] }[];
  imports: readonly { member: string; name: string; node: string }[];
}

/**
 * Every composed member's handles, from the `exports` and `imports` of the
 * composed workspace graph, for its `links` section. Node ids are the
 * composed ones (`<member>/<id>`). A member's IR lists all its outputs, so
 * its list is complete.
 */
export function irMemberHandles(graph: ComposedHandles): Map<string, MemberHandles> {
  const out = new Map<string, MemberHandles>();
  for (const member of graph.composed) {
    out.set(member, {
      member,
      outputs: graph.exports
        .filter((e) => e.member === member)
        .map((e) => ({ name: e.name, ...(e.node ? { node: e.node } : {}), ...(e.previously?.length ? { previously: e.previously } : {}) })),
      inputs: graph.imports.filter((i) => i.member === member).map((i) => ({ name: i.name, node: i.node })),
      complete: true,
      why: null,
      exposesNone: false,
    });
  }
  return out;
}

/**
 * The `links` section of the composed workspace graph (#2537, #2524 D8):
 * the declared links and inferred joins, with composed node ids on the ends
 * that have one. Declared links suppress the inferred edges they cover.
 * With `kinds`, a member that isn't composed but whose kind lists its outputs
 * (`other`, kinds from a package) is a link target too.
 */
export function graphLinks(declaration: Declaration, graph: ComposedHandles, kinds?: KindRegistry, readLinks?: ReadonlyMap<string, KindLinkRead>): LinkTableRow[] {
  const handles = irMemberHandles(graph);
  for (const m of declaration.members) {
    const kind = kinds?.forMember(m);
    if (handles.has(m.name) || !kind) continue;
    const listed = kindHandles(m, kind);
    if (listed) handles.set(m.name, listed);
  }
  const telemetry: TelemetryTargets = {
    collectors: new Map((graph.collectors ?? []).map((c) => [c.member, c])),
    composed: new Set(graph.composed),
  };
  return resolveLinks(declaration, handles, telemetry, readLinks).map((row) => {
    if (row.status === "ambiguous" || row.origin !== "declared") return row;
    // The declaration's pointer means nothing to a graph reader.
    const { pointer: _pointer, ...rest } = row;
    return rest;
  });
}
