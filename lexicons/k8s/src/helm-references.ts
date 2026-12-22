/**
 * Helm charts and values files, read from manifests as data (#5100).
 *
 * Four places name a chart: a kustomization's `helmCharts`, an Argo CD
 * Application or ApplicationSet source, a Flux `HelmRelease`, and a Terraform
 * `helm_release`. Nothing here fetches a chart, renders one or runs a binary;
 * it reads what the files say.
 *
 * ## What the reader leaves on a node
 *
 * {@link stampHelmReferences} puts a `helmReferences` key on the object that
 * names a chart: the chart references it names ({@link HelmChartRef}), and the
 * workspace-relative path of every values file it names. A kustomization with
 * `helmCharts` is itself a node ({@link kustomizationDocument}), since the
 * file is no manifest and no rendered object stands for it. The values files
 * that exist and parse become `Helm::Values` nodes ({@link helmValuesEntity}),
 * and a values file's `extraObjects` become manifest nodes of the same member,
 * so the objects a chart is told to create are in the graph with the rest.
 *
 * The edges are the catalog's. A holder's `helmReferences.valuesFiles[]`
 * names a `Helm::Values` node by its `path` (rules in ./reference-catalog.ts),
 * so a file that does not exist is a dangling reference with its path. The
 * chart nodes are shared by every member that names the chart, and are made
 * by the helm lexicon's catalog from the stamps (`sharedNodes`,
 * `@intentius/chant-lexicon-helm`), which can see every member at once.
 *
 * ## How a path resolves
 *
 * - A kustomization's `valuesFile` and `additionalValuesFiles` are relative to
 *   the kustomization's directory.
 * - An Argo `$<ref>/path` in `helm.valueFiles` names a file in the repository
 *   of the source whose `ref` is `<ref>`. The checkout is one repository, so
 *   the path is read from the workspace root, whatever that source's
 *   `repoURL` says. If the repository is another one, the file is not there
 *   and the reference is dangling, with the path as written.
 * - A relative `valueFiles` entry of a source with a git `path` is relative to
 *   that path, read from the workspace root. On a source with a `chart` it is
 *   inside the chart's package, which is not in the checkout, and is not read.
 * - A path with template syntax (`{{ ... }}`) is not read: an ApplicationSet's
 *   templated paths are expanded by the generator issue, not here.
 * - A path that leaves the workspace is not read, and is dangling.
 */
import type { Declarable } from "@intentius/chant/declarable";
import { nodeHost } from "./node-host";
import * as portable from "./portable/helm-references";

export {
  HELM_REFERENCES_KEY,
  HELM_VALUES_ANNOTATION,
  HELM_VALUES_KIND,
  generatedValuesNodes,
  hasHelmCharts,
  helmChartKey,
  helmValuesEntity,
  normalizeChartRepo,
  parseValuesFile,
  stampGeneratedApplication,
} from "./portable/helm-references";
export type { HelmChartRef, HelmReadContext, HelmReferences, HelmValuesRead } from "./portable/helm-references";

type Doc = Record<string, unknown>;

/** The first kustomization file in `dir`, parsed, or undefined. */
export function readKustomizationFile(dir: string): { file: string; doc: Doc } | undefined {
  return portable.readKustomizationFile(nodeHost, dir);
}

/**
 * The kustomization as a manifest document, for a directory whose
 * kustomization names a chart, or undefined when it names none. The file has
 * no `apiVersion` or `kind` of its own to require, so they are given their
 * kustomize defaults, and the member's label names it.
 */
export function kustomizationDocument(dir: string, label: string): Doc | undefined {
  return portable.kustomizationDocument(nodeHost, dir, label);
}

/**
 * The document with `helmReferences` on it, when it names a chart or a values
 * file. A document that names neither is returned as it is.
 */
export function stampHelmReferences(doc: Doc, ctx: portable.HelmReadContext): { doc: Doc; references?: portable.HelmReferences } {
  return portable.stampHelmReferences(nodeHost.path, doc, ctx);
}

/**
 * Read a workspace-relative values file as YAML. Returns undefined, with a
 * warning naming the file, when it is not a file, does not parse, or is not a
 * mapping; a file that does not exist is not a warning, the reference to it is
 * the dangling entry.
 */
export function readValuesFile(workspace: string, path: string, warn: (message: string) => void): portable.HelmValuesRead | undefined {
  return portable.readValuesFile(nodeHost, workspace, path, warn);
}

/**
 * Everything one member's documents say about charts: stamp each holder, and
 * add a values node for each file a holder names that exists, and a manifest
 * node for each object in those files' `extraObjects`. Returns the stamped
 * documents, in order; the nodes go into `entities`.
 */
export function readHelmReferences(opts: {
  documents: Doc[];
  ctx: portable.HelmReadContext;
  label: string;
  entities: Map<string, Declarable>;
  warnings: string[];
  memberKind: string;
}): Doc[] {
  return portable.readHelmReferences(nodeHost, opts);
}
