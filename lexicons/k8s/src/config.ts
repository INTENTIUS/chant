/**
 * K8s environment → cluster binding — chant #1100.
 *
 * Every cloud lexicon binds an environment to a scope: AWS resolves `<env>`
 * to a CloudFormation stack, Azure treats `<env>` as the resource group.
 * Before this, k8s bound
 * nothing — `describeResources` shelled out to `kubectl get` with no
 * `--context`, so `chant lifecycle diff prod --live` read whichever cluster
 * `kubectl config current-context` happened to point at.
 *
 * Add this to `chant.config.ts` to pin an environment to a cluster:
 *
 * ```ts
 * import type { K8sChantConfig } from "@intentius/chant-lexicon-k8s";
 *
 * export default {
 *   lexicons: ["k8s"],
 *   k8s: {
 *     profiles: {
 *       prod: { context: "prod-eks" },
 *       staging: { context: "staging-eks" },
 *     },
 *   } satisfies K8sChantConfig,
 * };
 * ```
 *
 * `describeResources` (in `./describe-resources.ts`, and the GCP lexicon's
 * Config Connector equivalent, which observes through the same kubectl path)
 * resolves this via `@intentius/chant/kubectl-context`'s
 * `resolveClusterTarget`:
 *
 * - A declared binding is passed explicitly to the typed client on every
 *   read and write, regardless of what `kubectl` is ambiently pointed at
 *   (#1488 — the binding is a selection, not a check). A bound context the
 *   kubeconfig does not have fails with an error naming the context and the
 *   `k8s.profiles.<env>.context` binding — never by falling back to ambient.
 * - No binding for the environment keeps today's behavior — the ambient
 *   context — but logs a visible note that nothing is pinned, so the
 *   fallback is never silent. Read failures name the context that was read
 *   and the missing binding.
 *
 * `ChantConfig` uses `.passthrough()` in its Zod schema so the `k8s` key is
 * accepted at runtime without core changes, exactly like the `terraform` key
 * (see `lexicons/terraform/src/config.ts`). The type side is the declaration
 * merge at the bottom of this file — without it the snippet above compiles
 * only until someone adds `satisfies ChantConfig`, which every example
 * project does and which is the only thing type-checking the rest of the
 * file (#1370).
 *
 * Deliberately out of scope here (see the issue for the full proposal):
 * deriving the binding automatically from a declared `AWS::EKS::Cluster` /
 * AKS / GKE cluster resource, and threading the resolved context into the
 * Op write path (`op/activities/kubectl.ts`, `wait-for-ready.ts`) — both
 * already accept an optional `context` a workflow author can pass, and can
 * call `resolveClusterTarget` themselves to agree with what the read path
 * resolved. This also keeps the binding available for #1073/#1074's future
 * typed API client to inherit, rather than re-deriving it.
 */

import type { ChantConfig } from "@intentius/chant/config";
import type { RenderedPatch } from "./patch/rendered-patch";

/** A single environment's cluster binding. */
export interface K8sClusterProfile {
  /** kubectl context name this environment is bound to. */
  context: string;
  /** How `chant run <op> --on k8s` runs an op on this cluster. */
  run?: K8sRunProfile;
}

/**
 * The Job `chant run <op> --on k8s` makes for a run (#5718).
 *
 * ```ts
 * k8s: {
 *   profiles: {
 *     prod: {
 *       context: "prod-eks",
 *       run: { namespace: "chant-runs", serviceAccount: "prod-apply", image: "node:22-bookworm" },
 *     },
 *   },
 *   defaultProfile: "prod",
 * } satisfies K8sChantConfig
 * ```
 */
