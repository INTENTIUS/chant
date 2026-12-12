/**
 * Which roots are choudoufu live roots, their estates, and the setup
 * choudoufu resolves for each (chant#4910).
 *
 * - {@link liveRoots}: the roots that keep their resources under choudoufu's
 *   live markers, a `live` block in a `terraform` block or an
 *   `estate.chdf.hcl` sidecar.
 * - {@link estateOf}: a root's estate as its files name it, and the estates
 *   whose recorded outputs it reads through `data "terraform_estate_outputs"`.
 * - {@link readLiveSetup}: the record store and estate choudoufu resolves
 *   for a root, from `choudoufu live-check -json` (its `estate`,
 *   `estate_source` and `record_store` fields), remembered for the process,
 *   and {@link resolvedEstate}, which prefers it to the files' own name. A
 *   choudoufu release that prints no `estate_source` gives no setup, and the
 *   readers fall back to the files.
 * - {@link setupLine}, {@link storePhrase}, {@link bucketTarget},
 *   {@link checkStoreBucket} and {@link bucketLines}: the setup as a log line,
 *   and core's bucket check (`@intentius/chant/bucket-check`, chant#4558) on
 *   the resolved store.
 * - {@link liveRecordStore}: where a live root's records are, choudoufu's
 *   resolved store over the one its files write ({@link writtenRecordStore}),
 *   and {@link rootBackendAttrs}, the backend block's strings the bucket
 *   check and an s3 store's region read (chant#4954).
 *
 * Text reads, as `./op/activities/live-detect.ts` does them: no HCL parser
 * is loaded. Lifted from terragucci's `detect.ts` (`liveRoots`, `estateOf`)
 * and `live-setup.ts`, and `cdf-records.ts` (`recordStoreOf`), so
 * terragucci deletes its copies.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { checkBucket, type BucketReport, type BucketTarget } from "@intentius/chant/bucket-check";
import { blankComments, blockBody, hclAttr, rootTexts } from "./compose/hcl";
import { declaresLive, detectLiveEstate, estateOutputReads } from "./op/activities/live-detect";
import { declaredBackend } from "./state/backend";
import { runBinary, type BinaryExec } from "./state/exec";

export { declaresLive, detectLiveEstate, estateOutputReads } from "./op/activities/live-detect";

/** The roots of `roots` (paths under `repo`) that keep their resources under choudoufu's live markers, in the order given. */
export function liveRoots(repo: string, roots: readonly string[], binary = "choudoufu"): string[] {
  return roots.filter((r) => declaresLive(join(repo, r), binary));
}

/** A root's estate, as its sidecar or `live` block names it, and the estates whose recorded outputs it reads. */
export function estateOf(dir: string, binary = "choudoufu"): { estate?: string; reads: string[] } {
  const estate = detectLiveEstate(dir, binary);
  return { ...(estate ? { estate } : {}), reads: estateOutputReads(dir, binary).map((r) => r.estate) };
}

/** Where choudoufu's estate name came from: the live block, `-estate` on the run, the configuration's tags, the backend key, or the root's path. */
export type EstateSource = "explicit" | "flag" | "tags" | "backend_key" | "root_path" | "none";

/** The record store choudoufu resolved, as `live-check -json` prints it. */
export interface LiveStore {
  /** `local`, `s3`, `gcs`, `azurerm` or `kubernetes`. */
  kind: string;
  /** The s3 or gcs bucket, `<account>/<container>` for azurerm, the namespace for kubernetes, the directory for local. */
  bucket: string;
  /** Where this estate's records go, with one trailing slash. */
  prefix: string;
  /** `record_store` (written by the author), `backend` (derived from the backend block) or `implied` (the local store). */
  source: string;
  /** `file:line` of the block that decided it. */
  declaredAt?: string;
  /** Why a backend that was there was not used. */
  note?: string;
}

