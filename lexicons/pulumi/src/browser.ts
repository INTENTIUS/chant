/**
 * `@intentius/chant-lexicon-pulumi/browser`: the pulumi workspace member
 * reader with no Node import, for a page that reads a folder in the browser.
 *
 * The caller hands over a read-only file system ({@link ReadOnlyFs}) and the
 * member, and gets back the entities, the warnings, the member report and the
 * graph IR `chant graph . --format ir --detail <n>` prints for the member's
 * reader project. The reader is the one the Node path runs (`./member-read.ts`).
 * Nothing here reads `process`: `PULUMI_BACKEND_URL` comes from `env`, empty by
 * default. The search for `plywood.yml` ends at the root of `fs`.
 *
 * Steps of `chant graph` run here: the member read, `buildGraphIr`,
 * `withInstanceNodes`, `meta.pulumiMember` and `applyDetail`.
 *
 * Steps not run:
 * - the export in chant's snapshot store, which `chant graph` takes before the
 *   checked-in one: it is held in git refs. The read takes `stack-export.json`;
 * - the lint pass, so there is no `meta.lint`: it builds the project and runs
 *   the post-synth checks, which run on Node;
 * - lexicon graph edges and workspace outputs: the pulumi plugin has neither hook;
 * - source discovery, Ops, `--lens`, `--traffic` and `--live`: a member's
 *   reader project has no source and no Ops, and the rest are flags.
 *
 * `./browser.test.ts` bundles this file for the browser and fails on any Node
 * built-in it reaches, and holds its result equal to the Node reader's.
 */
import type { Declarable } from "@intentius/chant/declarable";
import { applyDetail, type DetailLevel } from "@intentius/chant/graph-detail";
import { buildGraphIr, GRAPH_IR_VERSION, withInstanceNodes, type GraphIR } from "@intentius/chant/graph-ir";
import { posixReaderPath, type ReadOnlyFs } from "./member-host";
import { readPulumiMemberOn, type PulumiMemberConfig, type PulumiMemberReport } from "./member-read";

export { memoryFs, type ReadOnlyFs } from "./member-host";
export type { PulumiMemberConfig, PulumiMemberEngineGraphReport, PulumiMemberReport } from "./member-read";
export type { GraphIR } from "@intentius/chant/graph-ir";
export { PULUMI_BROWSER_ENTRY_FLOOR } from "./chant-floors";

export interface ReadPulumiMemberGraphOptions {
  /** The folder, read-only. Every path the reader asks for is absolute. */
  fs: ReadOnlyFs;
  /** The member: its absolute directory in `fs`, its name, and `engine` and `stack` when the config says. */
  member: PulumiMemberConfig;
  /** `chant graph --detail`, 2 by default as there. */
  detail?: DetailLevel;
  /** The environment the engine rule reads `PULUMI_BACKEND_URL` from. Empty by default. */
  env?: Record<string, string | undefined>;
}

export interface PulumiMemberGraphRead {
  /** One entity per resource, keyed `<label>/<urn tail>`. */
  entities: Map<string, Declarable>;
  /** What was not read, and why, one line each. */
  warnings: string[];
  /** What `meta.pulumiMember` carries. */
  report: PulumiMemberReport;
  /** The graph IR as `chant graph --format ir` prints it, without `meta.lint`. */
  ir: GraphIR & { version: number };
}

/** Read a pulumi member's checked-in export and build its graph as `chant graph` does. */
export function readPulumiMemberGraph(opts: ReadPulumiMemberGraphOptions): PulumiMemberGraphRead {
  const { entities, warnings, report } = readPulumiMemberOn(
    { fs: opts.fs, path: posixReaderPath },
    { member: opts.member, env: opts.env ?? {} },
  );
  let ir: GraphIR = withInstanceNodes(buildGraphIr(entities, opts.member.dir), entities);
  ir = { ...ir, meta: { ...ir.meta, pulumiMember: report } };
  ir = applyDetail(ir, opts.detail ?? 2);
  return { entities, warnings, report, ir: { version: GRAPH_IR_VERSION, ...ir } };
}
