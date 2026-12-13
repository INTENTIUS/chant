/**
 * behold#1029: secret-bearing values are masked in the lister, before a
 * `ListingResult` exists, so no later stage (chant#4521's typing, the store,
 * LadybugDB) ever holds one (#1025 "Source interface").
 *
 * The key list is chant's `SENSITIVE_KEY_PATTERNS` (../sensitive-key.ts), the
 * one list chant's thin and deep observation paths share. behold carried a
 * copy while the lister lived there; in chant it is the same list.
 *
 * A Kubernetes pod spec's Secret references keep the Secret's name and mask
 * every other field (chant#5252, `podSecretNameView` in ../sensitive-key.ts),
 * so a live read can tell which Secret a workload mounts.
 *
 * Beyond key names, two things are masked whole because their values are
 * secrets whatever their keys are called:
 *  - a Kubernetes Secret's `data` and `stringData`, and its
 *    `kubectl.kubernetes.io/last-applied-configuration` annotation, which
 *    repeats them (on any other object that annotation is masked by the
 *    same rules as the object it repeats);
 *  - any tag or label whose key matches the patterns.
 *
 * A stored listing holds every lister's properties as the provider returned
 * them, so the lister adds the credential names providers use beside the
 * shared list ({@link isListingCredentialKey}), and three structural rules
 * that hold for every substrate (see {@link maskValue}). Each rule reads key
 * names and the shape around them, never a resource type.
 */

import { createHash } from "node:crypto";
import { isReferenceField, isSensitiveKey, podSecretNameView, SENSITIVE_KEY_PATTERNS } from "../sensitive-key";

export { isSensitiveKey, SENSITIVE_KEY_PATTERNS };

/** What a masked value becomes. A fixed string, so a masked value never diffs. */
export const MASKED = "<masked>";

