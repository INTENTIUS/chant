/**
 * The document `chant workspace graph` prints: its shape, and the steps that
 * make it from what the members answered, with no Node import. `./graph-cli.ts`
 * runs the members and `./browser.ts` calls readers in the page; both compose
 * here, so a page's document is the command's.
 */

import { detailIdMap, type DetailLevel } from "../graph-detail";
import type { GraphIR } from "../graph-ir";
import type { NamedCatalog } from "../graph-refs";
import type { ViewDocument } from "../capabilities/view";
import type { Plantable } from "./box-factory";
import { placeCatalogPass, runCatalogPass, runsOnEdges, type LookPath, type ReadFile } from "./catalog-edges";
import { composedId, composeWorkspaceGraph, readMemberIr, type ComposedMember, type ComposeInput, type WorkspaceGraph } from "./compose-graph";
import { WORKSPACE_ERROR_CODES, type ErrorLocation } from "./declaration-core";
import type { DiscoveredEntry } from "./discover-core";
import { memberStatus, type SkippedEntry } from "./member-plan";
import type { WorkspaceTree } from "./tree-path";

/** The version of the `graph` document this chant writes. */
export const GRAPH_CONTRACT_VERSION = 1;

/** `$id` of the JSON Schema for the document, shipped beside this file. */
export const GRAPH_OUTPUT_SCHEMA_ID = "https://intentius.io/chant/schemas/workspace/graph/v1/graph.schema.json";

/**
 * Why the graph couldn't be read at all: the declaration's codes, `--at`'s
 * included, and `live-at-revision` for `--live` with `--at` (#2875).
 */
export const GRAPH_ERROR_CODES = [...WORKSPACE_ERROR_CODES, "live-at-revision"] as const;
export type GraphErrorCode = (typeof GRAPH_ERROR_CODES)[number];

export interface Head {
  $schema: string;
  contract: number;
  chant: string;
}

export type GraphDocument =
  | (Head & { at: string | null; plantable: Plantable; discovered?: DiscoveredEntry[] } & WorkspaceGraph)
  | (Head & { error: { code: GraphErrorCode; message: string; location: ErrorLocation | null } });

/** What one member answered: what its `chant graph --format ir` printed, or a page's reader in its place. */
export interface MemberAnswer {
  /** The member's name. */
  id: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  chant: string | null;
  finishedAt?: string;
}

/**
 * Each declared member's entry in the document, with its IR when it answered
 * one, in declaration order. `capabilityView` reads the member's own view
 * (#4378) off its IR; unset, the document has none.
 */
export function compose(
  plan: { skipped: readonly SkippedEntry[]; unreadable: readonly SkippedEntry[] },
  results: readonly MemberAnswer[],
  only: string[] | undefined,
  declarationMembers: { name: string; dir: string; kind: string }[],
  live = false,
  capabilityView?: (ir: GraphIR, member: string) => ViewDocument | null,
): { inputs: ComposeInput[]; failed: boolean } {
  // A member that ran was read live when --live was given, and says when (#2875).
  const read = (member: ComposedMember, r: MemberAnswer): ComposedMember => {
    if (live) {
      member.live = true;
      if (r.finishedAt) member.readAt = r.finishedAt;
    }
    return member;
  };
  const byId = new Map(results.map((r) => [r.id, r]));
  const inputs: ComposeInput[] = [];
  let failed = plan.unreadable.length > 0;
  for (const m of declarationMembers) {
    if (only?.length && !only.includes(m.name)) continue;
    const r = byId.get(m.name);
    const skip = plan.skipped.find((s) => s.name === m.name) ?? plan.unreadable.find((s) => s.name === m.name);
    if (!r) {
      const status = plan.unreadable.some((s) => s.name === m.name) ? "failed" : "skipped";
      inputs.push({ member: memberStatus(m.name, m.dir, m.kind, status, skip?.reason ?? null, null) });
      continue;
    }
    if (r.exitCode !== 0) {
      failed = true;
      const tail = r.stderr.trim().split("\n").slice(-5).join("\n");
      inputs.push({ member: read(memberStatus(m.name, m.dir, m.kind, "failed", { code: "command-failed", message: `chant graph exited ${r.exitCode}${tail ? `: ${tail}` : ""}` }, r.chant), r) });
      continue;
    }
    const ir = readMemberIr(r.stdout);
    if ("reason" in ir) {
      failed = true;
      inputs.push({ member: read(memberStatus(m.name, m.dir, m.kind, "failed", ir.reason, r.chant), r) });
      continue;
    }
    const member = read(memberStatus(m.name, m.dir, m.kind, "composed", null, r.chant), r);
    member.irVersion = ir.irVersion;
    // The member's own capability view (#4378), with composed ids; null when its chant printed none.
    if (capabilityView) member.capabilityView = capabilityView(ir.ir, m.name);
    delete (ir.ir as { capabilityView?: unknown }).capabilityView;
    inputs.push({ member, ir: ir.ir });
  }
  return { inputs, failed };
}