/** What choudoufu resolves for one root. */
export interface LiveSetup {
  estate?: string;
  estateSource: string;
  store?: LiveStore;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** The setup in a `live-check -json` document, or undefined when the document is not JSON or comes from a choudoufu that does not print `estate_source`. */
export function parseLiveSetup(stdout: string): LiveSetup | undefined {
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!doc || typeof doc !== "object" || typeof doc.estate_source !== "string") return undefined;
  const rs = doc.record_store && typeof doc.record_store === "object" ? (doc.record_store as Record<string, unknown>) : undefined;
  const kind = str(rs?.kind);
  const store: LiveStore | undefined =
    rs && kind
      ? {
          kind,
          bucket: str(rs.bucket) ?? "",
          prefix: str(rs.prefix) ?? "",
          source: str(rs.source) ?? "",
          ...(str(rs.declared_at) ? { declaredAt: str(rs.declared_at) } : {}),
          ...(str(rs.note) ? { note: str(rs.note) } : {}),
        }
      : undefined;
  const estate = str(doc.estate);
  return { ...(estate ? { estate } : {}), estateSource: doc.estate_source, ...(store ? { store } : {}) };
}

const known = new Map<string, LiveSetup>();

/** The cache key of a root's directory, and of one instance of it when `estate` names the run's estate. */
const setupKey = (dir: string, estate?: string): string => (estate ? `${resolve(dir)}\u0000${estate}` : resolve(dir));

/** Keep what choudoufu resolved for a root's directory, or for one instance of it run as `estate`, for the readers below. */
export function rememberLiveSetup(dir: string, setup: LiveSetup, estate?: string): void {
  known.set(setupKey(dir, estate), setup);
}

/** What choudoufu resolved for a root's directory in this process, or for one instance of it run as `estate`, if it was read. */
export function knownLiveSetup(dir: string, estate?: string): LiveSetup | undefined {
  return known.get(setupKey(dir, estate));
}

/**
 * A directory's setup as one instance of it runs (`-estate=<estate>` on
 * plan, apply and live-import): the estate is the run's, and a record store
 * whose prefix is the default namespace of the name live-check resolved
 * (`tofu-records/<estate>/`, or none when it resolved none) moves to the
 * run's namespace, as choudoufu keys the records of a run by its estate. A
 * `key_prefix` the author wrote is kept.
 */
export function instanceSetup(setup: LiveSetup, estate: string): LiveSetup {
  const s = setup.store;
  const defaults = setup.estate ? [namespace(`tofu-records/${setup.estate}`)] : ["", "tofu-records/", "tofu-records//"];
  const store = s && defaults.includes(s.prefix) ? { ...s, prefix: namespace(`tofu-records/${estate}`) } : s;
  return { estate, estateSource: "flag", ...(store ? { store } : {}) };
}

/** For tests: forget every setup read so far. */
export function forgetLiveSetups(): void {
  known.clear();
}

/**
 * `choudoufu live-check -json <dir>` for one root, run in the directory, and
 * the setup it prints, remembered for the process. Undefined when the binary
 * prints none (an older release, a root it cannot read, or no binary at
 * all); the caller then reads the files. A root that live-check blocks still
 * prints its setup, so the exit code is not read.
 *
 * `estate` names the run's estate for one instance of a directory that runs
 * as several, its configuration declaring none. live-check takes no
 * `-estate`, so it runs once per directory as before, and the setup comes
 * back as that instance runs ({@link instanceSetup}), remembered by
 * directory and estate.
 */
export async function readLiveSetup(dir: string, options: { binary?: string; exec?: BinaryExec; env?: NodeJS.ProcessEnv; estate?: string } = {}): Promise<LiveSetup | undefined> {
  const at = resolve(dir);
  if (options.estate) {
    const had = known.get(setupKey(at, options.estate));
    if (had) return had;
  }
  let base = known.get(at);
  if (!base) {
    const exec = options.exec ?? runBinary;
    let stdout: string;
    try {
      stdout = (await exec(options.binary ?? "choudoufu", ["live-check", "-json", at], at, options.env ?? process.env)).stdout;
    } catch {
      return undefined;
    }
    base = parseLiveSetup(stdout);
    if (!base) return undefined;
    known.set(at, base);
  }
  if (!options.estate) return base;
  const inst = instanceSetup(base, options.estate);
  known.set(setupKey(at, options.estate), inst);
  return inst;
}

