/**
 * The hooks `chant graph` calls on this lexicon's plugin for a TypeScript
 * project (./plugin.ts), with no Node import, so a page that builds the graph
 * in a browser (`@intentius/chant/browser-project`) calls the same ones.
 */
import type { LexiconGraphHooks } from "@intentius/chant/graph-lexicon-hooks";
import { sqlWorkspaceOutputs } from "./declared-outputs";

export const graphHooks: LexiconGraphHooks = {
  name: "sql",
  workspaceOutputs: (entities, unread) => sqlWorkspaceOutputs(entities, unread),
};