/**
 * A workspace-relative file's text from the tree the workspace is read from,
 * for the files a generated node names (#5094), or undefined when it is not
 * a file there or cannot be read.
 */
export function treeFileReader(tree: WorkspaceTree): ReadFile {
  return (path) => {
    if (path === "" || path.startsWith("/") || path.split("/").includes("..")) return undefined;
    if (tree.stat(path) !== "file") return undefined;
    try {
      return tree.read(path);
    } catch {
      return undefined;
    }
  };
}

/** The `runsOn` each declared member sets, by member name (#5101). */
export function runsOnOf(members: readonly { name: string; runsOn: string | null }[]): Map<string, string> {
  return new Map(members.filter((m) => m.runsOn !== null).map((m) => [m.name, m.runsOn!]));
}

export interface CatalogRead {
  /** The members the document was composed from. */
  inputs: readonly ComposeInput[];
  /** The same members read at `--detail 3`. */
  full: readonly ComposeInput[];
  catalogs: readonly NamedCatalog[];
  /** The document's detail tier. */
  level: DetailLevel;
  /** The cluster resource a member runs on, by member name (#5101). */
  runsOn: ReadonlyMap<string, string>;
  /** Finds a path rule's path in the repository; unset, no path is read. */
  lookPath?: LookPath;
  readFile?: ReadFile;
  /** Called with each `runsOn` that names no node. */
  onProblem: (problem: string) => void;
}

/**
 * The catalog pass over the members' full attributes, placed on the
 * document's nodes (#5097): the rules read nested attributes (`spec`,
 * `metadata`) that the lower tiers leave out.
 */
export function placeCatalogs(graph: WorkspaceGraph, read: CatalogRead): void {
  const { catalogs, level } = read;
  const printed = new Set(read.inputs.filter((i) => i.ir).map((i) => i.member.name));
  const readable = read.full.filter((i) => i.ir && printed.has(i.member.name)).map((i) => ({ member: { ...i.member }, ir: i.ir }));
  const nodes = catalogs.length > 0 ? composeWorkspaceGraph(graph.workspace, readable).nodes : [];
  const placed = new Map<string, string>();
  for (const { member, ir } of readable) {
    for (const [id, at] of detailIdMap(ir!, level)) placed.set(composedId(member.name, id), composedId(member.name, at));
  }
  const pass = runCatalogPass(nodes, catalogs, catalogs.length > 0 ? readable.map((i) => i.member.name) : [], read.lookPath, read.readFile);
  // The declared cluster each member runs on (#5101): its edges are drawn first, so a Secret they join is not also derived or left dangling.
  const declared = runsOnEdges(nodes, read.runsOn, catalogs);
  for (const problem of declared.problems) read.onProblem(problem);
  pass.dangling = pass.dangling.filter((d) => !(declared.joined.has(d.from) && pass.rules[d.rule!]?.relation === "reference"));
  graph.edges = [...graph.edges, ...declared.edges.map((e) => ({ ...e, from: placed.get(e.from) ?? e.from, to: placed.get(e.to) ?? e.to })).filter((e) => e.from !== e.to)];
  placeCatalogPass(graph, pass, placed, level);
}