/** A live root's estate: the run's when `estate` names one, else choudoufu's resolved name when it was read, else the name its files write. */
export function resolvedEstate(dir: string, binary = "choudoufu", estate?: string): string | undefined {
  return estate ?? knownLiveSetup(dir)?.estate ?? estateOf(dir, binary).estate;
}

/**
 * Where a live root's records are, for a product that lists them
 * (chant#4954): an S3 bucket, a directory, or a store it does not read
 * (`name` is its kind). `prefix` has one trailing slash.
 */
export type RecordStore =
  | { kind: "s3"; bucket: string; prefix: string; region?: string }
  | { kind: "local"; dir: string; prefix: string }
  | { kind: "unread"; name: string };

/** A key namespace with exactly one trailing slash, as choudoufu's NamespacePrefix makes it. */
const namespace = (prefix: string): string => `${prefix.replace(/\/+$/, "")}/`;

/**
 * The text of a root's `live` block, comments blanked: its `estate.chdf.hcl`
 * sidecar whole, else the `live` block in a `terraform` block of its HCL
 * files. Undefined when it has neither.
 */
export function liveBlockText(dir: string, binary = "choudoufu"): string | undefined {
  const sidecar = join(dir, "estate.chdf.hcl");
  if (existsSync(sidecar)) return blankComments(readFileSync(sidecar, "utf-8"));
  for (const { text, json } of rootTexts(dir, binary)) {
    if (json) continue;
    for (const t of text.matchAll(/^\s*terraform\s*\{/gm)) {
      const body = blockBody(text, t.index!);
      const live = body.match(/\blive\s*\{/);
      if (live) return blockBody(body, live.index!);
    }
  }
  return undefined;
}

/**
 * The record store a live root's files write for `estate` (chant#4954): the
 * `record_store "<kind>"` block in its `live` block or sidecar, its
 * `key_prefix` (default `tofu-records/<estate>/`), an s3 store's `bucket` and
 * `region`, a local store's `path` (default `.tofu-records`, beside the
 * root). No `record_store` block is the local store. Undefined when the root
 * has no live block. Lifted from terragucci's `recordStoreOf`
 * (cdf-records.ts).
 */
export function writtenRecordStore(dir: string, estate: string, binary = "choudoufu"): RecordStore | undefined {
  const live = liveBlockText(dir, binary);
  if (live === undefined) return undefined;
  const m = /\brecord_store\s+"([^"]+)"\s*\{/.exec(live);
  const attr = m ? hclAttr(blockBody(live, m.index)) : () => undefined;
  const str = (name: string): string | undefined => {
    const v = attr(name);
    return typeof v === "string" ? v : undefined;
  };
  const prefix = namespace(str("key_prefix") ?? `tofu-records/${estate}`);
  const kind = m?.[1] ?? "local";
  if (kind === "s3") {
    const bucket = str("bucket");
    if (!bucket) return { kind: "unread", name: "s3" };
    const region = str("region");
    return { kind: "s3", bucket, prefix, ...(region ? { region } : {}) };
  }
  if (kind === "local") return { kind: "local", dir: join(dir, str("path") ?? ".tofu-records"), prefix };
  return { kind: "unread", name: kind };
}

/**
 * The string attributes of a root's backend block as its code writes them
 * (chant#4954), for the bucket check's s3 region and azurerm subscription
 * and resource group. Empty for a `cloud` block or no backend. Read with
 * {@link declaredBackend}, without the job's `-backend-config` flags.
 */