export interface K8sRunProfile {
  /** The namespace the Job is made in. It must exist. */
  namespace: string;
  /** The Job's service account, which is the run's identity. Default: the namespace's `default`. */
  serviceAccount?: string;
  /** The container image. It needs bash, git and Node. */
  image: string;
  /** The pod's `runtimeClassName`, such as one that starts each pod in a microVM. */
  runtimeClass?: string;
  /** The container's requests and limits. Memory and ephemeral storage are always requested, 1Gi and 4Gi unless named here. */
  resources?: { requests?: Record<string, string>; limits?: Record<string, string> };
  /** Seconds the run may take, from the moment the Job starts. Default 7200. */
  deadlineSeconds?: number;
  /** Plain environment variables for the run, such as a region. */
  env?: Record<string, string>;
  /**
   * Service account tokens the kubelet puts in the pod for a cloud to accept,
   * each at `/var/run/secrets/chant/<name>`. EKS, GKE and AKS supply their
   * own, so this is for a cluster without that.
   */
  tokens?: Array<{ name: string; audience: string; expirationSeconds?: number }>;
  /** Labels added to the pod, such as `azure.workload.identity/use`. */
  podLabels?: Record<string, string>;
  /** Annotations added to the pod. */
  podAnnotations?: Record<string, string>;
  nodeSelector?: Record<string, string>;
  tolerations?: Array<{ key?: string; operator?: string; value?: string; effect?: string; tolerationSeconds?: number }>;
  /** The repository's URL as the pod reaches it. Default: `origin`'s URL, an ssh URL rewritten to https. */
  repo?: string;
  /** The environment variable, on the machine that starts the run, holding a token for the repository. Default `CHANT_GIT_TOKEN`, when set. */
  gitToken?: { env: string };
}

export interface K8sChantConfig {
  /** Named environment → cluster bindings, keyed by environment name. */
  profiles?: Record<string, K8sClusterProfile>;
  /** The profile `chant run <op> --on k8s` uses when `--profile` names none. */
  defaultProfile?: string;
  /**
   * Exec credential-plugin commands chant may execute (chant #1074).
   *
   * On EKS, AKS and GKE, kubeconfig authentication is a subprocess:
   * `aws eks get-token`, `kubelogin`, `gke-gcloud-auth-plugin`. Those three
   * plus `kubectl` are allowed by default. Anything else the kubeconfig names
   * is refused, because an exec plugin is an arbitrary binary named in a file
   * chant did not write. Setting this **replaces** the default list.
   *
   * ```ts
   * k8s: {
   *   profiles: { prod: { context: "prod-eks" } },
   *   execCredentialPlugins: ["aws", "my-org-oidc-helper"],
   * } satisfies K8sChantConfig
   * ```
   */
  execCredentialPlugins?: string[];

  /**
   * Kustomize settings (#1548 piece 3).
   *
   * `roots` names kustomization directories that are build roots: each is
   * rendered (`kustomize build`, `kubectl kustomize` fallback) at build time
   * and the rendered documents join the manifest set — serialized into the
   * build output, ownership-stamped, checked by post-synth rules, and
   * observed by `lifecycle diff --live` like any declared resource. This is
   * how an estate that keeps its overlay tree gets a declared side without
   * converting a single manifest to typed source.
   *
   * Paths are relative to the project root (the directory holding
   * `chant.config.*`), NOT `sourceDir` — the overlay tree usually lives
   * beside the typed source, not inside it.
   *
   * An entry may also be `{ path, patches }`: the patches apply to the
   * rendered documents before they become entities (see `RenderedPatch`).
   *
   * A kustomization with `helmCharts` renders only when asked (#5112).
   * `enableHelm: true` passes `--enable-helm` to kustomize (and to `kubectl
   * kustomize`), and `helmCommand` names the `helm` binary for
   * `--helm-command`. Without `enableHelm` the root fails with a message that
   * names the charts and this option. kustomize pulls a chart that is not
   * already in the root's chart home (`helmGlobals.chartHome`, default
   * `charts/`), which reaches the network, so that is its own switch:
   * `fetchCharts: true` allows the pull, and without it a chart that is not in
   * the chart home fails naming the chart, with no network used. A pull writes
   * the chart into the root's directory.
   *
   * ```ts
   * k8s: {
   *   kustomize: {
   *     roots: [
   *       "overlays/prod",
   *       { path: "overlays/edge", patches: [{ kind: "Deployment", name: "web", merge: { spec: { replicas: 2 } } }] },
   *     ],
   *   },
   * } satisfies K8sChantConfig
   * ```
   */
  kustomize?: {
    /** Kustomization directories to render into the build, optionally with patches. */
    roots?: Array<string | { path: string; patches?: RenderedPatch[]; enableHelm?: boolean; helmCommand?: string; fetchCharts?: boolean }>;
  };

