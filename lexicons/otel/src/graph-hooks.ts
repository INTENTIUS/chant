/**
 * The hooks `chant graph` calls on this lexicon's plugin for a TypeScript
 * project (./plugin.ts), with no Node import, so a page that builds the graph
 * in a browser (`@intentius/chant/browser-project`) calls the same ones.
 */
import type { LexiconGraphHooks } from "@intentius/chant/graph-lexicon-hooks";
import { collectorTopologyOf } from "./topology";

export const graphHooks: LexiconGraphHooks = {
  name: "otel",
  graphMeta(entities) {
    const topology = collectorTopologyOf(entities.values());
    if (topology.pipelines.length === 0 && topology.components.length === 0) return undefined;
    return { collector: topology };
  },
};