export function rootBackendAttrs(dir: string, binary = "choudoufu"): Record<string, string> {
  const b = declaredBackend(dir, { binary, env: {} });
  if (!b || b.type === "cloud") return {};
  return Object.fromEntries(Object.entries(b.config).filter((e): e is [string, string] => typeof e[1] === "string"));
}

/**
 * A live root's record store (chant#4954): choudoufu's resolved store when
 * {@link readLiveSetup} read it for the root, else the one its files write
 * ({@link writtenRecordStore}). An s3 store's region, which `live-check
 * -json` does not print, comes from the `record_store` block, else the
 * backend block. Undefined when the root has no live block. Lifted from
 * terragucci's `resolvedRecordStore` (live-setup.ts).
 */
export function liveRecordStore(dir: string, estate: string, binary = "choudoufu"): RecordStore | undefined {
  if (liveBlockText(dir, binary) === undefined) return undefined;
  // An instance read as `estate` first, then the directory as live-check resolved it.
  const s = (knownLiveSetup(dir, estate) ?? knownLiveSetup(dir))?.store;
  if (!s) return writtenRecordStore(dir, estate, binary);
  if (s.kind === "local") return { kind: "local", dir: resolve(dir, s.bucket || ".tofu-records"), prefix: s.prefix };
  if (s.kind === "s3" && s.bucket) {
    const written = writtenRecordStore(dir, estate, binary);
    const region = (written?.kind === "s3" ? written.region : undefined) ?? rootBackendAttrs(dir, binary).region;
    return { kind: "s3", bucket: s.bucket, prefix: s.prefix, ...(region ? { region } : {}) };
  }
  return { kind: "unread", name: s.kind };
}

const STORE_FROM: Record<string, string> = {
  record_store: "from its record_store block",
  backend: "derived from its backend block",
  implied: "the local store, since no backend block gives one",
};

const ESTATE_FROM: Record<EstateSource, string> = {
  explicit: "named by its live block",
  flag: "named for this run with -estate",
  tags: "from its tofu-estate tags",
  backend_key: "from the backend key",
  root_path: "from the root's path",
  none: "none resolves",
};

/** The store as one phrase: `s3 bucket "acme" under tofu-records/prod/`. */
export function storePhrase(s: LiveStore): string {
  if (s.kind === "local") return `the local directory ${s.bucket || ".tofu-records"} under ${s.prefix}`;
  if (s.kind === "azurerm") return `azurerm container ${s.bucket} under ${s.prefix}`;
  if (s.kind === "kubernetes") return `kubernetes namespace ${s.bucket} under ${s.prefix}`;
  return `${s.kind} bucket "${s.bucket}" under ${s.prefix}`;
}

/** A root's setup on one line: where its records go, where that came from, and its estate. */
export function setupLine(root: string, setup: LiveSetup): string {
  const s = setup.store;
  const where = s ? `records in ${storePhrase(s)} (${STORE_FROM[s.source] ?? s.source}${s.declaredAt ? ` at ${s.declaredAt}` : ""})` : "no record store resolved";
  const estate = setup.estate ? `estate "${setup.estate}" (${ESTATE_FROM[setup.estateSource as EstateSource] ?? setup.estateSource})` : "no estate resolves";
  return `${root}: ${where}; ${estate}${s?.note ? `; ${s.note}` : ""}`;
}

/** The setup's store is the local directory, which is empty on every CI run. */
export const onLocalStore = (setup: LiveSetup): boolean => setup.store?.kind === "local";

/**
 * The bucket core's check reads for a resolved store, or why there is none.
 * `backend` is the root's backend block's string attributes, for the s3
 * region and the azurerm subscription and resource group. s3 takes the
 * region from there or the job, and an emulator's endpoint and keys from the
 * job; gcs an emulator from `STORAGE_EMULATOR_HOST`; azurerm needs the
 * subscription and resource group, from the backend block or
 * `ARM_SUBSCRIPTION_ID`.
 */
