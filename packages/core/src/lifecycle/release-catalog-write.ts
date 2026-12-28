/**
 * Writing the release catalog of the components a repository publishes: the
 * Terraform modules, the Pulumi packages or anything else a product cuts one
 * release per directory of. terragucci's `publish` and `modules deprecate`
 * are where this came from.
 *
 * Three calls share one ledger directory (`env`, such as `modules`):
 *
 * - {@link readComponentLedger} fetches `chant/lifecycle` and reads the
 *   release and status records of that directory.
 * - {@link writeReleaseCatalog} builds the catalog from them and writes the
 *   files that changed to a store. The engine describes a version through
 *   `describe`, which is given the component's files at the release's commit.
 * - {@link setComponentStatus} marks one version deprecated, yanked or active
 *   again, and pushes the record.
 *
 * The versions come from the ledger only, never from a registry. A version
 * already in the catalog with this engine's fields keeps the fields and the
 * changelog it was written with, and a file whose bytes the store already
 * holds is not written, so a second run with nothing new writes nothing.
 *
 * `chant release deprecate` (./release-status-change.ts) is for a release
 * `chant release cut` made; the records here name a component and a version.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { compareVersions, parseVersion } from "../workspace/lineage-version";
import { fetchLifecycleStatus, ledgerDir, pushLifecycleRebasing } from "./git";
import {
  buildReleaseCatalog,
  catalogVersionKey,
  parseReleaseCatalog,
  type CatalogAttestationInput,
  type CatalogChangelogInput,
  type CatalogConsumersInput,
  type CatalogFieldsInput,
  type CatalogVersion,
  type ReleaseStatusValue,
} from "./release-catalog";
import { renderCatalogSite, type CatalogSiteSections } from "./release-catalog-site";
import { releaseChangelog } from "./release-changelog";
import { readReleaseLedger, type ReleaseRecord } from "./release-ledger";
import { appendReleaseStatus, catalogStatusInputs, readReleaseStatus, type ReleaseStatusRecord } from "./release-status";

/** Why a catalog was not written, or a status not set. */
export type ReleaseCatalogWriteErrorCode = "ledger-unreadable" | "unknown-release" | "unknown-replacement" | "reason-required";

export class ReleaseCatalogWriteError extends Error {
  constructor(
    public readonly code: ReleaseCatalogWriteErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ReleaseCatalogWriteError";
  }
}

/** The files the catalog is written to: a bucket client (`@intentius/chant/object-store`), a directory, or a test's map. */
export interface CatalogStore {
  put(key: string, body: string, contentType: string): Promise<unknown>;
  /** One object's text, or `{}` when there is none. */
  read(key: string): Promise<{ body?: string }>;
}

/** One component a repository publishes. */
export interface CatalogSource {
  /** Its name on the ledger and in the catalog. */
  name: string;
  /** Its directory from `repo`. Default: its name. */
  path?: string;
}

/** One engine's account of a version, from its files. */
export interface CatalogDescription {
  /** Written under the engine's key. */
  fields: Record<string, unknown>;
  /** Anything to say about it, such as a file left out; joined into the result's detail. */
  notes?: string[];
}

/** One more file of the catalog, its path from the catalog's root. */
export interface CatalogExtraFile {
  path: string;
  contentType: string;
  text: string;
}

/** The first record of each version on the ledger, as the catalog lists it. */
export interface ReleasedVersion {
  component: string;
  /** Null for a release that names no version. */
  version: string | null;
  digest: string;
  commit: string;
}

