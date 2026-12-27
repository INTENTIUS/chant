/**
 * The consumer's side of a signed release: a product's `packages.require` or
 * `modules.require`, checked before anything is planned. Each package a
 * repository pins from a publisher it lists must be at one exact version
 * that the publisher released, did not yank, and signed.
 *
 * Core holds the parts that decide. {@link governingRequire} picks the
 * config the setting is read from, so a pull request cannot turn the check
 * off or trust a key of its own. {@link requireReleases} walks the pins, and
 * every read or signature that fails refuses the pin. {@link
 * catalogPublisher} is a publisher whose release catalog carries the signed
 * statement; a product whose publishers keep a ledger or an OCI signature
 * gives a {@link RequirePublisher} of its own.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { commitFiles } from "../template-request/apps";
import { IN_TOTO_PAYLOAD_TYPE, verifyEnvelope, type TrustedSigner } from "../workspace/trust/dsse";
import type { CatalogComponent, CatalogVersion, ReleaseCatalog } from "./release-catalog";

// ── the setting ──────────────────────────────────────────────────────────────

export interface GoverningRequireOptions<T> {
  /** The repository's root directory. */
  repo: string;
  /** The base commit of the pull request. Without one the checkout governs. */
  base?: string;
  /** Every path the product's config may have, from the repository's root, in the order the product looks. */
  configs: readonly string[];
  /** Reads a config. A config at base that throws here fails the check. */
  parse(text: string, path: string): T;
  /** Whether a config asks for signed releases. */
  requires(config: T): boolean;
}

export interface GoverningRequire<T> {
  from: "base" | "checkout";
  /** Undefined when the checkout has no config. */
  config: T | undefined;
  /** Whether signed releases are required. */
  required: boolean;
  /** A file as the governing config sees it: a publisher's public key is read with this. */
  read(path: string): string | undefined;
}

