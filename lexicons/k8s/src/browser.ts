/**
 * `@intentius/chant-lexicon-k8s/browser`: the workspace member reader with no
 * Node import, for a page that reads a folder of Kubernetes files.
 *
 * The caller hands over a read-only file system ({@link ReadOnlyFs}) and gets
 * back what `chant workspace graph` reads for a member of kind `argo-app`,
 * `flux-kustomization`, `manifests` or `kustomize`: the entities, the warnings,
 * the member report and the graph IR `chant graph --format ir` prints for the
 * member's reader project, its lint findings aside. The reader is the one the Node path runs
 * (`./portable/`).
 *
 * A page runs no `kustomize` or `kubectl`. Handed a `run` (a renderer the page
 * carries, such as kustomize built to WebAssembly), a `kustomize` member is
 * rendered through it, as the Node path renders through the binary. With
 * none, the member is read as on a machine that has neither: `rendered: false`
 * with the reason, and the chart and values nodes read as data.
 *
 * The IR is built by these steps of `chant graph`'s declared path:
 * `buildGraphIr`, `withInstanceNodes`, `meta.k8sMember` (the plugin's
 * `graphMeta`) and `applyDetail`.
 *
 * Not run:
 *
 * - Lint. A reader project sets `graph.lint: "report"`, so `chant graph` adds
 *   `meta.lint` with what the lexicon's checks found in the member's objects.
 *   Those checks are not run here, and the IR has no `meta.lint` key, which
 *   reads as "not looked" and not as "clean".
 * - Build parameters and source discovery (a reader project has no source
 *   files), and the other build roots (`kustomize.roots`, `k8sInclude` and
 *   encrypted secrets: the config and the source declare none).
 * - Ops discovery (a reader project has none).
 * - Lexicon edges and outputs (the k8s plugin has neither hook).
 * - `--traffic`, `--lens` and the capability view, which are not the default.
 *
 * `./browser.test.ts` bundles this file for the browser and fails on any Node
 * built-in it reaches, and holds its result equal to the Node path's, `meta.lint` aside.
 */

import type { Declarable } from "@intentius/chant/declarable";
import { applyDetail, type DetailLevel } from "@intentius/chant/graph-detail";
import { buildGraphIr, GRAPH_IR_VERSION, withInstanceNodes, type GraphIR } from "@intentius/chant/graph-ir";
import type { ReadOnlyFs } from "./portable/host";
import { posixHost } from "./portable/posix-host";
import type { KustomizeRunner } from "./portable/kustomize-render";
import { readK8sMember, type K8sMemberConfig, type K8sMemberReport } from "./portable/workspace-member";

export type { ReadOnlyFs } from "./portable/host";
export { memoryFs } from "./portable/posix-host";
export type { GraphIR } from "@intentius/chant/graph-ir";
export type { K8sMemberConfig, K8sMemberKind, K8sMemberReport } from "./portable/workspace-member";
export type { KustomizeRunner } from "./portable/kustomize-render";

export interface ReadK8sMemberGraphOptions {
  /** The folder, read-only. Every path the reader asks for is absolute. */
  fs: ReadOnlyFs;
  /** The member: its `kind`, its `dir` in `fs`, its `label` and the `workspace` root. */
  member: K8sMemberConfig;
  /** `chant graph --detail`, 2 by default as there. */
  detail?: DetailLevel;
  /**
   * Renders a `kustomize` member: handed the command the Node path would run
   * (`kustomize build '<dir>'`), it answers the rendered YAML. Left out, the
   * member is read unrendered.
   */
  run?: KustomizeRunner;
}

export interface K8sMemberGraphRead {
  /** The member's objects, keyed `<label>/<kindName>`. */
  entities: Map<string, Declarable>;
  warnings: string[];
  /** What `meta.k8sMember` carries. */
  report: K8sMemberReport;
  /** The graph IR as `chant graph --format ir` prints it, with no `meta.lint`. */
  ir: GraphIR & { version: number };
}

/** The runner of a page: every binary is missing. */
const noBinary = () => Promise.reject(new Error("spawn ENOENT: command not found"));

const cannotRender = (dir: string) =>
  `Cannot render kustomization "${dir}" here: rendering needs \`kustomize\`, which a page cannot run. \`chant graph\` on the machine renders it.`;

/** Read one workspace member, and build its graph IR as `chant graph` builds it. */
export async function readK8sMemberGraph(opts: ReadK8sMemberGraphOptions): Promise<K8sMemberGraphRead> {
  const { entities, warnings, report } = await readK8sMember(posixHost(opts.fs), {
    member: opts.member,
    run: opts.run ?? noBinary,
    env: {},
    listed: new Map(),
    missingBinaryReason: cannotRender,
  });
  const base = withInstanceNodes(buildGraphIr(entities), entities);
  const ir = applyDetail({ ...base, meta: { ...(base.meta ?? {}), k8sMember: report } }, opts.detail ?? 2);
  return { entities, warnings, report, ir: { version: GRAPH_IR_VERSION, ...ir } };
}
