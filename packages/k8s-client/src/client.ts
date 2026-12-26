/**
 * The chant Kubernetes API client — chant #1074.
 *
 * ## What is rented and what is chant's
 *
 * `@kubernetes/client-node` supplies transport and authentication: kubeconfig
 * parsing and merging, client certificates, bearer tokens, exec credential
 * plugins with expiry-aware caching, in-cluster service-account credentials,
 * TLS (CA bundles, `insecure-skip-tls-verify`, `tls-server-name`), HTTP and
 * SOCKS proxies, and impersonation. That work is done, maintained, and
 * security-sensitive; reimplementing it buys nothing.
 *
 * Chant supplies the rest: resource resolution through the cluster's own
 * discovery (rather than a table someone has to keep extending), bounded
 * concurrency, typed failures, an exec-plugin allowlist, and credential
 * provenance.
 *
 * ## Raw objects, not deserialized models
 *
 * The library also ships `KubernetesObjectApi`, which does path construction
 * and discovery. It is not used, for one reason: it runs every response
 * through `ObjectSerializer`, which coerces known kinds into generated model
 * classes — dropping fields the model does not declare and turning timestamps
 * into `Date`s — while passing CRDs through raw. An observation path must not
 * behave differently for a Deployment and a RayCluster, and `managedFields`
 * (the epic's whole point, chant #1076) is exactly the sort of field a model
 * coercion loses. So requests are issued against the library's `RequestContext`
 * and the JSON is used as it arrived.
 *
 * ## The one seam
 *
 * `requestLayer` replaces the library's HTTP send and nothing else. Everything
 * above it — kubeconfig parsing, context selection, URL construction, the auth
 * path that writes the `Authorization` header — runs for real, which is what
 * makes a test that injects one worth writing.
 */

import type * as k8s from "@kubernetes/client-node";
import {
  K8sApiError,
  K8sClientUnavailableError,
  K8sTransportError,
  KubeConfigError,
  UnknownResourceError,
} from "./errors";
import { assertExecCredentialAllowed, credentialPathOf, DEFAULT_EXEC_ALLOWLIST } from "./credentials";
import { asFieldManagerConflict } from "./conflict";
import { assertValidFieldManager, CHANT_FIELD_MANAGER } from "./field-manager";
import { DEFAULT_CONCURRENCY, mapConcurrent } from "./concurrency";
import { loadKubeConfig } from "./kubeconfig";
import { isExpiredFrame, parseWatchFrames, resourceVersionOf, streamLines, streamText, type WatchFrame } from "./watch";
import type {
  ApiResourceInfo,
  ClientProvenance,
  K8sClientOptions,
  K8sObject,
  ObjectRef,
  RequestContextLike,
  ResourceSelector,
  ResponseContextLike,
  KubeconfigContextInfo,
  KubeconfigView,
} from "./types";

type ClientNode = typeof import("@kubernetes/client-node");

let clientNodeModule: Promise<ClientNode> | undefined;

/**
 * Load `@kubernetes/client-node`, once per process.
 *
 * Deliberately a function, not a module-level `await import`: this package is
 * an optional dependency reached only from chant's read/write paths, and
 * resolving it at module load would defeat that. Nothing here touches the
 * filesystem at module init either (chant #1081).
 */
export async function loadClientNode(): Promise<ClientNode> {
  if (!clientNodeModule) {
    clientNodeModule = import("@kubernetes/client-node").catch((err: unknown) => {
      clientNodeModule = undefined;
      throw new K8sClientUnavailableError(err);
    });
  }
  return clientNodeModule;
}

/** True when `@kubernetes/client-node` can be loaded in this install. */
export async function isK8sClientAvailable(): Promise<boolean> {
  try {
    await loadClientNode();
    return true;
  } catch {
    return false;
  }
}

/**
 * The kubeconfig's own current-context, without building a client.
 *
 * This is what the environment→cluster binding compares against (chant #1100):
 * "the ambient context" is a property of the kubeconfig, and reading it should
 * not require the kubeconfig to also resolve to a usable cluster — a binding
 * pointing at a valid context has to survive a broken current-context, which is
 * exactly the situation the binding exists to fix. Returns undefined when no
 * kubeconfig can be read at all.
 */