export function bucketTarget(s: LiveStore, backend: Record<string, string> = {}, env: NodeJS.ProcessEnv = process.env): { target: BucketTarget } | { skip: string } {
  if (s.kind === "s3") {
    const region = backend.region ?? env.AWS_REGION ?? env.AWS_DEFAULT_REGION;
    if (!region) return { skip: "no region: set region in the backend block or AWS_REGION" };
    const endpoint = env.AWS_ENDPOINT_URL_S3 ?? env.AWS_ENDPOINT_URL;
    const keys =
      env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
        ? { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, ...(env.AWS_SESSION_TOKEN ? { sessionToken: env.AWS_SESSION_TOKEN } : {}) }
        : undefined;
    if (endpoint && !keys) return { skip: "AWS_ENDPOINT_URL is set with no AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY" };
    return { target: { store: "s3", bucket: s.bucket, region, ...(endpoint ? { endpoint, credentials: keys } : {}) } as BucketTarget };
  }
  if (s.kind === "gcs") {
    const emulator = env.STORAGE_EMULATOR_HOST;
    return { target: { store: "gcs", bucket: s.bucket, ...(emulator ? { endpoint: /^https?:\/\//.test(emulator) ? emulator : `http://${emulator}`, token: null } : {}) } as BucketTarget };
  }
  if (s.kind === "azurerm") {
    const [account, container] = s.bucket.split("/");
    const subscriptionId = backend.subscription_id ?? env.ARM_SUBSCRIPTION_ID;
    const resourceGroup = backend.resource_group_name;
    if (!account || !container) return { skip: "the store names no storage account and container" };
    if (!subscriptionId || !resourceGroup) return { skip: "the bucket check needs the subscription and resource group: set resource_group_name in the backend block, and subscription_id there or ARM_SUBSCRIPTION_ID" };
    return { target: { store: "azblob", subscriptionId, resourceGroup, account, container } as BucketTarget };
  }
  return { skip: `a ${s.kind} store has no bucket to check` };
}

/** What the bucket check said about one root's store. */
export type BucketOutcome = { checked: BucketReport } | { skipped: string };

/**
 * Core's bucket check on a root's resolved store: the settings choudoufu
 * refuses to open the bucket without. It reads only. A store with no bucket,
 * or a check that cannot run, is skipped with the reason; nothing here throws.
 * `check` is injectable for tests.
 */
export async function checkStoreBucket(
  s: LiveStore,
  backend: Record<string, string> = {},
  env: NodeJS.ProcessEnv = process.env,
  check: (target: BucketTarget, options: { namespaces: string[] }) => Promise<BucketReport> = checkBucket,
): Promise<BucketOutcome> {
  if (s.kind === "local") return { skipped: "the local store has no bucket" };
  const t = bucketTarget(s, backend, env);
  if ("skip" in t) return { skipped: t.skip };
  try {
    return { checked: await check(t.target, { namespaces: s.prefix ? [s.prefix] : [] }) };
  } catch (e) {
    return { skipped: `the bucket could not be checked: ${(e as Error).message}` };
  }
}

/** The bucket check's outcome as lines: one for a correct bucket, else one per setting that did not pass, with its fix. */
export function bucketLines(root: string, outcome: BucketOutcome): string[] {
  if ("skipped" in outcome) return [`${root}: bucket not checked: ${outcome.skipped}`];
  const r = outcome.checked;
  if (r.correct) return [`${root}: bucket ${r.bucket} has every setting choudoufu needs (${r.settings.map((f) => f.setting).join(", ")})`];
  return r.settings
    .filter((f) => f.verdict !== "ok")
    .map((f) => `${root}: bucket ${r.bucket}: ${f.setting} ${f.verdict === "unreadable" ? "could not be read" : "fails"}: ${f.found}${f.unwaivable ? " (no allow_insecure reaches this one)" : ""}${f.fix ? `; fix: ${f.fix}` : ""}`);
}