  /**
   * One workspace member read into the graph (#3179). `chant workspace graph`
   * writes this into the reader project it makes for a member of kind
   * `kustomize`, `argo-app`, `flux-kustomization` or `manifests`; it is not meant to be
   * written by hand. `dir` is the member's directory, absolute; `label` names
   * the entities (`<label>/deploymentWeb`), the member's name.
   *
   * A kustomize member is rendered, so it needs `kustomize` or `kubectl`. With
   * neither installed the graph carries no objects for it and says why on
   * `meta.k8sMember` (`rendered: false`, `reason`); a render the binary ran
   * and refused still fails. An Argo or Flux member is read from its manifests
   * and needs no binary. A `manifests` member keeps every document with an
   * `apiVersion` and a `kind`.
   */
  member?: {
    kind: "kustomize" | "argo-app" | "flux-kustomization" | "manifests";
    dir: string;
    label?: string;
    /** Kustomize only: pass `--enable-helm` (#5112). Also read from the environment as `CHANT_K8S_ENABLE_HELM=1`, which is how `chant workspace graph` is told, since it writes this config itself. */
    enableHelm?: boolean;
    /** Kustomize only: the `helm` binary for `--helm-command`. Environment: `CHANT_K8S_HELM_COMMAND`. */
    helmCommand?: string;
    /** Kustomize only: let kustomize pull a chart that is not in the chart home, which uses the network. Environment: `CHANT_K8S_FETCH_CHARTS=1`. */
    fetchCharts?: boolean;
    /** The workspace root, absolute. A `manifests` member leaves out a directory a kustomization under it lists in `resources`. */
    workspace?: string;
  };

  /**
   * Effect receipt settings (#2074, epic #1703).
   *
   * `namespace` is where this project's receipt ConfigMaps live. The name is
   * derived from the ownership fields (`chant-receipt.<stack>.<env>.<effect>`,
   * see `./effect-receipt-row.ts`); the namespace is the one part of the
   * address the ownership block cannot answer, so it is declared here. Unset,
   * receipts land in `default`, the same namespace every other namespace-less
   * k8s read and write in this lexicon falls through to. It is never derived
   * from the stack or the environment: a guessed namespace is one chant would
   * have to create, and the receipt row creates nothing but the receipt.
   *
   * ```ts
   * k8s: {
   *   receipts: { namespace: "chant-system" },
   * } satisfies K8sChantConfig
   * ```
   */
  receipts?: {
    /** Namespace the receipt ConfigMaps live in. Defaults to `default`. */
    namespace?: string;
  };

  /**
   * CRDs this project generates typed classes from, with `chant generate`.
   *
   * Each source is a CRD file in the repo, a pinned URL, or a pinned Helm
   * chart that ships CRDs; a multi-document file or bundle yields every CRD
   * in it, or only the `kinds` listed. The classes are written to
   * `src/generated/k8s/` (see `codegen.outDir`), committed, and imported like
   * any module. `chant build` fails when a source changed since the classes
   * were generated, and the generated kinds get the same spec checks
   * (WK8501/WK8502) as the CRDs the lexicon ships.
   *
   * Paths are relative to the project root. A URL needs the `sha256` of its
   * content, and a chart its `version`, so generation never depends on the
   * day it ran.
   *
   * ```ts
   * k8s: {
   *   crds: [
   *     { type: "file", path: "crds/widgets.yaml" },
   *     { type: "url", url: "https://example.com/v1.2.0/crds.yaml", sha256: "9f86d0…", kinds: ["Gadget"] },
   *   ],
   * } satisfies K8sChantConfig
   * ```
   */
  crds?: K8sProjectCrdSource[];
}

/** One `k8s.crds` entry. `kinds` keeps only the CRDs of those kinds. */
export type K8sProjectCrdSource =
  | { type: "file"; path: string; kinds?: string[] }
  | { type: "url"; url: string; sha256: string; kinds?: string[] }
  | { type: "helm"; chart: string; version: string; digest?: string; chartSubdir?: string; kinds?: string[] };

declare module "@intentius/chant/config" {
  interface ChantConfig {
    k8s?: K8sChantConfig;
  }
}

/**
 * Compile-time proof that the augmentation above reaches `ChantConfig`, the
 * same guard the forgejo lexicon carries (#1344).
 *
 * Without it this line is `Property 'k8s' does not exist on type
 * 'ChantConfig'` — which is exactly the error a project got for writing the
 * documented snippet with `satisfies ChantConfig` (#1370). It lives here
 * rather than in a test because the root tsconfig excludes test files from
 * typechecking, so a compile-time claim asserted in one is checked by nothing.
 */
export type K8sConfigNamespace = NonNullable<ChantConfig["k8s"]>;