export async function readAmbientContext(
  options: Pick<K8sClientOptions, "kubeconfig" | "kubeconfigPath"> = {},
): Promise<string | undefined> {
  try {
    const { kc } = loadKubeConfig(await loadClientNode(), options);
    return kc.getCurrentContext() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The merged kubeconfig's contexts and their apiservers, without building a
 * client (chant #1630).
 *
 * A lens showing an operator which cluster the k8s half is being read from
 * needs an address out of a file, not a client about to talk to one. Going
 * through `createK8sClient` for that answer refuses in two places it should
 * not: an auth plugin outside the exec allowlist throws, so a cluster whose
 * address is sitting right there in the kubeconfig — and which kubectl reads
 * without complaint — reports as no target at all; and a context resolving to
 * no cluster throws where the caller wants "nothing to report". Both refusals
 * are right for a client that is about to send a request and wrong for a
 * config read. Enumerating also takes one client per context, and enumerating
 * is exactly what a lens does.
 *
 * So: no credential touched, no exec plugin run, no request issued. Every
 * failure — no kubeconfig, an unreadable one, `@kubernetes/client-node` not
 * installed — is an empty result rather than a throw, because a lens on an
 * aws-only project running on a machine that has never seen Kubernetes has
 * nothing to report and nothing to fail about.
 *
 * `server` per context rather than a separate cluster map: joining the two is
 * what every caller does anyway.
 */
export async function readKubeconfigView(
  options: Pick<K8sClientOptions, "kubeconfig" | "kubeconfigPath"> = {},
): Promise<KubeconfigView> {
  let kc;
  try {
    ({ kc } = loadKubeConfig(await loadClientNode(), options));
  } catch {
    return { contexts: [] };
  }
  try {
    const servers = new Map<string, string | undefined>();
    for (const cluster of kc.getClusters()) servers.set(cluster.name, cluster.server || undefined);
    const contexts: KubeconfigContextInfo[] = kc.getContexts().map((context) => {
      const server = servers.get(context.cluster);
      return {
        name: context.name,
        cluster: context.cluster ?? "",
        ...(context.user ? { user: context.user } : {}),
        ...(context.namespace ? { namespace: context.namespace } : {}),
        ...(server ? { server } : {}),
      };
    });
    return { contexts, ...(kc.getCurrentContext() ? { currentContext: kc.getCurrentContext() } : {}) };
  } catch {
    return { contexts: [] };
  }
}

/** Options for a single object read. */
export interface ReadOptions {
  signal?: AbortSignal;
}

/** Options for {@link K8sClient.apply}. */
export interface ApplyOptions {
  /**
   * Field manager recorded on the fields this apply owns. Defaults to the bare
   * `chant`; the k8s lexicon passes the stack-qualified `chant:<stack>` derived
   * by {@link import("./field-manager").fieldManagerFor} (chant #1075).
   */
  fieldManager?: string;
  /**
   * Take ownership of fields another manager owns instead of failing with a
   * {@link import("./conflict").FieldManagerConflictError}. **Default false,
   * and nothing in chant sets it for you** — transferring ownership of a live
   * field is a decision, not a retry (chant #1075).
   */
  force?: boolean;
  /** Server-side dry run — validates and returns the result, persists nothing. */
  dryRun?: boolean;
  signal?: AbortSignal;
}

/** Options for {@link K8sClient.create}. */
export interface CreateOptions {
  /** Field manager recorded on the fields this create sets. Defaults to the bare `chant`. */
  fieldManager?: string;
  signal?: AbortSignal;
}

/** Options for {@link K8sClient.delete}. */
export interface DeleteOptions {
  /** Delete only the object with this uid. The server answers 409 when the name has since been given to another. */
  uid?: string;
  /** `Foreground`, `Background` or `Orphan`. Omitted leaves the server's default. */
  propagationPolicy?: "Foreground" | "Background" | "Orphan";
  /** Server-side dry run — validates, deletes nothing. */
  dryRun?: boolean;
  signal?: AbortSignal;
}

/** Options for {@link K8sClient.list}. */
export interface ListOptions {
  /** Restrict to one namespace. Omitted lists across all of them. */
  namespace?: string;
  /** A label selector, e.g. `app.kubernetes.io/managed-by=chant`. */
  labelSelector?: string;
  signal?: AbortSignal;
}

/** Options for {@link K8sClient.readLog} (chant #1079). */
export interface ReadLogOptions {
  /** Container name. Required by the API server when a Pod has more than one. */
  container?: string;
  /** Read the previous (crashed/restarted) container instance's log. */
  previous?: boolean;
  /** Only the last N lines. */
  tailLines?: number;
  /** Only entries from the last N seconds. */
  sinceSeconds?: number;
  /** Prefix each line with its RFC3339 timestamp. */
  timestamps?: boolean;
  signal?: AbortSignal;
}

/** Options for {@link K8sClient.followLog} (#5718). */
export interface FollowLogOptions extends ReadLogOptions {
  /**
   * Only entries at or after this RFC 3339 time. The server reads it to the
   * second, so a caller that reconnects gets that second's lines again.
   */
  sinceTime?: string;
}

/**
 * Options for {@link K8sClient.watch} (chant #1981).
 *
 * A watch is a trigger channel, so the interesting options are the ones that
 * bound it (a namespace, a label selector) rather than anything about what
 * comes back.
 */
export interface WatchOptions {
  /** Restrict to one namespace. Omitted watches across all of them. */
  namespace?: string;
  /** A label selector, e.g. `app.kubernetes.io/managed-by=chant`. */
  labelSelector?: string;
  /**
   * Called once per event frame, with the frame the server sent.
   *
   * The frame is passed through verbatim rather than interpreted, because this
   * package has no opinion about what a change means. Chant's own consumer
   * (the k8s lexicon's `subscribeChanges`) ignores it entirely and calls a
   * no-argument `onChange`, which is the rule that keeps a watch event from
   * ever becoming an observation.
   */
  onEvent?(frame: WatchFrame): void;
  /**
   * The watch ended for a reason that is not "you closed it". Called at most
   * once, and the watch is over when it is: re-establishing is the caller's
   * decision, made with the caller's own backoff.
   */
  onError?(message: string): void;
  /** Aborts the watch, exactly as {@link WatchHandle.close} does. */
  signal?: AbortSignal;
  /**
   * How long to wait before reopening a stream the server closed cleanly.
   * The API server ends a watch connection every few minutes by design, which
   * is a reconnect rather than a failure. @default 1000
   */
  reopenDelayMs?: number;
}

/** A live watch. Returned by {@link K8sClient.watch}. */
export interface WatchHandle {
  /**
   * Stop the watch and release its connection. Idempotent, and safe to call
   * after the watch has already ended on its own. Resolves once the reader
   * has actually unwound, so a caller that closes and then asserts on request
   * counts is not racing the stream.
   */
  close(): Promise<void>;
  /** Resolves when the watch is over, however it ended. Never rejects. */
  readonly done: Promise<void>;
}

/** The client surface the k8s lexicon consumes. */
export interface K8sClient {
  /** Where this client is pointed and what authorized it. */
  readonly provenance: ClientProvenance;
  /** Namespace the resolved context defaults to. */
  readonly defaultNamespace: string;
  /**
   * Resolve a selector against the cluster's API discovery. Returns undefined
   * when discovery answered and reported no such resource — which means no
   * instance of it can exist.
   */
  resolve(selector: ResourceSelector, signal?: AbortSignal): Promise<ApiResourceInfo | undefined>;
  /** GET one object. Throws {@link K8sApiError} with `notFound` when absent. */
  read(ref: ObjectRef, options?: ReadOptions): Promise<K8sObject>;
  /**
   * The exact request path {@link read} would GET for this ref — apiVersion and
   * kind resolved against the cluster's own discovery (which supplies the
   * plural and the scope), and the namespace defaulted from the resolved
   * context when the ref carries none. `undefined` when discovery does not
   * serve the kind, where no path exists.
   *
   * This is the observation wire's resolved query address (chant #1620): the
   * per-entity record of what was actually asked of the cluster, so a
   * consumer can tell "looked in the wrong place" from "not there".
   */
  pathFor(ref: ObjectRef, signal?: AbortSignal): Promise<string | undefined>;
  /** GET one object, returning undefined instead of throwing on a 404. */
  readIfPresent(ref: ObjectRef, options?: ReadOptions): Promise<K8sObject | undefined>;
  /** LIST a kind, optionally namespaced and label-filtered. Follows `continue` tokens. */
  list(selector: ResourceSelector, options?: ListOptions): Promise<K8sObject[]>;
  /**
   * WATCH a kind: a long-lived `GET ...?watch=1&resourceVersion=<rv>` whose
   * NDJSON frames arrive at `options.onEvent` until somebody closes it (chant
   * #1981).
   *
   * The `resourceVersion` comes from a LIST issued first, which is the only
   * way to start a watch without a gap. A `410 Gone`, the server saying that
   * version has aged out of its change history, re-LISTs and resumes from the
   * new version rather than retrying the stale one; a stream the server closes
   * cleanly is reopened from the last version seen. Anything else ends the
   * watch through `options.onError`.
   */
  watch(selector: ResourceSelector, options?: WatchOptions): Promise<WatchHandle>;
  /**
   * GET a Pod's `/log` subresource — plain text, not JSON, which is why this
   * is its own method rather than a `read` variant. A snapshot: the log as it
   * is now. {@link followLog} is the stream.
   */
  readLog(ref: ObjectRef, options?: ReadLogOptions): Promise<string>;
  /**
   * Follow a Pod's log over one connection (#5718): what is there already,
   * then text as the container prints it, in pieces that do not end on line
   * boundaries. The iteration ends when the server closes the stream, which it
   * does when the container ends and also when a proxy or the kubelet gives up
   * on the connection, so a caller that needs the whole log looks at the Pod
   * and follows again with `sinceTime`. Aborting `signal` ends it quietly.
   *
   * Throws {@link K8sApiError} when the server refuses (a container that has
   * not started is a 400) and {@link K8sTransportError} when the connection
   * breaks.
   */
  followLog(ref: ObjectRef, options?: FollowLogOptions): AsyncGenerator<string>;
  /**
   * POST a new object. Throws {@link K8sApiError} with reason `AlreadyExists`
   * when the name is taken, which is what makes it a lock where {@link apply}
   * would update the object that is there.
   */
  create(object: K8sObject, options?: CreateOptions): Promise<K8sObject>;
  /** Server-side apply one object. Creates it when absent. */
  apply(object: K8sObject, options?: ApplyOptions): Promise<K8sObject>;
  /** DELETE one object. Throws {@link K8sApiError} with `notFound` when absent. */
  delete(ref: ObjectRef, options?: DeleteOptions): Promise<void>;
  /** Run `fn` over `items` with this client's concurrency ceiling. */
  concurrently<T, R>(items: readonly T[], fn: (item: T, index: number) => Promise<R>): Promise<R[]>;
  /**
   * Every resource a groupVersion serves, from the cluster's own discovery
   * (chant #1517) — what the runtime-children sweep enumerates so a custom
   * kind's instances are reachable without a table someone maintains.
   * Subresources (`pods/log`) are excluded. `[]` when the cluster serves no
   * such groupVersion — an answer, not a failure. Cached like `resolve`.
   */
  resources(apiVersion: string, signal?: AbortSignal): Promise<ApiResourceInfo[]>;
  /**
   * One groupVersion per API group the cluster serves — each group's own
   * `preferredVersion` (falling back to its first listed version), with the
   * core group's `v1` first (chant #1517). This is the discovery-driven
   * sweep's enumeration unit: one version per group names every kind exactly
   * once, without re-listing the same resources at a second served version.
   * Cached for the client's lifetime, like the rest of discovery.
   */
  preferredGroupVersions(signal?: AbortSignal): Promise<string[]>;
  /**
   * Who the API server says this client authenticates as (chant #1982) —
   * `SelfSubjectReview`, the call behind `kubectl auth whoami`. `undefined`
   * when the cluster serves no version of the review API, which is an answer
   * rather than a failure: an older cluster simply cannot be asked.
   *
   * Non-mutating despite the POST: the review is evaluated against the
   * request's own credentials and never persisted, which is what lets a
   * read-only pre-flight command use it.
   */
  selfSubjectReview(signal?: AbortSignal): Promise<SelfSubjectInfo | undefined>;
  /** The API resource lists discovery has been asked for so far, for tests and diagnostics. */
  discoveryCacheKeys(): string[];
}

/**
 * The subject a `SelfSubjectReview` reports. A principal and its groups —
 * never a token, and the API server never echoes one back.
 */
export interface SelfSubjectInfo {
  /** `system:serviceaccount:<ns>:<name>`, an OIDC subject, a certificate CN. */
  username: string;
  uid?: string;
  groups?: string[];
}

/** The versions of the review API to try, newest first. `v1` landed in 1.28. */
const SELF_SUBJECT_REVIEW_VERSIONS = ["v1", "v1beta1", "v1alpha1"] as const;

interface SelfSubjectReviewResponse {
  status?: { userInfo?: { username?: string; uid?: string; groups?: string[] } };
}

interface ApiResourceListResponse {
  groupVersion?: string;
  resources?: Array<{
    name?: string;
    singularName?: string;
    namespaced?: boolean;
    kind?: string;
    verbs?: string[];
    shortNames?: string[];
  }>;
}

/** The `/api` + `/apis` root discovery documents, kept structured so both the
 * flat enumeration (`servedGroupVersions`) and the one-per-group enumeration
 * (`preferredGroupVersions`, chant #1517) derive from a single cached fetch. */
interface RootDiscovery {
  coreVersions: string[];
  groups: Array<{ preferred?: string; versions: string[] }>;
}

/**
 * Build a client. Nothing is read from the network here — the kubeconfig is
 * parsed, the context resolved, and the credential policy enforced, all before
 * the first request, so a refusal happens before any exec plugin runs.
 */
export async function createK8sClient(options: K8sClientOptions = {}): Promise<K8sClient> {
  const mod = await loadClientNode();

  // kubectl's merge semantics, not client-node's (#1630): a KUBECONFIG list
  // with overlapping names resolves first-wins instead of throwing, and
  // current-context comes from the first file that sets one.
  const { kc, source: kubeconfigSource } = loadKubeConfig(mod, options);

  if (options.context !== undefined) {
    if (!kc.getContextObject(options.context)) {
      const known = kc.getContexts().map((c) => c.name);
      throw new KubeConfigError(
        `the kubeconfig has no context named "${options.context}" ` +
          `(it has ${known.length > 0 ? known.map((n) => `"${n}"`).join(", ") : "no contexts at all"}). ` +
          `This is the context the environment is bound to via k8s.profiles.<env>.context.`,
      );
    }
    kc.setCurrentContext(options.context);
  }

  const cluster = kc.getCurrentCluster();
  if (!cluster) {
    throw new KubeConfigError(
      `the kubeconfig resolves to no cluster for context "${kc.getCurrentContext() || "(unset)"}"`,
    );
  }

  const user = kc.getCurrentUser();
  // Before anything is sent, and therefore before any credential plugin runs.
  assertExecCredentialAllowed(user, options.execAllowlist ?? DEFAULT_EXEC_ALLOWLIST);

  const provenance: ClientProvenance = {
    server: cluster.server,
    context: kc.getCurrentContext() || undefined,
    contextSource: options.contextSource ?? "ambient",
    kubeconfigSource,
    ...credentialPathOf(user),
  };

  const configuration = mod.createConfiguration({
    baseServer: new mod.ServerConfiguration(cluster.server, {}),
    authMethods: { default: kc },
    ...(options.requestLayer
      ? {
          httpApi: mod.wrapHttpLibrary({
            send: (request: k8s.RequestContext) =>
              Promise.resolve(
                options.requestLayer!.send(request as unknown as RequestContextLike),
              ) as Promise<k8s.ResponseContext>,
          }),
        }
      : {}),
  });

  const defaultNamespace = kc.getContextObject(kc.getCurrentContext())?.namespace || "default";
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;

  // Which cluster this client reads, in words, stamped onto every failure it
  // throws (chant #1488). A `read-failed` that does not say which context it
  // read turned "the ambient context moved" into an afternoon of debugging;
  // naming it here — at construction, once — means every read path's
  // classification carries it without each caller remembering to.
  const contextNote = `context "${provenance.context ?? "(unset)"}" (${options.contextLabel ?? provenance.contextSource})`;
  function noted<T extends { contextNote?: string }>(err: T): T {
    err.contextNote = contextNote;
    return err;
  }

  // apiVersion → its APIResourceList, or null when the cluster does not serve
  // that group/version at all. Promises are cached, not values, so N entities
  // resolved concurrently issue one discovery request between them rather
  // than N identical ones.
  const discoveryCache = new Map<string, Promise<ApiResourceListResponse | null>>();
  let rootDiscoveryCache: Promise<RootDiscovery> | undefined;

  async function send(
    path: string,
    method: "GET" | "PATCH" | "POST" | "PUT" | "DELETE",
    opts: {
      query?: Record<string, string>;
      body?: string;
      contentType?: string;
      signal?: AbortSignal;
      target?: string;
    } = {},
  ): Promise<{ status: number; body: string }> {
    const ctx = configuration.baseServer.makeRequestContext(path, method as k8s.HttpMethod);
    ctx.setHeaderParam("Accept", "application/json");
    for (const [key, value] of Object.entries(opts.query ?? {})) ctx.setQueryParam(key, value);
    if (opts.body !== undefined) {
      ctx.setHeaderParam("Content-Type", opts.contentType ?? "application/json");
      ctx.setBody(opts.body);
    }
    if (opts.signal) ctx.setSignal(opts.signal);

    // Auth runs per request: an exec plugin's token can expire mid-observation,
    // and client-node re-invokes it only when it has to.
    await kc.applySecurityAuthentication(ctx);

    let response: ResponseContextLike;
    try {
      response = (await configuration.httpApi
        .send(ctx)
        .toPromise()) as unknown as ResponseContextLike;
    } catch (err) {
      throw noted(
        new K8sTransportError(err instanceof Error ? err.message : String(err), opts.target ?? `${method} ${path}`, {
          cause: err,
        }),
      );
    }

    let text: string;
    try {
      text = await response.body.text();
    } catch (err) {
      throw noted(
        new K8sTransportError(
          `response body could not be read: ${err instanceof Error ? err.message : String(err)}`,
          opts.target ?? `${method} ${path}`,
          { cause: err },
        ),
      );
    }
    return { status: response.httpStatusCode, body: text };
  }

  async function sendJson<T>(
    path: string,
    method: "GET" | "PATCH" | "POST" | "PUT" | "DELETE",
    opts: Parameters<typeof send>[2] = {},
  ): Promise<T> {
    const { status, body } = await send(path, method, opts);
    if (status < 200 || status > 299) {
      throw noted(K8sApiError.fromResponse(status, body, opts.target));
    }
    try {
      return JSON.parse(body) as T;
    } catch (err) {
      throw noted(
        new K8sTransportError(
          `the API server returned HTTP ${status} with a body that is not JSON`,
          opts.target ?? `${method} ${path}`,
          { cause: err },
        ),
      );
    }
  }

  async function apiResourceList(apiVersion: string, signal?: AbortSignal): Promise<ApiResourceListResponse | null> {
    const cached = discoveryCache.get(apiVersion);
    if (cached) return cached;
    const pending = (async () => {
      try {
        return await sendJson<ApiResourceListResponse>(apiVersionPath(apiVersion), "GET", {
          signal,
          target: `discovery ${apiVersion}`,
        });
      } catch (err) {
        // A 404 on the discovery document means the cluster serves no such
        // group/version. That is an answer, not a failure — cache it.
        if (err instanceof K8sApiError && err.notFound) return null;
        discoveryCache.delete(apiVersion);
        throw err;
      }
    })();
    discoveryCache.set(apiVersion, pending);
    return pending;
  }

  async function rootDiscovery(signal?: AbortSignal): Promise<RootDiscovery> {
    if (rootDiscoveryCache) return rootDiscoveryCache;
    rootDiscoveryCache = (async (): Promise<RootDiscovery> => {
      const core = await sendJson<{ versions?: string[] }>("/api", "GET", {
        signal,
        target: "discovery /api",
      });
      const groups = await sendJson<{
        groups?: Array<{
          name?: string;
          preferredVersion?: { groupVersion?: string };
          versions?: Array<{ groupVersion?: string }>;
        }>;
      }>("/apis", "GET", { signal, target: "discovery /apis" });
      return {
        coreVersions: core.versions ?? ["v1"],
        groups: (groups.groups ?? []).map((group) => ({
          preferred: group.preferredVersion?.groupVersion,
          versions: (group.versions ?? [])
            .map((v) => v.groupVersion)
            .filter((gv): gv is string => typeof gv === "string" && gv.length > 0),
        })),
      };
    })().catch((err: unknown) => {
      rootDiscoveryCache = undefined;
      throw err;
    });
    return rootDiscoveryCache;
  }

  async function servedGroupVersions(signal?: AbortSignal): Promise<string[]> {
    const root = await rootDiscovery(signal);
    const out: string[] = [...root.coreVersions];
    for (const group of root.groups) {
      if (group.preferred) out.push(group.preferred);
      for (const gv of group.versions) {
        if (gv !== group.preferred) out.push(gv);
      }
    }
    return [...new Set(out)];
  }

  async function preferredGroupVersions(signal?: AbortSignal): Promise<string[]> {
    const root = await rootDiscovery(signal);
    const core = root.coreVersions.includes("v1") ? "v1" : root.coreVersions[0];
    const out: string[] = core ? [core] : [];
    for (const group of root.groups) {
      const gv = group.preferred ?? group.versions[0];
      if (gv) out.push(gv);
    }
    return [...new Set(out)];
  }

  function toInfo(apiVersion: string, entry: NonNullable<ApiResourceListResponse["resources"]>[number]): ApiResourceInfo {
    const [group, version] = splitApiVersion(apiVersion);
    return {
      name: entry.name ?? "",
      singularName: entry.singularName || undefined,
      kind: entry.kind ?? "",
      namespaced: entry.namespaced === true,
      verbs: entry.verbs ?? [],
      shortNames: entry.shortNames,
      group,
      version,
      apiVersion,
    };
  }

  async function resolveByGvk(
    apiVersion: string,
    kind: string,
    signal?: AbortSignal,
  ): Promise<ApiResourceInfo | undefined> {
    const list = await apiResourceList(apiVersion, signal);
    if (!list) return undefined;
    const entry = (list.resources ?? []).find((r) => r.kind === kind && !(r.name ?? "").includes("/"));
    return entry ? toInfo(apiVersion, entry) : undefined;
  }

  async function resolveByResourceString(
    resource: string,
    group: string | undefined,
    signal?: AbortSignal,
  ): Promise<ApiResourceInfo | undefined> {
    // `kubectl get raycluster.ray.io` — everything after the first dot is the
    // API group, which is how kubectl itself disambiguates.
    const dot = resource.indexOf(".");
    const bare = dot === -1 ? resource : resource.slice(0, dot);
    const fromString = dot === -1 ? undefined : resource.slice(dot + 1);
    const wantedGroup = fromString ?? group;
    const needle = bare.toLowerCase();

    const all = await servedGroupVersions(signal);
    const candidates =
      wantedGroup === undefined
        ? all
        : all.filter((gv) => splitApiVersion(gv)[0] === (wantedGroup === "" ? "" : wantedGroup));

    const lists = await mapConcurrent(
      candidates,
      async (gv) => ({ gv, list: await apiResourceList(gv, signal).catch(() => null) }),
      concurrency,
    );

    // Plural first, then singular, then kind, then short names — kubectl's own
    // precedence, so `kubectl get certificate` and this agree.
    const matchers: Array<(r: NonNullable<ApiResourceListResponse["resources"]>[number]) => boolean> = [
      (r) => (r.name ?? "").toLowerCase() === needle,
      (r) => (r.singularName ?? "").toLowerCase() === needle,
      (r) => (r.kind ?? "").toLowerCase() === needle,
      (r) => (r.shortNames ?? []).some((s) => s.toLowerCase() === needle),
    ];
    for (const matches of matchers) {
      for (const { gv, list } of lists) {
        const entry = (list?.resources ?? []).find((r) => !(r.name ?? "").includes("/") && matches(r));
        if (entry) return toInfo(gv, entry);
      }
    }
    return undefined;
  }

  async function resolve(selector: ResourceSelector, signal?: AbortSignal): Promise<ApiResourceInfo | undefined> {
    return "apiVersion" in selector
      ? resolveByGvk(selector.apiVersion, selector.kind, signal)
      : resolveByResourceString(selector.resource, selector.group, signal);
  }

  async function resolveOrThrow(selector: ResourceSelector, signal?: AbortSignal): Promise<ApiResourceInfo> {
    const info = await resolve(selector, signal);
    if (!info) throw new UnknownResourceError(selectorText(selector));
    return info;
  }

  function objectPath(info: ApiResourceInfo, name: string | undefined, namespace: string | undefined): string {
    const parts = [apiVersionPath(info.apiVersion)];
    if (info.namespaced) parts.push("namespaces", encodeURIComponent(namespace || defaultNamespace));
    parts.push(info.name);
    if (name) parts.push(encodeURIComponent(name));
    return parts.join("/");
  }

  async function pathFor(ref: ObjectRef, signal?: AbortSignal): Promise<string | undefined> {
    const info = await resolve({ apiVersion: ref.apiVersion, kind: ref.kind }, signal);
    if (!info) return undefined;
    return objectPath(info, ref.name, ref.namespace);
  }

  async function read(ref: ObjectRef, opts: ReadOptions = {}): Promise<K8sObject> {
    const info = await resolveOrThrow({ apiVersion: ref.apiVersion, kind: ref.kind }, opts.signal);
    return sendJson<K8sObject>(objectPath(info, ref.name, ref.namespace), "GET", {
      signal: opts.signal,
      target: refText(ref),
    });
  }

  async function readIfPresent(ref: ObjectRef, opts: ReadOptions = {}): Promise<K8sObject | undefined> {
    try {
      return await read(ref, opts);
    } catch (err) {
      if (err instanceof K8sApiError && err.notFound) return undefined;
      throw err;
    }
  }

  async function list(selector: ResourceSelector, opts: ListOptions = {}): Promise<K8sObject[]> {
    const info = await resolveOrThrow(selector, opts.signal);
    const items: K8sObject[] = [];
    let cont: string | undefined;
    do {
      const query: Record<string, string> = {};
      if (cont) query.continue = cont;
      if (opts.labelSelector) query.labelSelector = opts.labelSelector;
      const page = await sendJson<{ items?: K8sObject[]; metadata?: { continue?: string } }>(
        // Omitting the namespace segment lists across all namespaces, which is
        // what `kubectl get <kind> -A` does and what the import path wants.
        opts.namespace
          ? objectPath(info, undefined, opts.namespace)
          : `${apiVersionPath(info.apiVersion)}/${info.name}`,
        "GET",
        {
          signal: opts.signal,
          query: Object.keys(query).length > 0 ? query : undefined,
          target: `list ${selectorText(selector)}`,
        },
      );
      items.push(...(page.items ?? []));
      cont = page.metadata?.continue || undefined;
    } while (cont);
    return items;
  }

  /**
   * Open the watch stream itself: the same request-building, auth and
   * transport path every other call takes, stopping short of reading the body
   * to completion. `send` cannot be reused because its last act is
   * `body.text()`, which for a watch is a promise that resolves when the
   * cluster hangs up.
   */
  async function openStream(
    path: string,
    query: Record<string, string>,
    signal: AbortSignal,
    target: string,
  ): Promise<{ status: number; stream?: unknown; text?: string }> {
    const ctx = configuration.baseServer.makeRequestContext(path, "GET" as k8s.HttpMethod);
    ctx.setHeaderParam("Accept", "application/json");
    for (const [key, value] of Object.entries(query)) ctx.setQueryParam(key, value);
    ctx.setSignal(signal);
    await kc.applySecurityAuthentication(ctx);

    let response: ResponseContextLike;
    try {
      response = (await configuration.httpApi.send(ctx).toPromise()) as unknown as ResponseContextLike;
    } catch (err) {
      throw noted(
        new K8sTransportError(err instanceof Error ? err.message : String(err), target, { cause: err }),
      );
    }

    if (response.httpStatusCode < 200 || response.httpStatusCode > 299) {
      throw noted(K8sApiError.fromResponse(response.httpStatusCode, await response.body.text(), target));
    }

    // A transport with no streaming seam answered the whole body at once,
    // which a fake NDJSON fixture does, and a live watch never can.
    const raw = response.body.stream?.();
    if (raw === undefined || raw === null) {
      return { status: response.httpStatusCode, text: await response.body.text() };
    }
    return { status: response.httpStatusCode, stream: raw };
  }

  async function watch(selector: ResourceSelector, opts: WatchOptions = {}): Promise<WatchHandle> {
    const info = await resolveOrThrow(selector, opts.signal);
    const target = `watch ${selectorText(selector)}`;
    const reopenDelayMs = opts.reopenDelayMs ?? 1_000;
    // Own controller so `close()` works whether or not the caller passed a
    // signal, and so aborting the watch never touches the caller's.
    const controller = new AbortController();
    const stopOnCallerAbort = () => controller.abort();
    if (opts.signal) {
      if (opts.signal.aborted) controller.abort();
      else opts.signal.addEventListener("abort", stopOnCallerAbort, { once: true });
    }

    const listPath = opts.namespace
      ? objectPath(info, undefined, opts.namespace)
      : `${apiVersionPath(info.apiVersion)}/${info.name}`;
    const listQuery: Record<string, string> = {};
    if (opts.labelSelector) listQuery.labelSelector = opts.labelSelector;

    /** The list's own `resourceVersion`, where a watch with no gap starts. */
    async function listResourceVersion(): Promise<string | undefined> {
      const page = await sendJson<{ metadata?: { resourceVersion?: string } }>(listPath, "GET", {
        signal: controller.signal,
        // `limit=1` because nothing here wants the objects: the list exists
        // for the `resourceVersion` in its metadata, which every page carries.
        query: { ...listQuery, limit: "1" },
        target: `${target} (initial list)`,
      });
      return page.metadata?.resourceVersion;
    }

    let ended = false;
    const end = (message?: string) => {
      if (ended) return;
      ended = true;
      if (message !== undefined) opts.onError?.(message);
    };

    const done = (async () => {
      try {
        let resourceVersion = await listResourceVersion();
        while (!controller.signal.aborted) {
          const query: Record<string, string> = {
            ...listQuery,
            watch: "1",
            // Bookmarks are how a quiet watch keeps its resourceVersion fresh
            // without any object changing, which is what keeps a reconnect
            // from re-listing. A cluster that does not support them ignores it.
            allowWatchBookmarks: "true",
          };
          if (resourceVersion) query.resourceVersion = resourceVersion;

          const { stream, text } = await openStream(listPath, query, controller.signal, target);
          const lines = streamLines(stream ?? (async function* () { yield text ?? ""; })());
          let expired = false;
          // Read the stream one line at a time, racing each read against the
          // abort. `for await` would not do: a watch that is quiet is parked
          // inside `next()` with nothing to wake it, so a `close()` that
          // waited for the loop to notice would wait for the next event on a
          // cluster that may never send one.
          const iterator = lines[Symbol.asyncIterator]();
          const stopped = new Promise<{ done: true; value: undefined }>((resolve) => {
            const finish = () => resolve({ done: true, value: undefined });
            if (controller.signal.aborted) finish();
            else controller.signal.addEventListener("abort", finish, { once: true });
          });
          for (;;) {
            const next = await Promise.race([iterator.next(), stopped]);
            if (next.done || controller.signal.aborted) break;
            // `lines` already yields whole lines, so every call here consumes
            // its input completely and the carry comes back empty.
            const { frames } = parseWatchFrames(`${next.value}\n`);
            for (const frame of frames) {
              if (isExpiredFrame(frame)) {
                // The one failure a watch is expected to hit. Re-list, never
                // retry the stale version. See ./watch.ts.
                expired = true;
                break;
              }
              const rv = resourceVersionOf(frame);
              if (rv) resourceVersion = rv;
              if (frame.type !== "ERROR") opts.onEvent?.(frame);
            }
            if (expired) break;
          }
          // Not awaited: a generator parked on a read that will never complete
          // would make this the very wait the race above exists to avoid. The
          // underlying connection is closed by the abort, not by this.
          void iterator.return?.(undefined)?.catch?.(() => {});
          if (controller.signal.aborted) break;

          if (expired) {
            resourceVersion = await listResourceVersion();
            continue;
          }
          // The server closed the stream cleanly, which it does every few
          // minutes by design. Reopen from where we left off, after a real
          // timer even at zero delay: a server that closes instantly would
          // otherwise spin this loop through microtasks alone and starve
          // every timer in the process, the abort's included.
          await new Promise((resolve) => {
            const timer = setTimeout(resolve, reopenDelayMs);
            controller.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(undefined); }, { once: true });
          });
        }
        end();
      } catch (err) {
        // An aborted watch is a closed watch, never a failure to report.
        if (controller.signal.aborted) return end();
        end(err instanceof Error ? err.message : String(err));
      } finally {
        opts.signal?.removeEventListener("abort", stopOnCallerAbort);
      }
    })();

    return {
      done,
      async close() {
        controller.abort();
        ended = true;
        await done;
      },
    };
  }

  async function apply(object: K8sObject, opts: ApplyOptions = {}): Promise<K8sObject> {
    const apiVersion = object.apiVersion;
    const kind = object.kind;
    if (!apiVersion || !kind) {
      throw new KubeConfigError(
        `cannot apply an object without both apiVersion and kind (got apiVersion=${String(apiVersion)}, kind=${String(kind)})`,
      );
    }
    const name = object.metadata?.name;
    if (!name) {
      throw new KubeConfigError(`cannot apply a ${apiVersion} ${kind} without metadata.name`);
    }
    const fieldManager = opts.fieldManager ?? CHANT_FIELD_MANAGER;
    // Checked before the request so an unusable identity is reported against
    // the config that produced it, not as a 400 from the cluster.
    assertValidFieldManager(fieldManager);
    const info = await resolveOrThrow({ apiVersion, kind }, opts.signal);
    const query: Record<string, string> = {
      fieldManager,
      force: String(opts.force ?? false),
    };
    if (opts.dryRun) query.dryRun = "All";
    try {
      return await sendJson<K8sObject>(objectPath(info, name, object.metadata?.namespace), "PATCH", {
        // Server-side apply. JSON is valid YAML, so the JSON body is accepted
        // under the apply-patch content type without a YAML round trip.
        contentType: "application/apply-patch+yaml",
        body: JSON.stringify(object),
        query,
        signal: opts.signal,
        target: refText({ apiVersion, kind, name, namespace: object.metadata?.namespace }),
      });
    } catch (err) {
      // A 409 here is the one Kubernetes failure that already carries a
      // machine-readable account of itself; chant #1075 presents it rather
      // than letting a one-line 409 stand in for it.
      throw asFieldManagerConflict(err, fieldManager);
    }
  }

  async function readLog(ref: ObjectRef, opts: ReadLogOptions = {}): Promise<string> {
    const info = await resolveOrThrow({ apiVersion: ref.apiVersion, kind: ref.kind }, opts.signal);
    const query = logQuery(opts);
    const target = `${refText(ref)} logs`;
    const { status, body } = await send(`${objectPath(info, ref.name, ref.namespace)}/log`, "GET", {
      query: Object.keys(query).length > 0 ? query : undefined,
      signal: opts.signal,
      target,
    });
    if (status < 200 || status > 299) {
      throw noted(K8sApiError.fromResponse(status, body, target));
    }
    return body;
  }

  async function* followLog(ref: ObjectRef, opts: FollowLogOptions = {}): AsyncGenerator<string> {
    // Own controller, so that a caller that stops iterating closes the connection too.
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (opts.signal?.aborted) return;
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const target = `${refText(ref)} logs`;
    try {
      const info = await resolveOrThrow({ apiVersion: ref.apiVersion, kind: ref.kind }, controller.signal);
      const query = { ...logQuery(opts), follow: "true", ...(opts.sinceTime ? { sinceTime: opts.sinceTime } : {}) };
      const { stream, text } = await openStream(`${objectPath(info, ref.name, ref.namespace)}/log`, query, controller.signal, target);
      if (text !== undefined) {
        if (text) yield text;
        return;
      }
      // Raced against the abort, as in `watch`: a quiet log is parked in `next()`.
      const pieces = streamText(stream);
      const stopped = new Promise<{ done: true; value: undefined }>((resolve) => {
        controller.signal.addEventListener("abort", () => resolve({ done: true, value: undefined }), { once: true });
      });
      for (;;) {
        const reading = pieces.next();
        reading.catch(() => {});
        const next = await Promise.race([reading, stopped]);
        if (next.done || controller.signal.aborted) return;
        if (next.value) yield next.value;
      }
    } catch (err) {
      if (opts.signal?.aborted) return;
      if (err instanceof K8sApiError || err instanceof K8sTransportError || err instanceof UnknownResourceError) throw err;
      throw noted(new K8sTransportError(`the log stream broke: ${err instanceof Error ? err.message : String(err)}`, target, { cause: err }));
    } finally {
      opts.signal?.removeEventListener("abort", onAbort);
      controller.abort();
    }
  }

  async function create(object: K8sObject, opts: CreateOptions = {}): Promise<K8sObject> {
    const { apiVersion, kind } = object;
    if (!apiVersion || !kind) {
      throw new KubeConfigError(
        `cannot create an object without both apiVersion and kind (got apiVersion=${String(apiVersion)}, kind=${String(kind)})`,
      );
    }
    const fieldManager = opts.fieldManager ?? CHANT_FIELD_MANAGER;
    assertValidFieldManager(fieldManager);
    const info = await resolveOrThrow({ apiVersion, kind }, opts.signal);
    return sendJson<K8sObject>(objectPath(info, undefined, object.metadata?.namespace), "POST", {
      body: JSON.stringify(object),
      query: { fieldManager },
      signal: opts.signal,
      target: refText({ apiVersion, kind, name: object.metadata?.name ?? "(generated name)", namespace: object.metadata?.namespace }),
    });
  }

  async function remove(ref: ObjectRef, opts: DeleteOptions = {}): Promise<void> {
    const info = await resolveOrThrow({ apiVersion: ref.apiVersion, kind: ref.kind }, opts.signal);
    const query: Record<string, string> = {};
    if (opts.propagationPolicy) query.propagationPolicy = opts.propagationPolicy;
    if (opts.dryRun) query.dryRun = "All";
    // The server reads the options from the body or from the query, never
    // both, and preconditions exist only in the body. So with a uid all of them go there.
    const body = opts.uid && {
      apiVersion: "v1",
      kind: "DeleteOptions",
      preconditions: { uid: opts.uid },
      ...(opts.propagationPolicy ? { propagationPolicy: opts.propagationPolicy } : {}),
      ...(opts.dryRun ? { dryRun: ["All"] } : {}),
    };
    await sendJson<unknown>(objectPath(info, ref.name, ref.namespace), "DELETE", {
      signal: opts.signal,
      ...(body ? { body: JSON.stringify(body) } : { query: Object.keys(query).length > 0 ? query : undefined }),
      target: refText(ref),
    });
  }

  /**
   * `SelfSubjectReview` — what the API server says this client authenticates
   * as (chant #1982). The `authentication.k8s.io` API is versioned, and the
   * review moved from alpha through beta to `v1` in 1.28; each version is
   * tried in turn and the first the cluster serves answers. A cluster serving
   * none is `undefined` — an answer, not a failure.
   *
   * The endpoint is a POST because that is the shape of a non-persisting
   * review resource: the server evaluates the request's own credentials and
   * returns the result. It creates nothing, stores nothing and admits nothing,
   * which is what makes it safe on a read-only pre-flight path. `kubectl auth
   * whoami` is the same call.
   */
  async function selfSubjectReview(signal?: AbortSignal): Promise<SelfSubjectInfo | undefined> {
    for (const version of SELF_SUBJECT_REVIEW_VERSIONS) {
      const path = `/apis/authentication.k8s.io/${version}/selfsubjectreviews`;
      let response: SelfSubjectReviewResponse;
      try {
        response = await sendJson<SelfSubjectReviewResponse>(path, "POST", {
          body: JSON.stringify({ apiVersion: `authentication.k8s.io/${version}`, kind: "SelfSubjectReview" }),
          signal,
          target: `self subject review (${version})`,
        });
      } catch (err) {
        // 404 is "this cluster does not serve that version" — try the next.
        // Anything else (401, 403, a transport fault) is the caller's answer.
        if (err instanceof K8sApiError && err.notFound) continue;
        throw err;
      }
      const user = response.status?.userInfo;
      if (user?.username) {
        return {
          username: user.username,
          ...(user.uid ? { uid: user.uid } : {}),
          ...(user.groups && user.groups.length > 0 ? { groups: user.groups } : {}),
        };
      }
    }
    return undefined;
  }

  async function resourcesOf(apiVersion: string, signal?: AbortSignal): Promise<ApiResourceInfo[]> {
    const list = await apiResourceList(apiVersion, signal);
    if (!list) return [];
    return (list.resources ?? [])
      .filter((r) => !(r.name ?? "").includes("/"))
      .map((entry) => toInfo(apiVersion, entry));
  }

  return {
    provenance,
    defaultNamespace,
    resolve,
    read,
    pathFor,
    readIfPresent,
    list,
    readLog,
    followLog,
    watch,
    create,
    apply,
    delete: remove,
    concurrently: (items, fn) => mapConcurrent(items, fn, concurrency),
    resources: resourcesOf,
    preferredGroupVersions,
    selfSubjectReview,
    discoveryCacheKeys: () => [...discoveryCache.keys()].sort(),
  };
}

/** The `/log` query parameters {@link K8sClient.readLog} and {@link K8sClient.followLog} share. */
function logQuery(opts: ReadLogOptions): Record<string, string> {
  return {
    ...(opts.container ? { container: opts.container } : {}),
    ...(opts.previous ? { previous: "true" } : {}),
    ...(opts.tailLines !== undefined ? { tailLines: String(opts.tailLines) } : {}),
    ...(opts.sinceSeconds !== undefined ? { sinceSeconds: String(opts.sinceSeconds) } : {}),
    ...(opts.timestamps ? { timestamps: "true" } : {}),
  };
}

/** `v1` → `/api/v1`; `apps/v1` → `/apis/apps/v1`. */
export function apiVersionPath(apiVersion: string): string {
  return apiVersion.includes("/") ? `/apis/${apiVersion}` : `/api/${apiVersion}`;
}

/** `apps/v1` → `["apps", "v1"]`; `v1` → `["", "v1"]`. */
export function splitApiVersion(apiVersion: string): [group: string, version: string] {
  const slash = apiVersion.indexOf("/");
  return slash === -1 ? ["", apiVersion] : [apiVersion.slice(0, slash), apiVersion.slice(slash + 1)];
}

/** Human phrasing of a selector, for error messages. */
export function selectorText(selector: ResourceSelector): string {
  return "apiVersion" in selector
    ? `${selector.apiVersion} ${selector.kind}`
    : selector.group
      ? `${selector.resource}.${selector.group}`
      : selector.resource;
}

/** Human phrasing of an object reference, for error messages. */
export function refText(ref: ObjectRef): string {
  return `${ref.apiVersion} ${ref.kind} ${ref.namespace ? `${ref.namespace}/` : ""}${ref.name}`;
}
