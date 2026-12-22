/**
 * `@intentius/chant-lexicon-helm/browser`: the `helm-chart` member reader with
 * no Node import, for a page that reads a folder.
 *
 * A page runs no `helm`. Handed a `run` (a renderer the page carries, such as
 * Helm's template engine built to WebAssembly), the chart is rendered through
 * it, as the Node path renders through the binary. With none, a chart is read
 * as on a machine without helm: no objects, `rendered: false` with the reason.
 * Either way the result carries the graph IR `chant graph --format ir` prints
 * for the member's reader project, `meta.lint` aside. The read opens no file
 * of the chart itself, on Node or here; `fs` is taken so that the entry is
 * called as the other lexicons' are.
 *
 * The IR is built by these steps of `chant graph`'s declared path:
 * `buildGraphIr`, `withInstanceNodes`, `meta.helmMember` (the plugin's
 * `graphMeta`) and `applyDetail`.
 *
 * Not run:
 *
 * - Lint. A reader project sets `graph.lint: "report"`, so `chant graph` adds
 *   `meta.lint` with what the lexicon's checks found in the member's objects.
 *   Those checks are not run here, and the IR has no `meta.lint` key, which
 *   reads as "not looked" and not as "clean".
 * - Build parameters and source discovery (a reader project has no source
 *   files).
 * - Ops discovery (a reader project has none).
 * - Lexicon edges and outputs (the helm plugin has neither hook).
 * - `--traffic`, `--lens` and the capability view, which are not the default.
 *
 * `./browser.test.ts` bundles this file for the browser and fails on any Node
 * built-in it reaches, and holds its result equal to the Node path's, `meta.lint` aside.
 */

import type { Declarable } from "@intentius/chant/declarable";
import { applyDetail, type DetailLevel } from "@intentius/chant/graph-detail";
import { buildGraphIr, GRAPH_IR_VERSION, withInstanceNodes, type GraphIR } from "@intentius/chant/graph-ir";
import type { ReadOnlyFs } from "@intentius/chant-lexicon-k8s/portable/host";
import { posixReaderPath } from "@intentius/chant-lexicon-k8s/portable/posix-host";
import { readHelmMember, type HelmMemberConfig, type HelmMemberReport, type HelmRunner } from "./portable/workspace-member";

export type { ReadOnlyFs } from "@intentius/chant-lexicon-k8s/portable/host";
export { memoryFs } from "@intentius/chant-lexicon-k8s/portable/posix-host";
export type { GraphIR } from "@intentius/chant/graph-ir";
export type { HelmMemberConfig, HelmMemberReport, HelmRunner } from "./portable/workspace-member";

export interface ReadHelmMemberGraphOptions {
  /** The folder, read-only. */
  fs: ReadOnlyFs;
  /** The member: the chart's `dir` in `fs` and its `label`. */
  member: HelmMemberConfig;
  /** `chant graph --detail`, 2 by default as there. */
  detail?: DetailLevel;
  /** Renders the chart: handed `helm`'s arguments (`template <name> <dir>`), it answers the manifest. Left out, the chart is read unrendered. */
  run?: HelmRunner;
}

export interface HelmMemberGraphRead {
  entities: Map<string, Declarable>;
  warnings: string[];
  /** What `meta.helmMember` carries. */
  report: HelmMemberReport;
  /** The graph IR as `chant graph --format ir` prints it, with no `meta.lint`. */
  ir: GraphIR & { version: number };
}

/** The runner of a page: the binary is missing. */
const noBinary = () => Promise.reject(Object.assign(new Error("spawn helm ENOENT"), { code: "ENOENT" }));

const cannotRender = (dir: string) =>
  `Cannot render chart "${dir}" here: rendering needs \`helm\`, which a page cannot run. \`chant graph\` on the machine renders it.`;

/** Read one `helm-chart` member, and build its graph IR as `chant graph` builds it. */
export async function readHelmMemberGraph(opts: ReadHelmMemberGraphOptions): Promise<HelmMemberGraphRead> {
  const { entities, warnings, report } = await readHelmMember(posixReaderPath, { member: opts.member, run: opts.run ?? noBinary, missingBinaryReason: cannotRender });
  const base = withInstanceNodes(buildGraphIr(entities), entities);
  const ir = applyDetail({ ...base, meta: { ...(base.meta ?? {}), helmMember: report } }, opts.detail ?? 2);
  return { entities, warnings, report, ir: { version: GRAPH_IR_VERSION, ...ir } };
}
