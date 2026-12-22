/**
 * Reading a workspace member into the graph (#3179, #5096).
 *
 * `chant workspace graph` writes a reader project for a member of kind
 * `kustomize`, `argo-app`, `flux-kustomization` or `manifests`, with
 * `k8s.member` in its config (see `workspace-kinds.json`). The k8s plugin's
 * `buildRoots` hook calls {@link readK8sMember}, and the objects it returns are
 * the member's nodes.
 *
 * - `kustomize` renders the directory through the kustomize runner (`kustomize
 *   build`, `kubectl kustomize` fallback). With neither binary installed there
 *   is nothing to read: the member contributes no objects and its report says
 *   `rendered: false` with the reason. A render the binary ran and refused is
 *   not that case and still throws.
 * - `argo-app` and `flux-kustomization` read the directory's YAML files and keep
 *   the documents of their kinds. No binary is involved.
 * - `manifests` reads the directory's YAML files and keeps every document with
 *   a string `apiVersion` and `kind`, whatever the kind, so a custom resource
 *   with no lexicon class is a node too. No binary is involved. A directory
 *   that a kustomization in the workspace lists in `resources` is not read:
 *   the kustomize member has its objects.
 *
 * An Argo CD cluster Secret (a Secret labelled `argocd.argoproj.io/secret-type:
 * cluster`) is kept by the `argo-app` and `manifests` kinds, cut down to its
 * metadata and the `name` and `server` it registers (#5101, ./cluster-secret.ts).
 * Its other data holds the cluster's credentials, which the graph does not carry.
 *
 * A YAML file that does not parse, such as a chart template, is a warning that
 * names the file; the member's other files are still read.
 */
import type { Declarable } from "@intentius/chant/declarable";
import { defaultKustomizeRunner, type KustomizeHelmOptions, type KustomizeRunner } from "./kustomize/render";
import { nodeHost } from "./node-host";
import * as portable from "./portable/workspace-member";
import type { K8sMemberConfig, K8sMemberReport } from "./portable/workspace-member";

export type { K8sMemberConfig, K8sMemberKind, K8sMemberReport } from "./portable/workspace-member";

/** One scan per workspace root per process. */
const listedCache: portable.ListedCache = new Map();

/** The Helm settings of a kustomize member: its config, or the environment when the config sets none. */
export function memberHelmOptions(member: K8sMemberConfig, env: NodeJS.ProcessEnv = process.env): KustomizeHelmOptions {
  return portable.memberHelmOptions(member, env);
}

export async function readK8sMember(opts: {
  member: K8sMemberConfig;
  /** Injectable renderer (tests); defaults to the real subprocess runner. */
  run?: KustomizeRunner;
}): Promise<{ entities: Map<string, Declarable>; warnings: string[]; report: K8sMemberReport }> {
  return portable.readK8sMember(nodeHost, { member: opts.member, run: opts.run ?? defaultKustomizeRunner, env: process.env, listed: listedCache });
}

export { lastMemberReport, setLastMemberReport } from "./member-report";
