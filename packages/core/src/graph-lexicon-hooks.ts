/**
 * What `chant graph` adds to a declared graph from the project's lexicons:
 * edges, workspace outputs and graph meta. No Node import, so the graph a
 * browser builds (./browser-project) takes them through the same functions.
 * A warning goes to the caller's `warn`.
 */
import type { Declarable } from "./declarable";
import { applyLexiconGraphEdges, applyLexiconOutputs, type GraphIR, type LexiconGraphEdges, type LexiconWorkspaceOutputs } from "./graph-ir";
import type { LexiconPlugin } from "./lexicon";

/**
 * The hooks of a lexicon's plugin that shape a declared graph, all pure. A
 * plugin satisfies it as it is; a lexicon's `./graph-hooks` module exports the
 * same hooks without the plugin's Node imports.
 */
export type LexiconGraphHooks = Pick<LexiconPlugin, "name" | "graphEdges" | "workspaceOutputs" | "graphMeta">;

export type GraphWarn = (message: string) => void;

const why = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Add the edges the lexicons' `graphEdges` hooks resolve (#3910): CI
 * dependencies written as strings (`needs`, `uses:`, `trigger:`, `include:`,
 * `extends`), which the AttrRef walk in `buildGraphIr` cannot see. A hook that
 * throws costs its own edges and a warning, not the graph.
 */
export function withLexiconEdges(ir: GraphIR, lexicons: readonly LexiconGraphHooks[], entities: Map<string, Declarable>, warn: GraphWarn): GraphIR {
  const reports: LexiconGraphEdges[] = [];
  for (const p of lexicons) {
    if (!p.graphEdges) continue;
    try {
      const report = p.graphEdges(entities);
      if (report) reports.push(report);
    } catch (err) {
      warn(`the ${p.name} lexicon's graphEdges failed (${why(err)}); its edges are left out`);
    }
  }
  return reports.length === 0 ? ir : applyLexiconGraphEdges(ir, reports);
}

/**
 * Add the outputs the lexicons' `workspaceOutputs` hooks report (#3931) to
 * the IR's `exports`: a sql table and each of its columns, which `chant
 * workspace graph` resolves member links against. A hook that throws costs
 * its own outputs and a warning, not the graph.
 */
export function withLexiconOutputs(ir: GraphIR, lexicons: readonly LexiconGraphHooks[], entities: Map<string, Declarable>, warn: GraphWarn): GraphIR {
  const reports: LexiconWorkspaceOutputs[] = [];
  for (const p of lexicons) {
    if (!p.workspaceOutputs) continue;
    try {
      const report = p.workspaceOutputs(entities);
      if (report) reports.push(report);
    } catch (err) {
      warn(`the ${p.name} lexicon's workspaceOutputs failed (${why(err)}); its outputs are left out`);
    }
  }
  return reports.length === 0 ? ir : applyLexiconOutputs(ir, reports);
}

/**
 * Add what the lexicons' `graphMeta` hooks report to `ir.meta` (#2559). A
 * lexicon with nothing to report leaves the IR as it was, so a project that
 * declares none of their entities prints what it did before. Two lexicons
 * that answer the same key keep the first and say so on stderr.
 */
export function withGraphMeta(ir: GraphIR, lexicons: readonly LexiconGraphHooks[], entities: Map<string, Declarable>, warn: GraphWarn): GraphIR {
  const added: Record<string, unknown> = {};
  for (const p of lexicons) {
    if (!p.graphMeta) continue;
    for (const [key, value] of Object.entries(p.graphMeta(entities) ?? {})) {
      if (key in added || (ir.meta && key in ir.meta)) {
        warn(`the ${p.name} lexicon reports graph meta "${key}", which another source already set; its value is dropped`);
        continue;
      }
      added[key] = value;
    }
  }
  return Object.keys(added).length === 0 ? ir : { ...ir, meta: { ...(ir.meta ?? {}), ...added } };
}