/** Whether the checkout holds the commit `name` names. */
function hasCommit(repo: string, name: string): boolean {
  try {
    execFileSync("git", ["-C", repo, "cat-file", "-e", `${name}^{commit}`], { stdio: "ignore", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    return true;
  } catch {
    return false;
  }
}

/**
 * The config the setting is read from: the base's when it asks for signed
 * releases, else the checkout's, which may turn the check on. Throws when
 * the checkout has no such base commit.
 */
export function governingRequire<T>(o: GoverningRequireOptions<T>): GoverningRequire<T> {
  const first = (read: (path: string) => string | undefined): T | undefined => {
    for (const path of o.configs) {
      const text = read(path);
      if (text !== undefined) return o.parse(text, path);
    }
    return undefined;
  };
  if (o.base) {
    // A commit whose tree is empty is a base with no config, so the commit is asked for, not its files.
    if (o.base.startsWith("-") || !hasCommit(o.repo, o.base)) throw new Error(`the setting is read at the base commit, and this checkout has no commit ${o.base}`);
    const tree = commitFiles(o.repo, o.base);
    const config = first(tree.read);
    if (config !== undefined && o.requires(config)) return { from: "base", config, required: true, read: tree.read };
  }
  const read = (path: string): string | undefined => {
    const abs = join(o.repo, path);
    return existsSync(abs) ? readFileSync(abs, "utf-8") : undefined;
  };
  const config = first(read);
  return { from: "checkout", config, required: config !== undefined && o.requires(config), read };
}

// ── the pins ─────────────────────────────────────────────────────────────────

/** One package a repository uses, as the engine read it. */
export interface PackageUse {
  /** The file the pin is in. */
  file: string;
  /** The package, as the file names it. */
  package: string;
  /** The exact version, or null when the file names a range or none. */
  version: string | null;
  /** Why `version` is null. */
  unpinned?: string;
}

/** One release a publisher made of a package. */
export interface PublishedRelease {
  version: string;
  yanked?: { reason?: string; replacement?: string };
  /** Why the release does not verify, or undefined when it does. Throwing refuses the pin too. */
  problem(): string | undefined | Promise<string | undefined>;
}

/** A publisher whose packages are checked. */
export interface RequirePublisher<U extends PackageUse = PackageUse> {
  /** The registry or repository, for messages. */
  name: string;
  /** The releases of the package `use` names, or undefined when it is not this publisher's. Throwing refuses the pin. */
  releases(use: U): Promise<readonly PublishedRelease[] | undefined>;
}

export interface ReleaseRefusal<U extends PackageUse = PackageUse> {
  use: U;
  publisher: string;
  reason: string;
}

export interface RequireReleasesResult<U extends PackageUse = PackageUse> {
  /** No pin was refused. */
  ok: boolean;
  refused: ReleaseRefusal<U>[];
  verified: { use: U; publisher: string }[];
  /** The packages none of the publishers release, which nothing here vouches for. */
  unlisted: U[];
}

const bare = (v: string): string => v.replace(/^v(?=\d)/, "");

/** Check every pin against the publishers. Nothing is thrown: a catalog that cannot be read refuses each pin it was asked about. */
export async function requireReleases<U extends PackageUse>(uses: readonly U[], publishers: readonly RequirePublisher<U>[]): Promise<RequireReleasesResult<U>> {
  const out: RequireReleasesResult<U> = { ok: true, refused: [], verified: [], unlisted: [] };
  for (const use of uses) {
    let listed = false;
    for (const publisher of publishers) {
      let reason: string | undefined;
      try {
        const releases = await publisher.releases(use);
        if (!releases) continue;
        reason = await refusal(use, releases);
      } catch (e) {
        reason = `the release could not be checked: ${(e as Error).message}`;
      }
      listed = true;
      if (reason === undefined) out.verified.push({ use, publisher: publisher.name });
      else out.refused.push({ use, publisher: publisher.name, reason });
    }
    if (!listed) out.unlisted.push(use);
  }
  out.ok = out.refused.length === 0;
  return out;
}

async function refusal(use: PackageUse, releases: readonly PublishedRelease[]): Promise<string | undefined> {
  if (use.version === null) return use.unpinned ?? "it names no exact version";
  const named = releases.filter((r) => bare(r.version) === bare(use.version!));
  if (named.length === 0) return "the publisher lists no such version";
  // Two entries for one version: each has to pass, so an extra entry cannot vouch for a bad one.
  for (const r of named) {
    if (r.yanked) return `the version is yanked${r.yanked.reason ? ` (${r.yanked.reason})` : ""}${r.yanked.replacement ? `; move to ${r.yanked.replacement}` : ""}`;
    const problem = await r.problem();
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/** A refusal on one line, ending in the setting that asked for it, such as `packages.require: attested`. */
export function describeRefusal(r: ReleaseRefusal, setting: string): string {
  return `${r.use.file}: ${r.use.package}${r.use.version ? ` ${r.use.version}` : ""}: ${r.reason}; ${setting} takes a signed release at an exact version`;
}

// ── a publisher with a release catalog ───────────────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export interface ReleaseStatementOptions {
  signers: readonly TrustedSigner[];
  /** The build type the product's publish signs its statements with. */
  buildType: string;
  /** Whether the statement's own `names` cover the package as the project uses it. */
  names?(names: readonly string[]): boolean;
}

/**
 * Why a version's signed statement does not hold, or undefined when it does.
 * The statement is SLSA provenance from `buildProvenanceStatement` in a DSSE
 * envelope: `package`, `version` and `names` are its external parameters,
 * and it names the release's digest and commit. A catalog that lists another
 * package, version or release beside the signature is refused.
 */
export function releaseStatementProblem(envelope: unknown, component: Pick<CatalogComponent, "name">, version: Pick<CatalogVersion, "version" | "digest" | "commit">, o: ReleaseStatementOptions): string | undefined {
  if (envelope === undefined || envelope === null) return "it is not signed";
  const verdict = verifyEnvelope(envelope, o.signers);
  if (!verdict.ok) return verdict.reason;
  let doc: unknown;
  try {
    doc = JSON.parse(verdict.payload.toString("utf8"));
  } catch {
    return "its signed statement is not JSON";
  }
  const definition = isRecord(doc) && isRecord(doc.predicate) && isRecord(doc.predicate.buildDefinition) ? doc.predicate.buildDefinition : {};
  const said = isRecord(definition.externalParameters) ? definition.externalParameters : {};
  const built = isRecord(definition.internalParameters) ? definition.internalParameters : {};
  if (verdict.payloadType !== IN_TOTO_PAYLOAD_TYPE || definition.buildType !== o.buildType) return "its signed statement is not a package release's";
  if (said.package !== component.name || said.version !== version.version) return `its signed statement is for ${String(said.package)} ${String(said.version)}`;
  if (built.artifactDigest !== version.digest || said.sourceRef !== version.commit) return "its signed statement names another release";
  if (o.names && !(Array.isArray(said.names) && o.names(said.names.filter((n): n is string => typeof n === "string")))) return "its signed statement does not name the package the project uses";
  return undefined;
}

export interface CatalogPublisherOptions<U extends PackageUse> {
  /** The registry, for messages. */
  name: string;
  /** The engine's key in the catalog. The envelope is the version's `fields.<engine>.attestation`. */
  engine: string;
  /** Reads the catalog, once however many pins there are. Null: the registry has none, which refuses every pin. */
  catalog(): Promise<ReleaseCatalog | null>;
  signers: readonly TrustedSigner[];
  buildType: string;
  /** Whether a package known by `names` is the one `use` pins. The catalog's names and the statement's are both asked. */
  matches(use: U, names: readonly string[]): boolean;
}

/** Every name a catalog's component is used by: `fields.<engine>.address`, then `fields.<engine>.names`. */
export function catalogComponentNames(c: Pick<CatalogComponent, "fields">, engine: string): string[] {
  const f = c.fields[engine] ?? {};
  return [...(typeof f.address === "string" ? [f.address] : []), ...(Array.isArray(f.names) ? f.names.filter((n): n is string => typeof n === "string") : [])];
}

/** A publisher whose release catalog carries each version's signed statement. */
export function catalogPublisher<U extends PackageUse>(o: CatalogPublisherOptions<U>): RequirePublisher<U> {
  let read: Promise<ReleaseCatalog | null> | undefined;
  return {
    name: o.name,
    async releases(use) {
      const catalog = await (read ??= o.catalog());
      if (!catalog) throw new Error(`${o.name} has no release catalog`);
      const components = catalog.components.filter((c) => o.matches(use, catalogComponentNames(c, o.engine)));
      if (components.length === 0) return undefined;
      return components.flatMap((c) =>
        c.versions.flatMap((v): PublishedRelease[] =>
          v.version === null
            ? []
            : [
                {
                  version: v.version,
                  ...(v.status.state === "yanked" ? { yanked: { ...(v.status.reason ? { reason: v.status.reason } : {}), ...(v.status.replacement ? { replacement: v.status.replacement } : {}) } } : {}),
                  problem: () => releaseStatementProblem(v.fields[o.engine]?.attestation, c, v, { signers: o.signers, buildType: o.buildType, names: (names) => o.matches(use, names) }),
                },
              ],
        ),
      );
    },
  };
}