/** A key name as lowercase words: `InstrumentationKey` gives instrumentation, key; `S3Key` gives s3, key. */
function words(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * Words before a final `key` that make it an index, a lookup or a public key
 * rather than a credential: `partitionKey`, `S3Key`, `KmsKey` (a KMS key's id),
 * `publicKey`, `ssh-keys` (public keys).
 */
const NON_CREDENTIAL_KEY_WORDS: ReadonlySet<string> = new Set(["public", "ssh", "partition", "sort", "hash", "range", "row", "routing", "s3", "object", "kms"]);

/** Single-word spellings of a credential key (`apikey`, `accountkey`). */
const CREDENTIAL_KEY_WORD = /^(api|access|account|auth|master|shared|signing|client|instrumentation|storage|primary|secondary|subscription|host|admin|function)keys?$/;

const CERTIFICATE_WORDS: ReadonlySet<string> = new Set(["cert", "certificate", "pfx", "pkcs12", "p12"]);
const CERTIFICATE_PAYLOAD_WORDS: ReadonlySet<string> = new Set(["data", "blob", "body", "pem", "content", "contents", "bytes"]);

/**
 * The credential names a stored listing masks beside {@link isSensitiveKey},
 * matched on the key name, case and separators ignored:
 *  - a name whose last word is `key` or `keys` after another word
 *    (`InstrumentationKey`, `primaryKey`, `storage_account_access_key`,
 *    `apiKey`), unless that word names an index or a public key
 *    ({@link NON_CREDENTIAL_KEY_WORDS}); a bare `key` is a name, as in a tag
 *    pair or an ExternalSecret's `remoteRef.key`, and stays;
 *  - a shared access signature: a word `sas` (`sasUrl`, `containerSasUri`) or
 *    a last word `signature`;
 *  - certificate material: `certificateData`, `pfxBlob`, `client-certificate-data`;
 *  - `passphrase`, `passwd`, `pwd`;
 *  - boot scripts, which commonly carry secrets: `userData`, `customData`.
 *
 * These mask a string value or a list of strings. A boolean or a number is
 * never a credential (`allowSharedKeyAccess` stays), and an object is walked
 * (an `EncryptionKey` of `{ Id, Type }` keeps its id). A value that names a
 * resource (an ARN, an ARM id, a Google resource name, a KMS alias) is a
 * reference and stays.
 */
export function isListingCredentialKey(key: string): boolean {
  const w = words(key);
  if (w.length === 0) return false;
  const last = w[w.length - 1]!;
  if ((last === "key" || last === "keys") && w.length >= 2 && !NON_CREDENTIAL_KEY_WORDS.has(w[w.length - 2]!)) return true;
  if (w.length === 1 && CREDENTIAL_KEY_WORD.test(last)) return true;
  if (w.includes("sas") || last === "signature") return true;
  if (w.some((x) => CERTIFICATE_WORDS.has(x)) && CERTIFICATE_PAYLOAD_WORDS.has(last)) return true;
  if (last === "pfx" || last === "pkcs12" || last === "p12") return true;
  if (w.some((x) => x === "passphrase" || x === "passwd" || x === "pwd")) return true;
  if (w.length >= 2 && last === "data" && (w[w.length - 2] === "user" || w[w.length - 2] === "custom")) return true;
  return false;
}

/** True when a key name is credential-shaped by either list. */
export function isCredentialName(key: string): boolean {
  return isSensitiveKey(key) || isListingCredentialKey(key);
}

/** A value that names a resource rather than holding one's secret. */
const RESOURCE_REFERENCE = /^(arn:|\/subscriptions\/|\/\/[a-z0-9.-]+\.googleapis\.com\/|projects\/|alias\/)/i;

/** A non-empty string or list of strings that is not a resource reference: the values {@link isListingCredentialKey} masks. */
function holdsCredentialText(v: unknown): boolean {
  if (typeof v === "string") return v !== "" && v !== MASKED && !RESOURCE_REFERENCE.test(v);
  return Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string") && v.some((x) => holdsCredentialText(x));
}

const norm = (k: string): string => k.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Names of a set of environment variables or app settings, whatever it holds. */
const ENVIRONMENT_SET_NAMES: ReadonlySet<string> = new Set(["environmentvariables", "runtimeenvironmentvariables", "envvariables", "envvars", "appsettings"]);

/**
 * Whether `key` holds a set of environment variables: a key named for one
 * (`EnvironmentVariables`, `appSettings`), `Variables` directly inside an
 * `Environment`, or an `Environment` that is a list of name/value pairs.
 * A Kubernetes container's `env` is read by the components pass for the
 * Service names its values hold, so it keeps its values and masks those
 * whose variable name is credential-shaped (the pair rule in {@link maskValue}).
 */
function isEnvironmentSet(key: string, value: unknown, parentKey: string | undefined): boolean {
  const n = norm(key);
  if (ENVIRONMENT_SET_NAMES.has(n)) return true;
  if (n === "variables" && parentKey !== undefined && norm(parentKey) === "environment") return true;
  return n === "environment" && Array.isArray(value);
}

const isScalar = (v: unknown): boolean => typeof v === "string" ? v !== "" : typeof v === "number" || typeof v === "boolean";

/** An environment set with every value masked and every name kept. */
function maskEnvironment(value: unknown, pattern: string): unknown {
  if (Array.isArray(value)) {
    return value.map((e) => {
      if (isScalar(e)) return MASKED;
      if (e === null || typeof e !== "object" || Array.isArray(e)) return maskValue(e, `${pattern}[]`);
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(e as Record<string, unknown>)) out[k] = (k === "Value" || k === "value") && isScalar(v) ? MASKED : maskValue(v, `${pattern}[].${k}`, k);
      return out;
    });
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = isScalar(v) ? MASKED : maskValue(v, `${pattern}.${k}`, k);
    return out;
  }
  return isScalar(value) ? MASKED : value;
}

/**
 * A deep copy of `value` with every credential replaced by {@link MASKED}:
 *  - a value under a sensitive key ({@link isSensitiveKey}), any type;
 *  - a string under a credential name ({@link isListingCredentialKey});
 *  - the value of a name/value pair whose name is credential-shaped:
 *    `{Key, Value}` / `{key, value}` (AWS tags, some ARM shapes) and
 *    `{Name, Value}` / `{name, value}` (environment variables, settings);
 *  - every value of an environment set (see {@link isEnvironmentSet}), names kept.
 */
export function maskValue(value: unknown, pattern = "", parentKey?: string): unknown {
  if (Array.isArray(value)) return value.map((v) => maskValue(v, `${pattern}[]`, parentKey));
  if (value === null || typeof value !== "object") return value;
  const obj = value as Record<string, unknown>;
  const pairName = [obj.Key, obj.key, obj.Name, obj.name].find((x): x is string => typeof x === "string");
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const at = pattern ? `${pattern}.${k}` : k;
    const view = isSensitiveKey(k) ? podSecretNameView(at, v, MASKED) : undefined;
    if (view !== undefined) {
      out[k] = view;
    } else if (isSensitiveKey(k) && !isReferenceField(k, v)) {
      out[k] = MASKED;
    } else if (isListingCredentialKey(k) && holdsCredentialText(v)) {
      out[k] = MASKED;
    } else if (pairName !== undefined && isCredentialName(pairName) && (k === "Value" || k === "value") && v !== null && v !== "") {
      out[k] = MASKED;
    } else if (isEnvironmentSet(k, v, parentKey)) {
      out[k] = maskEnvironment(v, at);
    } else {
      out[k] = maskValue(v, at, k);
    }
  }
  return out;
}

