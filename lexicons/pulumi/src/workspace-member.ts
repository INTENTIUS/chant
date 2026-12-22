/**
 * Reading a pulumi workspace member into the graph (#3179).
 *
 * `chant workspace graph` writes a reader project for a member of kind
 * `pulumi`, with `pulumi.member` in its config (see `workspace-kinds.json`).
 * The plugin's `buildRoots` hook calls {@link readPulumiMember} with the
 * `pulumi stack export` the index store holds for the member (#4546): the
 * `pulumi-up` capability writes it, secrets stripped, after each apply
 * (`./stack-export-snapshot.ts`, `refs/chant/snapshots` by default). When
 * the store holds none, the read takes the export the member has checked in,
 * at {@link PULUMI_EXPORT_FILE} in its directory. The graph read never runs
 * the program or `pulumi`: with no export there are no nodes, and
 * `meta.pulumiMember` says `exported: false` and why.
 *
 * The kind lived in the terraform lexicon until #4453 moved it here. The
 * ruling on #4450 lets chant run `pulumi preview` and `pulumi refresh
 * --preview-only` for a Pulumi member, so the old "chant never calls
 * `pulumi`" rule now covers this graph read only. The change set
 * (`./change-set.ts`) and drift (`./drift-record.ts`) run those two
 * commands, which change nothing, and the outputs read (`./member-outputs.ts`,
 * #4455) adds `pulumi stack output --json --show-secrets=false`; nothing else.
 *
 * Nodes are the export's resources, keyed `<label>/<urn tail>`, where the tail
 * is the URN after its stack and project (`aws:s3/bucket:Bucket::assets`).
 * That is the rule in `@intentius/chant/pulumi-urn` (#4456), which a
 * change set over `pulumi preview --json` and a drift record use too, so all
 * three put a resource on the same node. Provider resources
 * (`pulumi:providers:*`) and the root `pulumi:pulumi:Stack` are left out; the
 * resources that name them are not edged to them. Edges come from each
 * resource's `dependencies` and `parent`, kept only when the target is a node,
 * each with `grain: "instance"` (#4529): it joins two resources, not two
 * blocks of source. A node carries the values its resource is named by and
 * names others by (`./reference-props.ts`, #5330): inputs and the top-level
 * string outputs, minus secrets and credential-like keys, for the lexicon's
 * `referenceCatalog` to read. Nothing else of the inputs and outputs is copied.
 *
 * A member on plunge may also check in {@link PULUMI_ENGINE_GRAPH_FILE}
 * beside the export: what `plunge graph --json --stack <stack>` printed
 * (#4529, the document designed on #4520). When it is there, each node whose
 * URN it lists gets the engine's facts (`IRNode.facts`: ownership, the
 * markers plunge's record says it wrote, how ownership is known, cloud IDs,
 * record versions), and its `property` edges join the graph with `grain:
 * "property"` and the property's name as `viaAttr`. Its `dependencies`,
 * `parent` and `provider` edges are not taken: the export already gives the
 * first two, and providers have no node. The read still runs nothing. A
 * stock member's `engine-graph.json`, if one is there, is not read.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { Declarable } from "@intentius/chant/declarable";
import { readPulumiMemberOn, type PulumiMemberConfig, type PulumiMemberReport, type PulumiMemberStoredExport } from "./member-read";

export type { PulumiMemberConfig, PulumiMemberEngineGraphReport, PulumiMemberReport, PulumiMemberStoredExport } from "./member-read";

export function readPulumiMember(opts: { member: PulumiMemberConfig; stored?: PulumiMemberStoredExport }): {
  entities: Map<string, Declarable>;
  warnings: string[];
  report: PulumiMemberReport;
  /** The parsed export, when there is one that reads as JSON. The post-synth checks read it; `meta` does not carry it. */
  doc?: unknown;
} {
  return readPulumiMemberOn({ fs, path }, { ...opts, env: process.env });
}

export { PULUMI_EXPORT_FILE, lastMemberRead, lastMemberReport, setLastMemberRead, setLastMemberReport, type PulumiMemberRead } from "./member-report";