export interface WriteReleaseCatalogOptions {
  /** The publishing repository. */
  repo: string;
  /** The ledger directory the releases are recorded in, such as `modules`. */
  env: string;
  store: CatalogStore;
  /** The key the catalog sits under. Default `catalog`. */
  prefix?: string;
  /** The components to list; a record of any other is left out. */
  components: readonly CatalogSource[];
  /** The key this engine's fields sit under, such as `terraform`. */
  engine: string;
  /**
   * Describe one version. `dir` is a scratch directory holding the
   * component's regular files at the release's commit; it goes away after
   * the call. Called once per version, for one the catalog has no fields of.
   */
  describe(dir: string, component: CatalogSource, version: ReleasedVersion): CatalogDescription | Promise<CatalogDescription>;
  /** Fields of the component itself, such as the address its consumers name. */
  componentFields?(component: CatalogSource): Record<string, unknown>;
  /** The attestation of a version, or undefined when it has none. `ledger` is the directory prefix `env` sits under. */
  attestation?(version: ReleasedVersion, ledger: string): Omit<CatalogAttestationInput, "component" | "digest"> | undefined | Promise<Omit<CatalogAttestationInput, "component" | "digest"> | undefined>;
  /** Who uses each version, and any file that lists them. */
  consumers?(versions: readonly ReleasedVersion[]): Promise<{ consumers: CatalogConsumersInput[]; files?: CatalogExtraFile[]; notes?: string[] }>;
  sections?: CatalogSiteSections;
  /** The site's title. */
  title?: string;
  /** Read nothing and write nothing. */
  dryRun?: boolean;
}

export interface WriteReleaseCatalogResult {
  status: "published" | "unchanged";
  detail: string;
  /** The keys written. */
  written: string[];
}

/** The release and status records of one ledger directory, and the prefix the directory sits under (a workspace member's). */
export interface ComponentLedger {
  records: ReleaseRecord[];
  statuses: ReleaseStatusRecord[];
  prefix: string;
}

/**
 * Fetch `chant/lifecycle` and read `env`'s release and status records. With
 * no remote, or none on it, the local branch is the ledger. A remote that
 * cannot be read, or a branch that has diverged from it, throws, since a
 * catalog written from part of the ledger would drop published versions.
 */
export async function readComponentLedger(repo: string, env: string): Promise<ComponentLedger> {
  const fetched = await fetchLifecycleStatus({ cwd: repo });
  if (fetched.status === "diverged" || fetched.status === "unreachable") {
    const why = fetched.status === "diverged" ? `has diverged from "${fetched.remote}"` : `cannot be read from "${fetched.remote}"`;
    throw new ReleaseCatalogWriteError("ledger-unreadable", `chant/lifecycle ${why}: ${fetched.stderr.split("\n")[0]}`);
  }
  const { records } = await readReleaseLedger(env, { cwd: repo });
  const { records: statuses } = await readReleaseStatus(env, { cwd: repo });
  return { records, statuses, prefix: await ledgerDir("", { cwd: repo }) };
}

function git(repo: string, args: string[]): Buffer | undefined {
  try {
    return execFileSync("git", args, { cwd: repo, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined;
  }
}

const hasCommit = (repo: string, commit: string): boolean => git(repo, ["cat-file", "-e", `${commit}^{commit}`]) !== undefined;

const pathOf = (c: CatalogSource): string => posix.normalize(c.path ?? c.name).replace(/\/+$/, "");

/** The regular files of `path` at `commit`, written to a scratch directory. A symlink is left out, so none points out of it. */
function filesAt(repo: string, commit: string, path: string): string | undefined {
  const listing = git(repo, ["ls-tree", "-r", "-z", commit, "--", path === "." ? "." : `${path}/`]);
  if (!listing || listing.length === 0) return undefined;
  const dir = mkdtempSync(join(tmpdir(), "chant-catalog-"));
  for (const line of listing.toString("utf-8").split("\0").filter(Boolean)) {
    const [meta, name] = line.split("\t") as [string, string];
    const [mode, , sha] = meta.split(" ") as [string, string, string];
    if (mode !== "100644" && mode !== "100755") continue;
    const data = git(repo, ["cat-file", "blob", sha]);
    if (!data) continue;
    const file = join(dir, path === "." ? name : name.slice(path.length + 1));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  }
  return dir;
}

/** The commits after `from` up to `to` that touched `path`, oldest first; undefined when the checkout lacks one of the two. */
function commitsBetween(repo: string, from: string | undefined, to: string, path: string): { sha: string; message: string }[] | undefined {
  if (!hasCommit(repo, to) || (from !== undefined && !hasCommit(repo, from))) return undefined;
  const out = git(repo, ["log", "--reverse", "--format=%H%x1f%B%x1e", from ? `${from}..${to}` : to, "--", path]);
  if (!out) return undefined;
  return out
    .toString("utf-8")
    .split("\x1e")
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      const at = c.indexOf("\x1f");
      return { sha: c.slice(0, at).trim(), message: c.slice(at + 1).trim() };
    });
}