export function maskProperties(props: Record<string, unknown>): Record<string, unknown> {
  return maskValue(props) as Record<string, unknown>;
}

export function maskTags(tags: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tags)) out[k] = isCredentialName(k) ? MASKED : v;
  return out;
}

const LAST_APPLIED = "kubectl.kubernetes.io/last-applied-configuration";

/**
 * The maintainer's ruling on chant#5116, as a switch. An Argo CD cluster
 * Secret (label `argocd.argoproj.io/secret-type: cluster`) keeps its `name`
 * and `server` in `data` beside `config`, which holds credentials.
 *
 * - `false` (the default): the whole payload is masked, `name` and `server`
 *   included. A live read cannot join an Application to a cluster by name or
 *   server, and `argoCluster` is never emitted.
 * - `true`: the payload stays masked key by key, and the object gains an
 *   `argoCluster: { name, server }` view with those two values decoded.
 *   `config` and every other `data` key stay masked. A `server` that carries
 *   a user name or password in its URL is left out.
 *
 * Ruled `true` by the maintainer on 2026-11-15 (#5116): a cluster's name and
 * API server address are identifiers, as in any kubeconfig, not credentials,
 * and the live read needs them to join an Application to its cluster as the
 * files read does (#5101). Tests pass the option explicitly, so they hold
 * whichever way it is set.
 */
export const EXPOSE_ARGO_CLUSTER_IDENTITY = true;

const ARGO_CLUSTER_LABEL = "argocd.argoproj.io/secret-type";

export interface MaskKubernetesOptions {
  /** Overrides {@link EXPOSE_ARGO_CLUSTER_IDENTITY}. */
  exposeArgoClusterIdentity?: boolean;
}

function isArgoClusterSecret(obj: Record<string, unknown>): boolean {
  if (obj.kind !== "Secret") return false;
  const labels = (obj.metadata as { labels?: Record<string, unknown> } | undefined)?.labels;
  return labels?.[ARGO_CLUSTER_LABEL] === "cluster";
}

/** One field of a Secret's `stringData` (plain) or `data` (base64), as text. */
function secretText(obj: Record<string, unknown>, key: string): string | undefined {
  const plain = (obj.stringData as Record<string, unknown> | undefined)?.[key];
  if (typeof plain === "string") return plain;
  const encoded = (obj.data as Record<string, unknown> | undefined)?.[key];
  if (typeof encoded !== "string") return undefined;
  return Buffer.from(encoded, "base64").toString("utf8");
}

/** The `argoCluster` view of a cluster Secret: its name and server, never `config`. */
export function argoClusterView(obj: Record<string, unknown>): { name?: string; server?: string } | undefined {
  if (!isArgoClusterSecret(obj)) return undefined;
  const view: { name?: string; server?: string } = {};
  const name = secretText(obj, "name");
  if (name && !/[\u0000-\u001f]/.test(name)) view.name = name;
  const server = secretText(obj, "server");
  if (server) {
    try {
      const url = new URL(server);
      if (!url.username && !url.password) view.server = server;
    } catch {
      // not a URL: left out
    }
  }
  return view;
}

/**
 * The last-applied annotation repeats the object as JSON text, so it is
 * masked by the same rules as the object and written back as JSON. Text that
 * is not a JSON object is masked whole.
 */
function maskLastApplied(text: unknown): unknown {
  if (typeof text !== "string" || text === MASKED) return text;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return MASKED;
    return JSON.stringify(maskKubernetesObject(parsed as Record<string, unknown>, { exposeArgoClusterIdentity: false }));
  } catch {
    return MASKED;
  }
}

/** A Kubernetes object, masked: key names everywhere, and a Secret's payload whole. */
export function maskKubernetesObject(obj: Record<string, unknown>, options: MaskKubernetesOptions = {}): Record<string, unknown> {
  const masked = maskProperties(obj);
  if (obj.kind === "Secret") {
    for (const field of ["data", "stringData"]) {
      const payload = masked[field];
      if (payload && typeof payload === "object") {
        masked[field] = Object.fromEntries(Object.keys(payload as object).map((k) => [k, MASKED]));
      }
    }
  }
  const metadata = masked.metadata as Record<string, unknown> | undefined;
  const annotations = metadata?.annotations as Record<string, unknown> | undefined;
  if (annotations && LAST_APPLIED in annotations) {
    annotations[LAST_APPLIED] = obj.kind === "Secret" ? MASKED : maskLastApplied(annotations[LAST_APPLIED]);
  }
  if (options.exposeArgoClusterIdentity ?? EXPOSE_ARGO_CLUSTER_IDENTITY) {
    const view = argoClusterView(obj);
    if (view) masked.argoCluster = view;
  }
  return masked;
}

/**
 * People are personal data, so a listing never stores who they are. A policy
 * member of a person or a person's group (`user:`, `group:`, `domain:`, and
 * their `deleted:` forms) keeps its member type and becomes
 * `<type>:redacted-<12 hex>`, the first 12 hex of sha256 over the lowercased
 * identity, so two grants to one person still compare equal and no address
 * survives. A string that is a whole email address is redacted the same way
 * (`redacted-<12 hex>`), unless it is a service account's: service account
 * emails are resource names, needed to pair IAM members, and stay whole, as
 * `serviceAccount:` members do.
 */
const PERSON_MEMBER = /^((?:deleted:)?(?:user|group|domain)):(.+)$/i;
const EMAIL = /^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/;
const SERVICE_ACCOUNT_EMAIL = /@[^@]*\.gserviceaccount\.com$/i;

const shortHash = (s: string): string => createHash("sha256").update(s.trim().toLowerCase(), "utf8").digest("hex").slice(0, 12);

/** One string with a person's identity redacted, or the string as it was. */
export function redactPrincipal(value: string): string {
  const m = PERSON_MEMBER.exec(value);
  if (m) {
    const who = m[2]!.split("?uid=")[0]!;
    return `${m[1]}:redacted-${shortHash(who)}`;
  }
  if (EMAIL.test(value) && !SERVICE_ACCOUNT_EMAIL.test(value)) return `redacted-${shortHash(value)}`;
  return value;
}

/** A deep copy with every string passed through {@link redactPrincipal}. */
export function redactPrincipals<T>(value: T): T {
  if (typeof value === "string") return redactPrincipal(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactPrincipals(v)) as T;
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = redactPrincipals(v);
  return out as T;
}