const byTime = (a: ReleaseRecord, b: ReleaseRecord): number => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0);

/** Oldest first: a release that names no version by its time, then the versions in version order. */
function byVersion(a: ReleaseRecord, b: ReleaseRecord): number {
  const va = parseVersion(a.releaseVersion);
  const vb = parseVersion(b.releaseVersion);
  if (va && vb) return compareVersions(va, vb) || byTime(a, b);
  if (va || vb) return va ? 1 : -1;
  return byTime(a, b);
}

const at = (r: ReleaseRecord): { version: string } | { digest: string } => (r.releaseVersion ? { version: r.releaseVersion } : { digest: r.digest });
const keyOf = (r: ReleaseRecord): string => r.releaseVersion ?? r.digest;
const released = (r: ReleaseRecord): ReleasedVersion => ({ component: r.component, version: r.releaseVersion ?? null, digest: r.digest, commit: r.gitSha });

/** Build the catalog from the ledger and write the files that changed, the index last. */
export async function writeReleaseCatalog(o: WriteReleaseCatalogOptions): Promise<WriteReleaseCatalogResult> {
  const prefix = (o.prefix ?? "catalog").replace(/^\/+|\/+$/g, "");
  const key = (path: string): string => (prefix ? `${prefix}/${path}` : path);
  if (o.dryRun) return { status: "published", detail: `dry run: would write the release catalog under ${prefix}/ from the ledger`, written: [] };

  const ledger = await readComponentLedger(o.repo, o.env);
  const listed = new Set(o.components.map((c) => c.name));
  const releases = ledger.records.filter((r) => listed.has(r.component));
  if (releases.length === 0) return { status: "unchanged", detail: "the ledger holds no release of these components yet", written: [] };
  const statuses = ledger.statuses.filter((s) => listed.has(s.component));

  // What an earlier run wrote. A catalog this chant cannot read is written again from the ledger.
  const before = new Map<string, CatalogVersion>();
  const held = (await o.store.read(key("index.json"))).body;
  if (held) {
    try {
      for (const c of parseReleaseCatalog(held).components) for (const v of c.versions) before.set(`${c.name}\0${catalogVersionKey(v)}`, v);
    } catch {
      before.clear();
    }
  }

  const versions = new Map<string, ReleaseRecord>();
  for (const r of [...releases].sort(byTime)) {
    const k = `${r.component}\0${keyOf(r)}`;
    if (!versions.has(k)) versions.set(k, r);
  }

  const notes: string[] = [];
  const fields: CatalogFieldsInput[] = [];
  const changelogs: CatalogChangelogInput[] = [];
  const attestations: CatalogAttestationInput[] = [];
  for (const c of o.components) {
    const component = c.name;
    const own = [...versions.values()].filter((r) => r.component === component).sort(byVersion);
    if (own.length > 0 && o.componentFields) fields.push({ component, engine: o.engine, fields: o.componentFields(c) });
    for (const [i, r] of own.entries()) {
      const kept = before.get(`${component}\0${keyOf(r)}`);
      const keptFields = kept?.fields[o.engine];
      if (kept && keptFields) {
        fields.push({ component, ...at(r), engine: o.engine, fields: keptFields });
        changelogs.push({ component, ...at(r), entries: kept.changelog.entries, ...(kept.changelog.bump ? { bump: kept.changelog.bump } : {}) });
        continue;
      }
      const commits = commitsBetween(o.repo, own[i - 1]?.gitSha, r.gitSha, pathOf(c));
      if (commits) {
        const log = releaseChangelog(commits);
        changelogs.push({ component, ...at(r), entries: log.entries, bump: log.bump });
      }
      const dir = filesAt(o.repo, r.gitSha, pathOf(c));
      if (!dir) {
        notes.push(`${component} ${keyOf(r)}: this checkout lacks its files at ${r.gitSha.slice(0, 8)}, so its page has no details`);
        continue;
      }
      try {
        const said = await o.describe(dir, c, released(r));
        fields.push({ component, ...at(r), engine: o.engine, fields: said.fields });
        for (const n of said.notes ?? []) notes.push(`${component} ${keyOf(r)}: ${n}`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  if (o.attestation) {
    for (const r of versions.values()) {
      const a = await o.attestation(released(r), ledger.prefix);
      if (a) attestations.push({ component: r.component, digest: r.digest, ...a });
    }
  }
  const used = o.consumers ? await o.consumers([...versions.values()].map(released)) : { consumers: [] };
  notes.push(...(used.notes ?? []));

  // The newest time on the ledger, so the same ledger gives the same bytes.
  const generatedAt = [...releases, ...statuses].map((r) => r.timestamp).sort().at(-1)!;
  const catalog = buildReleaseCatalog({ releases, statuses: catalogStatusInputs(statuses), changelogs, consumers: used.consumers, attestations, fields }, { generatedAt });
  const files: CatalogExtraFile[] = [
    ...renderCatalogSite(catalog, o.sections ?? {}, o.title ? { title: o.title } : {}).map((f) => ({ path: f.path, contentType: f.contentType, text: new TextDecoder().decode(f.bytes) })),
    ...(used.files ?? []),
  ];

  const written: string[] = [];
  // The index last, so a reader never finds it naming a page that is not there yet.
  for (const f of [...files.filter((x) => x.path !== "index.json"), ...files.filter((x) => x.path === "index.json")]) {
    const k = key(f.path);
    if ((await o.store.read(k)).body === f.text) continue;
    await o.store.put(k, f.text, f.contentType);
    written.push(k);
  }
  const said = notes.length > 0 ? `; ${notes.join("; ")}` : "";
  return written.length === 0
    ? { status: "unchanged", detail: `the release catalog under ${prefix}/ matches the ledger${said}`, written }
    : { status: "published", detail: `wrote ${written.length} of ${files.length} files of the release catalog under ${prefix}/${said}`, written };
}

export interface ComponentStatusChange {
  repo: string;
  /** The ledger directory the releases are recorded in. */
  env: string;
  component: string;
  /** The version as its release record names it. */
  version: string;
  status: ReleaseStatusValue;
  /** Why; required to deprecate or yank. */
  reason?: string;
  /** The recorded version to move to instead. */
  replacement?: string;
  /** Who set it. */
  actor: string;
  now?: () => Date;
}

/**
 * Set one version's status and push the record. A push another writer beat is
 * replayed on the new tip; one that does not land throws
 * `LifecyclePushLostError`. Without a remote the record stays on the local
 * branch and `pushed` is false. Write the catalog again after it, so readers
 * of the catalog see the mark.
 */
export async function setComponentStatus(c: ComponentStatusChange): Promise<{ record: ReleaseStatusRecord; pushed: boolean }> {
  const reason = c.reason?.trim();
  if (c.status !== "active" && !reason) throw new ReleaseCatalogWriteError("reason-required", `${c.component} ${c.version} needs a reason to be ${c.status}: the record says why, for everyone who pins the version`);
  const ledger = await readComponentLedger(c.repo, c.env);
  const releases = ledger.records.filter((r) => r.component === c.component && r.releaseVersion);
  const known = [...new Set(releases.map((r) => r.releaseVersion!))];
  const release = releases.find((r) => r.releaseVersion === c.version);
  if (!release) {
    throw new ReleaseCatalogWriteError("unknown-release", `${c.component} ${c.version} has no release record on chant/lifecycle${known.length > 0 ? `; its recorded versions are ${known.join(", ")}` : ", and no version of it is recorded yet"}`);
  }
  if (c.replacement !== undefined && (c.replacement === c.version || !known.includes(c.replacement))) {
    throw new ReleaseCatalogWriteError("unknown-replacement", c.replacement === c.version ? `the replacement names ${c.version} itself; name the version to move to` : `${c.replacement} is not a recorded version of ${c.component}`);
  }
  const { record } = await appendReleaseStatus(
    {
      component: c.component,
      env: c.env,
      digest: release.digest,
      releaseVersion: c.version,
      status: c.status,
      ...(reason ? { reason } : {}),
      ...(c.replacement ? { replacement: c.replacement } : {}),
      actor: c.actor,
      timestamp: (c.now?.() ?? new Date()).toISOString(),
    },
    { cwd: c.repo },
  );
  const { pushed } = await pushLifecycleRebasing({ cwd: c.repo, requireLanded: true });
  return { record, pushed };
}
