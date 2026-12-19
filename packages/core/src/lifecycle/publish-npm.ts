/**
 * The npm publish target (#4047): `npm publish` for each package the
 * declaration lists, in the order it lists them, so a set of packages that
 * depend on each other goes out dependencies first.
 *
 * Each package is a directory with a `package.json` or a `.tgz` that
 * `npm pack` wrote, relative to the member.
 *
 * A publish is two steps (#4048), as chant's own releases are (#3903):
 *
 * - stage: for each package, `npm view <name>@<version> version` asks the
 *   registry whether it already holds the version, and when it does not,
 *
 *       npm publish <package> --tag next [--registry <url>] [--access <access>] [--provenance]
 *
 *   puts it out under the `next` dist-tag, where nothing that resolves
 *   `latest` or a range finds it. A version already there is not published
 *   again, so a stage run after a failure publishes only the rest.
 * - reveal: `npm dist-tag add <name>@<version> latest` for each package in
 *   the declared order. The first package is the set's core: it moves first,
 *   so a consumer never resolves a new package whose new core is not `latest`
 *   yet. Order the list core first, then the packages that depend on it.
 *   `ctx.tag` names another tag to move in place of `latest`.
 *
 * `--provenance` is passed when the run has an OIDC token (`detectProvenance`
 * in ./release-publish.ts), so a CI publish gets npm provenance, and npm's
 * trusted publishing exchanges that token for its own. With that token, the
 * reveal then checks what it published (#4049): in an empty directory it
 * installs every package at its version with `npm install --ignore-scripts`
 * and runs `npm audit signatures`, which fails on a package whose registry
 * signature or provenance attestation does not verify. Each package's line
 * in the publish record then names the identity the provenance certificate
 * was issued to (#5572), and `chant release verify --sigstore` reads the
 * provenance from the registry and checks it against that identity. From a
 * workstation there is no npm provenance, and the release's signature, which
 * `chant release verify` checks, is the only provenance.
 *
 * Each package carries its SBOM (#4049): npm keeps no file beside a package,
 * so the SBOM is a file at the package's root, the one `sbom` names or the
 * first of `sbom.spdx.json`, `sbom.cdx.json`, `sbom.cyclonedx.json` it holds,
 * such as `npm sbom` writes. A package with none publishes without one,
 * except under the `supply-chain` group (#4168) or when `sbom` names a file,
 * where it is refused (`publish-sbom-missing`); the cut runs the same check
 * ({@link checkDeclaredPackageSboms}), so the label is not spent on such a
 * release. A lockfile is no SBOM source for a package: the scan reads one
 * written from it, but nothing writes it into the package. Moving a dist-tag over
 * OIDC needs "Allow npm dist-tag" on the package's trusted-publisher record.
 * npm makes the first version of a new package `latest` whatever tag it is
 * published under, so a package's first release is visible when it stages.
 *
 * Credentials are npm's own: npm authenticates with the registry's
 * `_authToken` in the user's or the CI's npm config (`actions/setup-node`
 * writes one that reads `NODE_AUTH_TOKEN`), or by trusted publishing. The one
 * exception is `tokenEnv` (#4040): when a publish fails to authenticate, the
 * package is published again with that variable's token in a throwaway npm
 * user config, never on the command line, and without `--provenance` if the
 * registry refuses the attestation on the token path. npm runs with the run's
 * environment, and everything it prints is redacted before chant prints it.
 */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { npmCause } from "./npm-cause";
import { memberSbom, packageSbom } from "./publish-attachments";
import type { NpmPackageRoot } from "../components/verbs/lockfile-sbom-generator";
import { sbomDocumentOf } from "./publish-scan";
import type { NpmPublishDeclaration } from "./publish-declaration";
import { checkReleaseDigest, fileDigest, isDir, memberFile, publishTargetKey } from "./publish-targets";
import { trainName } from "./publish-train-names";
import { readPins, unknownPins } from "./release-images";
import { NPM_STAGE_TAG, PublishTargetError, statusMessage, type PublishContext, type PublishContextBase, type PublishDeps, type PublishItem, type PublishTarget, type StatusAction, type StatusContext } from "./release-publish";
import { prereleaseOf } from "./release-prerelease";
import { signingIdentity } from "./publish-signing";
import { isTransientNetworkError } from "../network-retry";

/** npm's output when a publish could not authenticate. */
const NPM_AUTH_FAILED = /ENEEDAUTH|E401|need auth/;

export interface NpmPackage {
  path: string;
  abs: string;
  name: string;
  version: string;
  digest?: string;
  /** The SBOM file at its root, or undefined under `sbom: false`. */
  sbom?: string;
}

/** Read a package's name and version, from its directory or its packed `.tgz`, and find the SBOM it carries. */
function readPackage(ctx: PublishContext, path: string, sbom: NpmPublishDeclaration["sbom"]): NpmPackage {
  const abs = memberFile(ctx.cwd, path);
  let text: string;
  let digest: string | undefined;
  const directory = isDir(abs);
  if (directory) {
    try {
      text = readFileSync(join(abs, "package.json"), "utf-8");
    } catch {
      throw new PublishTargetError("publish-npm-not-a-package", `${path} has no package.json`);
    }
  } else {
    digest = fileDigest(abs);
    checkReleaseDigest(ctx.release, "asset", ctx.cwd, path, [digest]);
    try {
      text = execFileSync("tar", ["-xzOf", abs, "package/package.json"], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      throw new PublishTargetError("publish-npm-not-a-package", `${path} is not a package tarball with package/package.json`);
    }
  }
  let pkg: { name?: unknown; version?: unknown; private?: unknown };
  try {
    pkg = JSON.parse(text);
  } catch {
    throw new PublishTargetError("publish-npm-not-a-package", `${path}'s package.json is not JSON`);
  }
  if (typeof pkg.name !== "string" || typeof pkg.version !== "string") {
    throw new PublishTargetError("publish-npm-not-a-package", `${path}'s package.json has no name and version`);
  }
  if (pkg.private === true) {
    throw new PublishTargetError("publish-npm-private", `${pkg.name} (${path}) is private, and npm refuses to publish it`, "Remove it from release.publish, or remove private: true.");
  }
  const carried = packageSbom(abs, directory, path, pkg.name, sbom, ctx.requireSbom === true);
  return { path, abs, name: pkg.name, version: pkg.version, ...(digest ? { digest } : {}), ...(carried ? { sbom: carried.file } : {}) };
}

/** A package's package.json, from its directory or its packed `.tgz`, or null when it can't be read. Checks no digest (#5136). */
function packageManifest(abs: string): Record<string, unknown> | null {
  try {
    const text = isDir(abs)
      ? readFileSync(join(abs, "package.json"), "utf-8")
      : execFileSync("tar", ["-xzOf", abs, "package/package.json"], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
    const pkg = JSON.parse(text) as unknown;
    return pkg !== null && typeof pkg === "object" ? (pkg as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** `<name>@<version>` split at its last `@`, so a scoped name keeps its own. */
function splitSpec(spec: string): [string, string] {
  const at = spec.lastIndexOf("@");
  return at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, ""];
}

/** The arguments of one `npm publish`, which stages under `tag`. */
export function npmPublishArgs(decl: Pick<NpmPublishDeclaration, "registry" | "access">, abs: string, ctx: Pick<PublishContext, "provenance">, tag: string = NPM_STAGE_TAG): string[] {
  return [
    "publish",
    abs,
    "--tag",
    tag,
    ...(decl.registry ? ["--registry", decl.registry] : []),
    ...(decl.access ? ["--access", decl.access] : []),
    ...(ctx.provenance.oidc ? ["--provenance"] : []),
  ];
}

/** The arguments of the `npm dist-tag add` that reveals a staged version under `tag`. */
export function npmDistTagArgs(decl: Pick<NpmPublishDeclaration, "registry">, name: string, version: string, tag: string): string[] {
  return ["dist-tag", "add", `${name}@${version}`, tag, ...(decl.registry ? ["--registry", decl.registry] : [])];
}

/** The arguments of the `npm install` that fetches the published packages into an empty directory for `npm audit signatures`. */
export function npmAuditInstallArgs(decl: Pick<NpmPublishDeclaration, "registry">): string[] {
  return ["install", "--ignore-scripts", "--no-audit", "--no-fund", ...(decl.registry ? ["--registry", decl.registry] : [])];
}

/** The arguments of `npm audit signatures`. */
export function npmAuditSignaturesArgs(decl: Pick<NpmPublishDeclaration, "registry">): string[] {
  return ["audit", "signatures", ...(decl.registry ? ["--registry", decl.registry] : [])];
}

function run(bin: string, args: string[], ctx: PublishContextBase, cwd: string = ctx.cwd, env: NodeJS.ProcessEnv = ctx.env): Promise<{ code: number; output: string[] }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    const output: string[] = [];
    let partial = { out: "", err: "" };
    const take = (key: "out" | "err") => (chunk: Buffer) => {
      const text = partial[key] + chunk.toString("utf-8");
      const lines = text.split("\n");
      partial = { ...partial, [key]: lines.pop() ?? "" };
      for (const l of lines) if (l.trim() !== "") output.push(ctx.redactor.redact(l));
    };
    child.stdout.on("data", take("out"));
    child.stderr.on("data", take("err"));
    child.on("error", reject);
    child.on("close", (code) => {
      for (const l of [partial.out, partial.err]) if (l.trim() !== "") output.push(ctx.redactor.redact(l));
      resolvePromise({ code: code ?? 1, output });
    });
  });
}

/** Between polls of the registry while it waits. */
export const NPM_REGISTRY_POLL_MS = 10_000;
/** Between progress lines while the reveal waits for the registry (#4271). */
export const NPM_REGISTRY_PROGRESS_MS = 60_000;
/** How long the audit waits for the registry to serve a package's provenance attestation after the version (#5315). */
export const NPM_ATTESTATION_WAIT_MS = 120_000;
/** How many more times the audit runs after npm could not fetch an answer (`FETCH_ERROR`) it needed. */
export const NPM_AUDIT_FETCH_RETRIES = 3;
/**
 * How many times a registry command runs when it fails on the network
 * (#5671): a view, a dist-tag move, and a publish the registry does not hold
 * afterwards.
 */
export const NPM_NETWORK_TRIES = 4;
/** What npm prints when the version is on the registry already: after a publish that failed on the network, the earlier try took. */
const NPM_PUBLISH_CONFLICT = /\bEPUBLISHCONFLICT\b|cannot publish over (?:the )?previously published version/i;
/** What `npm audit signatures` prints when a registry answer could not be read, which says nothing about a signature. */
const NPM_AUDIT_FETCH_ERROR = /\bFETCH_ERROR\b/;
/** What `npm audit signatures` prints when the registry serves no signing keys, so it finds nothing it can audit (#5522). */
export const NPM_AUDIT_NO_SIGNING = /found no dependencies to audit that were installed from a supported registry/i;

/** What `npm audit signatures` prints while the registry does not serve an attestation yet. */
const NPM_ATTESTATION_NOT_YET = /\b404\b.*\/-\/npm\/v1\/attestations\/|\/-\/npm\/v1\/attestations\/.*\b404\b/;
/** `npm view`'s answers for a version the registry does not serve yet; any other failure is the registry's error. */
const NPM_VIEW_NOT_YET = /\bE404\b|\b404 Not Found\b|is not in (this|the npm) registry|No match found for version|\b(ETARGET|notarget)\b/;
/** npm's errors for a version the registry does not serve yet. */
const NPM_NOT_SERVED = /\b(ETARGET|ERESOLVE|notarget)\b|No matching version found/;

/**
 * #4657: refuse a package whose `pins` file holds an image digest the release
 * does not record, and a target none of whose packages has the file. Read
 * by the plan, so nothing is published, and by `chant release verify`.
 */
export function checkPackagePins(decl: Pick<NpmPublishDeclaration, "pins">, release: PublishContext["release"], pkgs: ReadonlyArray<Pick<NpmPackage, "path" | "abs" | "name">>): void {
  if (!decl.pins) return;
  let found = 0;
  for (const pkg of pkgs) {
    const text = readPins(pkg.abs, decl.pins, isDir(pkg.abs));
    if (text === null) continue;
    found++;
    const unknown = unknownPins(text, release);
    if (unknown.length > 0) {
      throw new PublishTargetError(
        "publish-npm-pin-unknown",
        `${pkg.name} (${pkg.path}) pins ${unknown.join(", ")} in ${decl.pins}, which release ${release.releaseDigest} does not record as an image`,
        "Build the package from the digests the cut wrote (CHANT_RELEASE_DIGESTS, or chant release images <label>), or cut a new release.",
      );
    }
  }
  if (found === 0) throw new PublishTargetError("publish-npm-pins-missing", `no package of the npm target holds ${decl.pins}, which pins names`, "Build the package so it carries the file, or remove pins.");
}

/** The output of `npm pack --dry-run --json`: one entry per package, with the files it would carry. */
type NpmPackListing = Array<{ files?: Array<{ path?: unknown }> }>;

/**
 * #4934: refuse a package that would carry an image archive the release
 * records (`release.images`). In a dispatched release the publish job takes
 * the cut's archives into their directory under the checkout, as the tag
 * workflow's `release images` and a workstation cut write them there, so a
 * package whose `files` takes that directory packs the image and the registry
 * refuses it (413) after the other targets published. For each package that
 * an archive lies inside, `npm pack --dry-run --json --ignore-scripts` lists
 * what `npm publish` would send, and an archive among it, or a file under an
 * archive that is a layout directory, is refused at the plan, before any
 * target publishes, naming the file and the `files` entry that leaves it out.
 * A package no archive lies inside runs no npm, and a packed `.tgz` holds
 * what it was packed with, which the plan reads as it is.
 */
export function checkPackageImages(release: PublishContext["release"], cwd: string, pkgs: ReadonlyArray<Pick<NpmPackage, "path" | "abs" | "name">>, bin = "npm", env: NodeJS.ProcessEnv = process.env): void {
  const archives = release.artifactDigests.filter((a) => a.kind === "image" && a.path !== "").map((a) => ({ component: a.component, abs: resolve(cwd, a.path) }));
  if (archives.length === 0) return;
  for (const pkg of pkgs) {
    if (!isDir(pkg.abs)) continue;
    const inside = archives.map((a) => ({ ...a, rel: relative(pkg.abs, a.abs).split(sep).join("/") })).filter((a) => a.rel !== "" && a.rel !== ".." && !a.rel.startsWith("../"));
    if (inside.length === 0) continue;
    let files: string[];
    try {
      const out = execFileSync(bin, ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: pkg.abs, env, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024 });
      files = (JSON.parse(out.slice(out.indexOf("["))) as NpmPackListing).flatMap((e) => (e.files ?? []).map((f) => String(f.path)));
    } catch (err) {
      throw new PublishTargetError(
        "publish-npm-pack-failed",
        `npm pack --dry-run --json could not list what ${pkg.name} (${pkg.path}) carries, so whether it packs the image archive ${inside[0]!.rel} is not known: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`,
        "Run npm pack --dry-run in the package to see why it fails.",
      );
    }
    for (const a of inside) {
      const carried = files.find((f) => f === a.rel || f.startsWith(`${a.rel}/`));
      if (carried === undefined) continue;
      throw new PublishTargetError(
        "publish-npm-carries-image",
        `${pkg.name} (${pkg.path}) would carry ${carried}, the archive of image "${a.component}" that release.images names; the image goes to its own target, and npmjs refuses a package that size (413)`,
        `Add "!${a.rel}" to "files" in ${pkg.path === "." ? "" : `${pkg.path}/`}package.json (or ${a.rel} to its .npmignore when it has no "files"), so the package leaves the image out.`,
      );
    }
  }
}

/**
 * #4941: {@link checkPackageImages} for every npm target `release.publish`
 * declares, run by the cut once the images are built and before anything is
 * recorded, so a package that would carry an archive stops the cut instead of
 * the publish job after the label is spent. A package that is not a
 * directory with a package.json yet is left for the publish's plan to refuse.
 */
export function checkDeclaredPackageImages(
  decls: ReadonlyArray<{ type: string; packages?: readonly string[] }>,
  release: PublishContext["release"],
  cwd: string,
  bin = "npm",
  env: NodeJS.ProcessEnv = process.env,
): void {
  for (const decl of decls) {
    if (decl.type !== "npm") continue;
    const pkgs = (decl.packages ?? []).flatMap((path) => {
      const abs = resolve(cwd, path);
      if (!existsSync(abs) || !isDir(abs)) return [];
      try {
        const name = (JSON.parse(readFileSync(join(abs, "package.json"), "utf-8")) as { name?: unknown }).name;
        return [{ path, abs, name: typeof name === "string" ? name : path }];
      } catch {
        return [];
      }
    });
    checkPackageImages(release, cwd, pkgs, bin, env);
  }
}

/**
 * #5518: the SBOM check of each npm target's plan ({@link packageSbom}), run by the
 * cut before anything is recorded or tagged, so a package the publish would
 * refuse with `publish-sbom-missing` stops the cut instead of the publish job
 * after the label is spent. A package with none is refused when `required`
 * (the `supply-chain` group) or when the target's `sbom` names a file; a
 * lockfile is no source here, since npm keeps no file beside a package and
 * the SBOM has to be in it. `sbom: false` is never refused. A package that
 * is not there yet, can't be read or is private is left for the publish's
 * plan, which refuses it with its own code.
 */
export function checkDeclaredPackageSboms(
  decls: ReadonlyArray<{ type: string; packages?: readonly string[]; sbom?: string | false }>,
  cwd: string,
  required: boolean,
): void {
  for (const decl of decls) {
    if (decl.type !== "npm" || decl.sbom === false) continue;
    if (!required && decl.sbom === undefined) continue;
    for (const path of decl.packages ?? []) {
      const abs = resolve(cwd, path);
      if (!existsSync(abs)) continue;
      const manifest = packageManifest(abs);
      if (!manifest || manifest.private === true) continue;
      packageSbom(abs, isDir(abs), path, typeof manifest.name === "string" ? manifest.name : path, decl.sbom, required);
    }
  }
}

/** Whether the registry has ever published the package. Throws a {@link PublishTargetError} when it can't say. */
export type NpmPublishedLookup = (name: string, registry: string | undefined) => boolean;

/** The default {@link NpmPublishedLookup}: `npm view <name> version`, with the registry the target declares. A 404 is "never published"; any other failure is the registry's error. */
export function npmPublishedLookup(bin = "npm", env: NodeJS.ProcessEnv = process.env): NpmPublishedLookup {
  return (name, registry) => {
    const r = spawnSync(bin, ["view", name, "version", ...(registry ? ["--registry", registry] : [])], { encoding: "utf-8", env });
    if (r.status === 0) return true;
    const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
    if (/\bE404\b|\b404 Not Found\b/.test(out)) return false;
    throw new PublishTargetError(
      "publish-npm-registry-unreadable",
      `npm view ${name} exited ${r.status ?? "without a status"}, so whether ${name} has ever been published is unknown: ${npmCause(r.error?.message ?? out, "no output")}`,
      "Check that npm can reach the registry, and cut again.",
    );
  };
}

/** The packages the npm targets of `decls` publish, by name, with the registry each target declares. Directories without a readable, non-private package.json are left for the publish's plan to refuse. */
export function declaredNpmPackages(
  decls: ReadonlyArray<{ type: string; packages?: readonly string[]; registry?: string }>,
  cwd: string,
): Array<{ name: string; registry: string | undefined }> {
  const out = new Map<string, { name: string; registry: string | undefined }>();
  for (const decl of decls) {
    if (decl.type !== "npm") continue;
    for (const path of decl.packages ?? []) {
      const abs = resolve(cwd, path);
      if (!existsSync(abs) || !isDir(abs)) continue;
      try {
        const pkg = JSON.parse(readFileSync(join(abs, "package.json"), "utf-8")) as { name?: unknown; private?: unknown };
        if (typeof pkg.name === "string" && pkg.private !== true && !out.has(`${decl.registry ?? ""}\n${pkg.name}`)) out.set(`${decl.registry ?? ""}\n${pkg.name}`, { name: pkg.name, registry: decl.registry });
      } catch {
        // Not a package the plan can read.
      }
    }
  }
  return [...out.values()];
}

/** Whether a target's registry is npmjs.org. A target that names none uses npm's config, which is read as npmjs.org here. */
export function isNpmjsRegistry(registry: string | undefined): boolean {
  if (registry === undefined) return true;
  try {
    return new URL(registry).host === "registry.npmjs.org";
  } catch {
    return true;
  }
}

/** The refusal for packages npmjs.org has never had: npm trusted publishing can't create a package. */
export function neverPublishedError(names: readonly string[]): PublishTargetError {
  const list = names.join(", ");
  return new PublishTargetError(
    "publish-npm-never-published",
    `${list} ${names.length === 1 ? "has" : "have"} never been published to npm, and trusted publishing can't create a package, so its first publish would fail partway through the release`,
    `Publish one placeholder version of ${list} by hand (npm login, then npm publish), then add the trusted publisher on npmjs.com under the package's Settings, and cut again.`,
  );
}

/**
 * Refuses a cut whose npm targets name a package the registry has never
 * published (#5230). Only npmjs.org is checked. Run by the cut before anything is recorded or tagged, and
 * by the train cut before its first member. A registry that can't answer is a
 * refusal too (`publish-npm-registry-unreadable`), not a pass.
 */
export function checkPackagesPublished(
  decls: ReadonlyArray<{ type: string; packages?: readonly string[]; registry?: string }>,
  cwd: string,
  lookup: NpmPublishedLookup = npmPublishedLookup(),
): void {
  // Only npmjs.org has trusted publishing, which can't create a package. Another registry takes a first publish with the workflow's own token.
  const missing = declaredNpmPackages(decls, cwd)
    .filter((p) => isNpmjsRegistry(p.registry) && !lookup(p.name, p.registry))
    .map((p) => p.name);
  if (missing.length > 0) throw neverPublishedError(missing);
}

/**
 * #5572: the identity the certificate of a package's npm provenance names,
 * when the publish passed `--provenance`: npm signs it keylessly with the
 * job's OIDC token, so it names what {@link signingIdentity} reads from the
 * job. Nothing is signed or fetched here; `release verify --sigstore` reads
 * the provenance from the registry and checks it against this.
 */
function provenanceIdentity(ctx: Pick<PublishContext, "provenance" | "env">): Pick<PublishItem, "sigstore"> {
  if (!ctx.provenance.oidc) return {};
  const id = signingIdentity(ctx.env);
  return "identity" in id ? { sigstore: id.identity } : {};
}

export function npmTarget(decl: NpmPublishDeclaration, deps: PublishDeps): PublishTarget {
  const bin = deps.npm ?? "npm";
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const registry = decl.registry ?? "the registry npm's config names";
  const shown = (tag: string) => `${registry}, dist-tag ${tag}`;
  const revealTag = (ctx: Pick<PublishContext, "tag" | "label">) => ctx.tag ?? prereleaseOf(ctx.label)?.distTag ?? "latest";
  // Under `stage: false` a package goes straight to the reveal tag, and the reveal moves no tag (#4040).
  const staging = decl.stage !== false;
  const stageTag = (ctx: PublishContext) => (staging ? NPM_STAGE_TAG : revealTag(ctx));
  const npm = async (ctx: PublishContextBase, args: string[], cwd?: string, env?: NodeJS.ProcessEnv): Promise<{ code: number; output: string[] }> => {
    try {
      return await run(bin, args, ctx, cwd, env);
    } catch (err) {
      throw new PublishTargetError("publish-npm-failed", ctx.redactor.redact(`npm could not be run: ${err instanceof Error ? err.message : String(err)}`), "Install npm, or put it on PATH.");
    }
  };
  /**
   * #5671: a command that changes nothing it has not changed already (a
   * view, a dist-tag move), run again while it fails on the network, with a
   * growing wait.
   */
  const npmAgain = async (ctx: PublishContextBase, args: string[], cwd?: string, env?: NodeJS.ProcessEnv): Promise<{ code: number; output: string[] }> => {
    let result = await npm(ctx, args, cwd, env);
    for (let n = 1; result.code !== 0 && n < NPM_NETWORK_TRIES && result.output.some((l) => isTransientNetworkError(l)); n++) {
      ctx.log(`npm ${args.slice(0, 2).join(" ")} failed on the network: ${npmCause(result.output)}; trying again (${n + 1} of ${NPM_NETWORK_TRIES})`);
      await sleep(NPM_REGISTRY_POLL_MS * n);
      result = await npm(ctx, args, cwd, env);
    }
    return result;
  };
  /** Whether the registry already holds the version. A failed lookup reads as no, and the publish that follows says why. */
  const onRegistry = async (ctx: PublishContext, pkg: NpmPackage): Promise<boolean> => {
    const r = await npmAgain(ctx, ["view", `${pkg.name}@${pkg.version}`, "version", ...(decl.registry ? ["--registry", decl.registry] : [])]);
    return r.code === 0 && r.output.some((l) => l.trim() === pkg.version || l.trim() === JSON.stringify(pkg.version));
  };
  /**
   * The `tokenEnv` retry (#4040): a publish that failed to authenticate runs
   * again with the token in a throwaway user config, and once more without
   * `--provenance` when the token path refuses the attestation.
   */
  const withToken = async (ctx: PublishContext, pkg: NpmPackage, args: string[], failed: { code: number; output: string[] }) => {
    const token = decl.tokenEnv ? ctx.env[decl.tokenEnv] : undefined;
    if (!token || !failed.output.some((l) => NPM_AUTH_FAILED.test(l))) return failed;
    ctx.log(`${pkg.name}@${pkg.version} could not authenticate; publishing again with ${decl.tokenEnv}`);
    const dir = mkdtempSync(join(tmpdir(), "chant-npm-token-"));
    try {
      const userconfig = join(dir, ".npmrc");
      const host = (decl.registry ?? "https://registry.npmjs.org/").replace(/^https?:/, "").replace(/\/?$/, "/");
      writeFileSync(userconfig, `${host}:_authToken=${token}\n`, { mode: 0o600 });
      const env = { ...ctx.env, NPM_CONFIG_USERCONFIG: userconfig };
      let result = await npm(ctx, args, undefined, env);
      for (const line of result.output) ctx.log(`  ${line}`);
      if (result.code !== 0 && args.includes("--provenance") && result.output.some((l) => /^npm (error|ERR!).*(provenance|attestation)/i.test(l))) {
        ctx.log(`${pkg.name}@${pkg.version}: the registry refused provenance on the token path; publishing without an attestation`);
        result = await npm(ctx, args.filter((a) => a !== "--provenance"), undefined, env);
        for (const line of result.output) ctx.log(`  ${line}`);
      }
      return result;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const read = (ctx: PublishContext) => {
    const pkgs = decl.packages.map((p) => readPackage(ctx, p, decl.sbom));
    checkPackagePins(decl, ctx.release, pkgs);
    return pkgs;
  };
  const extra = (pkg: NpmPackage) => ({ ...(pkg.digest ? { digest: pkg.digest } : {}), ...(pkg.sbom ? { sbom: pkg.sbom } : {}) });
  /** #4934: what plan and stage read, with the image archives a package would carry refused. */
  const readChecked = (ctx: PublishContext) => {
    const pkgs = read(ctx);
    checkPackageImages(ctx.release, ctx.cwd, pkgs, bin, ctx.env);
    return pkgs;
  };
  const plan = async (ctx: PublishContext): Promise<PublishItem[]> =>
    readChecked(ctx).map((pkg) => ({ name: `${pkg.name}@${pkg.version}`, destination: staging ? `${shown(NPM_STAGE_TAG)}, then ${revealTag(ctx)}` : shown(revealTag(ctx)), ...extra(pkg) }));
  /**
   * In CI, install what was published into an empty directory and run
   * `npm audit signatures` there (#4049), which checks each package's
   * registry signature and provenance attestation.
   */
  /**
   * Whether the registry serves the version yet, while the reveal waits for
   * it (#4271). A 404, or an answer without the version, is not yet; any other
   * failure of `npm view` is the registry's error and ends the wait.
   */
  const probe = async (ctx: PublishContext, pkg: NpmPackage): Promise<boolean> => {
    const r = await npmAgain(ctx, ["view", `${pkg.name}@${pkg.version}`, "version", ...(decl.registry ? ["--registry", decl.registry] : [])]);
    if (r.code === 0) return r.output.some((l) => l.trim() === pkg.version || l.trim() === JSON.stringify(pkg.version));
    if (r.output.some((l) => NPM_VIEW_NOT_YET.test(l))) return false;
    const said = npmCause(r.output);
    throw new PublishTargetError(
      "publish-npm-registry-failed",
      `npm view ${pkg.name}@${pkg.version} exited ${r.code} while the reveal waited for the registry to serve it, so nothing was audited: ${said}`,
      "Each package was published. Once the registry answers, run the publish again: it publishes nothing twice and audits again.",
    );
  };
  /**
   * Wait until the registry serves every version (#4244): npm accepts a
   * publish minutes before `npm view` and `npm install` find it, so an
   * install straight after fails with ETARGET or ERESOLVE. The wait ends when
   * every version is served or the registry fails (#4271), with a progress
   * line about once a minute. `registryWait` caps it only when declared.
   */
  const served = async (ctx: PublishContext, pkgs: NpmPackage[]): Promise<void> => {
    const cap = decl.registryWait === undefined ? undefined : decl.registryWait * 1000;
    const start = now();
    let logged: number | undefined;
    let missing = pkgs;
    for (;;) {
      const still: NpmPackage[] = [];
      for (const pkg of missing) if (!(await probe(ctx, pkg))) still.push(pkg);
      missing = still;
      if (missing.length === 0) return;
      const names = missing.map((p) => `${p.name}@${p.version}`).join(", ");
      const waited = now() - start;
      if (cap !== undefined && waited >= cap) {
        throw new PublishTargetError(
          "publish-npm-not-served",
          `the registry did not serve ${names} within ${Math.round(cap / 1000)}s of the publish, so nothing was audited`,
          "Each package was published. Once npm serves them, run the publish again: it publishes nothing twice and audits again. `registryWait` sets the wait.",
        );
      }
      if (logged === undefined || now() - logged >= NPM_REGISTRY_PROGRESS_MS) {
        ctx.log(`waiting for the registry to serve ${names}${waited > 0 ? ` (${Math.round(waited / 1000)}s so far)` : ""}`);
        logged = now();
      }
      await sleep(NPM_REGISTRY_POLL_MS);
    }
  };
  const audit = async (ctx: PublishContext, pkgs: NpmPackage[]): Promise<void> => {
    await served(ctx, pkgs);
    const dir = mkdtempSync(join(tmpdir(), "chant-npm-audit-"));
    try {
      const dependencies = Object.fromEntries(pkgs.map((p) => [p.name, p.version]));
      writeFileSync(join(dir, "package.json"), `${JSON.stringify({ name: "chant-publish-audit", version: "0.0.0", private: true, dependencies }, null, 2)}\n`);
      for (const args of [npmAuditInstallArgs(decl), npmAuditSignaturesArgs(decl)]) {
        ctx.log(`npm ${args.join(" ")}`);
        let result = await npm(ctx, args, dir);
        for (const line of result.output) ctx.log(`  ${line}`);
        // `npm view` can answer before every mirror `npm install` reads does: wait once more, then install again.
        if (result.code !== 0 && args[0] === "install" && result.output.some((l) => NPM_NOT_SERVED.test(l))) {
          ctx.log("the registry does not serve every version to an install yet; waiting, then installing again");
          await sleep(NPM_REGISTRY_POLL_MS);
          await served(ctx, pkgs);
          result = await npm(ctx, args, dir);
          for (const line of result.output) ctx.log(`  ${line}`);
        }
        // The registry serves the attestation some seconds after the version: while the audit fails only on that 404, wait and audit again (#5315).
        if (result.code !== 0 && args[0] === "audit") {
          const start = now();
          while (result.code !== 0 && result.output.some((l) => NPM_ATTESTATION_NOT_YET.test(l))) {
            if (now() - start >= NPM_ATTESTATION_WAIT_MS) {
              throw new PublishTargetError(
                "publish-npm-audit-failed",
                `the registry did not serve the provenance attestation for ${pkgs.map((p) => `${p.name}@${p.version}`).join(", ")} within ${Math.round(NPM_ATTESTATION_WAIT_MS / 1000)}s of the publish, so the attestation never appeared and was not verified, after latest moved: ${npmCause(result.output)}`,
                "Each package was published. Once the registry serves the attestation, run the publish again: it publishes nothing twice and audits again.",
              );
            }
            ctx.log("the registry does not serve the provenance attestation yet; waiting, then auditing again");
            await sleep(NPM_REGISTRY_POLL_MS);
            result = await npm(ctx, args, dir);
            for (const line of result.output) ctx.log(`  ${line}`);
          }
        }
        // A registry answer npm could not read (FETCH_ERROR) is no verdict on a signature: audit again a few times, then say the audit could not run.
        if (result.code !== 0 && args[0] === "audit") {
          let tries = 0;
          while (result.code !== 0 && result.output.some((l) => NPM_AUDIT_FETCH_ERROR.test(l))) {
            if (tries >= NPM_AUDIT_FETCH_RETRIES) {
              const at = result.output.findIndex((l) => NPM_AUDIT_FETCH_ERROR.test(l));
              const line = result.output.slice(at, at + 3).join(" / ");
              throw new PublishTargetError(
                "publish-npm-audit-unavailable",
                `npm audit signatures could not run for ${pkgs.map((p) => `${p.name}@${p.version}`).join(", ")}: the registry's answers could not be read in ${tries + 1} tries, so no signature was checked, after latest moved: ${line}`,
                "Each package was published. Once the registry answers, run the publish again: it publishes nothing twice and audits again.",
              );
            }
            tries++;
            ctx.log(`npm audit signatures could not read a registry answer; waiting, then auditing again (try ${tries} of ${NPM_AUDIT_FETCH_RETRIES})`);
            await sleep(NPM_REGISTRY_POLL_MS);
            result = await npm(ctx, args, dir);
            for (const line of result.output) ctx.log(`  ${line}`);
          }
        }
        // A registry that serves no signing keys (GitHub Packages) leaves npm nothing to audit: skip the audit, and finish the reveal (#5522).
        if (result.code !== 0 && args[0] === "audit" && result.output.some((l) => NPM_AUDIT_NO_SIGNING.test(l))) {
          ctx.log(`${decl.registry ?? "the registry"} serves no package signatures, so npm audit signatures was skipped`);
          continue;
        }
        if (result.code !== 0) {
          throw new PublishTargetError(
            "publish-npm-audit-failed",
            `npm ${args.slice(0, 2).join(" ")} exited ${result.code} for ${pkgs.map((p) => `${p.name}@${p.version}`).join(", ")}, after latest moved: ${npmCause(result.output)}`,
            "Each package was published; check its signature and provenance on the registry. Running the publish again moves no tag that moved and audits again.",
          );
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  /** Whether `dist-tags.<tag>` of `name` is `version` yet; a 404 is not yet, any other failure is the registry's error. */
  const tagged = async (ctx: PublishContext, name: string, version: string, tag: string): Promise<boolean> => {
    const r = await npmAgain(ctx, ["view", name, `dist-tags.${tag}`, ...(decl.registry ? ["--registry", decl.registry] : [])]);
    if (r.code === 0) return r.output.some((l) => l.trim() === version || l.trim() === JSON.stringify(version));
    if (r.output.some((l) => NPM_VIEW_NOT_YET.test(l))) return false;
    const said = npmCause(r.output);
    throw new PublishTargetError(
      "publish-npm-registry-failed",
      `npm view ${name} dist-tags.${tag} exited ${r.code} while the train waited for ${name}@${version} to be ${tag}: ${said}`,
      "Each package was published. Once the registry answers, run the publish again: it publishes nothing twice.",
    );
  };
  return {
    kind: "npm",
    stagesVisibly: !staging,
    async names(ctx) {
      const provides: string[] = [];
      const needs = new Set<string>();
      for (const path of decl.packages) {
        const pkg = packageManifest(memberFile(ctx.cwd, path));
        if (!pkg) continue;
        if (typeof pkg.name === "string") provides.push(trainName("npm", pkg.name));
        for (const field of ["dependencies", "peerDependencies", "optionalDependencies"]) {
          const deps = pkg[field];
          if (deps && typeof deps === "object") for (const n of Object.keys(deps)) needs.add(trainName("npm", n));
        }
      }
      return { provides, needs: [...needs].filter((n) => !provides.includes(n)) };
    },
    async published(ctx) {
      for (const path of decl.packages) {
        const pkg = packageManifest(memberFile(ctx.cwd, path));
        if (!pkg || typeof pkg.name !== "string") return null;
        const version = ctx.label ?? (typeof pkg.version === "string" ? pkg.version : null);
        if (version === null) return null;
        if (!(await onRegistry(ctx, { path, abs: "", name: pkg.name, version }))) return false;
      }
      return true;
    },
    async visible(ctx, published) {
      const tag = revealTag(ctx);
      const cap = decl.registryWait === undefined ? undefined : decl.registryWait * 1000;
      const start = now();
      let logged: number | undefined;
      let missing = published.items.filter((i) => !i.refused && i.attachment === undefined).map((i) => splitSpec(i.name));
      for (;;) {
        const still: Array<[string, string]> = [];
        for (const [name, version] of missing) if (!(await tagged(ctx, name, version, tag))) still.push([name, version]);
        missing = still;
        if (missing.length === 0) return;
        const names = missing.map(([n, v]) => `${n}@${v}`).join(", ");
        const waited = now() - start;
        if (cap !== undefined && waited >= cap) {
          throw new PublishTargetError(
            "publish-npm-not-served",
            `the registry did not resolve ${tag} to ${names} within ${Math.round(cap / 1000)}s, so the packages that depend on them were not published`,
            "Once npm serves them, run the publish again: it publishes nothing twice and goes on from there. `registryWait` sets the wait.",
          );
        }
        if (logged === undefined || now() - logged >= NPM_REGISTRY_PROGRESS_MS) {
          ctx.log(`waiting for ${tag} to resolve to ${names}${waited > 0 ? ` (${Math.round(waited / 1000)}s so far)` : ""}`);
          logged = now();
        }
        await sleep(NPM_REGISTRY_POLL_MS);
      }
    },
    /**
     * #5163: deprecate marks each version with `npm deprecate`; yank does
     * that and moves the dist-tag off it to the head release's version;
     * restore clears the message and moves the tag back when this release is
     * the head. npm never unpublishes here: its policy allows that only for
     * 72 hours and with no dependents, and a name and version can never be
     * published again after it.
     */
    async setStatus(ctx: StatusContext): Promise<StatusAction[]> {
      const reg = decl.registry ? ["--registry", decl.registry] : [];
      // The tag the publish moved: the channel, else a prerelease's dist-tag (#5166), else latest.
      const tag = revealTag(ctx);
      const pkgs = ctx.revealed.filter((i) => i.attachment === undefined && !i.refused).map((i) => splitSpec(i.name));
      const actions: StatusAction[] = [];
      const fail = (what: string, r: { code: number; output: string[] }, fix?: string): never => {
        throw new PublishTargetError("release-status-npm-failed", `${what} exited ${r.code}: ${npmCause(r.output)}`, fix);
      };
      const message = ctx.status === "active" ? "" : statusMessage(ctx);
      for (const [name, version] of pkgs) {
        const what = ctx.status === "active" ? `npm deprecate ${name}@${version} "" (clears the deprecation)` : `npm deprecate ${name}@${version} "${message}"`;
        if (ctx.apply) {
          const r = await npm(ctx, ["deprecate", `${name}@${version}`, message, ...reg]);
          for (const line of r.output) ctx.log(`  ${line}`);
          if (r.code !== 0) fail(`npm deprecate ${name}@${version}`, r, "Deprecating needs npm credentials that may publish the package.");
        }
        actions.push({ what });
      }
      if (ctx.status === "yanked" && pkgs.length > 0) {
        // npm's unpublish rules: within 72 hours and with no dependents, and the version can never be published again.
        actions.push({ what: `not unpublished: ${pkgs.map(([n, v]) => `${n}@${v}`).join(", ")} stay on the registry, deprecated, since npm allows an unpublish only within 72 hours and with no dependents` });
      }
      if (ctx.status === "deprecated") return actions;
      // The dist-tag: off this release on a yank, back onto it on a restore when it is the head.
      const headPkgs = new Map((ctx.head?.items ?? []).filter((i) => i.attachment === undefined && !i.refused).map((i) => splitSpec(i.name)));
      const toHead = ctx.head !== null && ctx.head.releaseDigest !== ctx.release.releaseDigest;
      if (ctx.status === "active" && !(ctx.head && ctx.head.releaseDigest === ctx.release.releaseDigest)) return actions;
      for (const [name, version] of pkgs) {
        const target = ctx.status === "active" ? version : headPkgs.get(name);
        if (target === undefined) {
          actions.push({
            what: `${tag} of ${name} stays where it is`,
            refused: {
              code: "release-status-no-previous",
              message: `no earlier active release published ${name} under ${tag}, and npm keeps ${tag} on some version, so it can't move off ${version}`,
              fix: toHead ? undefined : "Cut and publish a release to move it to, or restore an earlier one.",
            },
          });
          continue;
        }
        const what = ctx.status === "active" ? `npm dist-tag add ${name}@${version} ${tag}` : `npm dist-tag add ${name}@${target} ${tag}, if ${tag} is ${version}`;
        if (!ctx.apply) {
          actions.push({ what });
          continue;
        }
        const view = await npm(ctx, ["view", name, `dist-tags.${tag}`, ...reg]);
        if (view.code !== 0) fail(`npm view ${name} dist-tags.${tag}`, view);
        const now = view.output.map((l) => l.trim().replace(/^"|"$/g, "")).find((l) => l.length > 0 && !/^npm\s/.test(l)) ?? "";
        if (now === target || (ctx.status === "yanked" && now !== version)) {
          actions.push({ what: `${tag} of ${name} is ${now || "unset"}; not moved`, already: true });
          continue;
        }
        const r = await npm(ctx, ["dist-tag", "add", `${name}@${target}`, tag, ...reg]);
        for (const line of r.output) ctx.log(`  ${line}`);
        if (r.code !== 0) fail(`npm dist-tag add ${name}@${target} ${tag}`, r, `Moving a dist-tag needs npm credentials that may change dist-tags; over OIDC that is "Allow npm dist-tag" on the package's trusted-publisher record.`);
        actions.push({ what: `npm dist-tag add ${name}@${target} ${tag}` });
      }
      return actions;
    },
    name: `npm (${decl.packages.length} package${decl.packages.length === 1 ? "" : "s"})`,
    destination: `npm ${registry}`,
    credentialEnv: [],
    key: publishTargetKey(decl),
    plan,
    /**
     * #5446: the SBOM each package carries, else one written from the
     * member's lockfile with what installing the package brings in, so a
     * development dependency, which no consumer installs, does not block.
     */
    async scanSubjects(ctx) {
      const subjects: import("./publish-scan").ScanSubject[] = [];
      for (const pkg of readChecked(ctx)) {
        const id = `${pkg.name}@${pkg.version}`;
        // #5481: what a VEX statement's products are matched against.
        const product = { purls: [`pkg:npm/${pkg.name.replace(/^@/, "%40")}@${encodeURIComponent(pkg.version)}`], ...(pkg.digest ? { digest: pkg.digest } : {}) };
        if (pkg.sbom) {
          const bytes = isDir(pkg.abs) ? readFileSync(join(pkg.abs, pkg.sbom), "utf-8") : execFileSync("tar", ["-xzOf", pkg.abs, `package/${pkg.sbom}`], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] });
          subjects.push({ target: this.name, name: `${pkg.sbom} of ${id}`, sbom: sbomDocumentOf(bytes, "carried"), ...(pkg.digest ? { digest: pkg.digest } : {}), product });
          continue;
        }
        const manifest = (packageManifest(pkg.abs) ?? {}) as NpmPackageRoot["manifest"];
        const written = memberSbom({ ...ctx, requireSbom: false }, undefined, id, this.name, { manifest: { ...manifest, name: pkg.name }, ...(isDir(pkg.abs) ? { dir: pkg.abs } : {}) });
        if (written) subjects.push({ target: this.name, name: `the lockfile of ${id}`, sbom: sbomDocumentOf(written.bytes, "lockfile"), ...(pkg.digest ? { digest: pkg.digest } : {}), product });
      }
      return subjects;
    },
    async stage(ctx) {
      const pkgs = readChecked(ctx);
      const items: PublishItem[] = [];
      for (const pkg of pkgs) {
        const item: PublishItem = { name: `${pkg.name}@${pkg.version}`, destination: shown(stageTag(ctx)), ...extra(pkg) };
        if (await onRegistry(ctx, pkg)) {
          ctx.log(`${item.name} is already on the registry; not published again`);
          items.push({ ...item, present: true });
          continue;
        }
        const args = npmPublishArgs(decl, pkg.abs, ctx, stageTag(ctx));
        ctx.log(`npm publish ${pkg.path} ${args.slice(2).join(" ")}`);
        let result = await npm(ctx, args);
        for (const line of result.output) ctx.log(`  ${line}`);
        // #5671: a publish that failed on the network may have taken. Published once the registry holds the version, or
        // refuses the next try as a version it has; published again only when it holds none.
        for (let n = 1; result.code !== 0 && n < NPM_NETWORK_TRIES && result.output.some((l) => isTransientNetworkError(l)); n++) {
          ctx.log(`npm publish of ${item.name} failed on the network: ${npmCause(result.output)}; checking whether the registry took it`);
          await sleep(NPM_REGISTRY_POLL_MS * n);
          if (await onRegistry(ctx, pkg)) {
            ctx.log(`${item.name} is on the registry, so the publish took`);
            result = { code: 0, output: [] };
            break;
          }
          ctx.log(`${item.name} is not on the registry; publishing again (${n + 1} of ${NPM_NETWORK_TRIES})`);
          result = await npm(ctx, args);
          for (const line of result.output) ctx.log(`  ${line}`);
          if (result.code !== 0 && result.output.some((l) => NPM_PUBLISH_CONFLICT.test(l))) {
            ctx.log(`the registry holds ${item.name} already, so the try that failed on the network took`);
            result = { code: 0, output: [] };
          }
        }
        if (result.code !== 0) result = await withToken(ctx, pkg, args, result);
        if (result.code !== 0) {
          const done = items.map((i) => i.name);
          throw new PublishTargetError(
            "publish-npm-failed",
            `npm publish of ${item.name} exited ${result.code}${done.length > 0 ? `, after ${done.join(", ")} were ${staging ? "staged" : "published"} under ${stageTag(ctx)}` : `, before any package was ${staging ? "staged" : "published"}`}: ${npmCause(result.output)}`,
          );
        }
        items.push(item);
      }
      return { target: this.name, destination: this.destination, items, state: {} };
    },
    async reveal(ctx) {
      const tag = revealTag(ctx);
      const pkgs = read(ctx);
      const items: PublishItem[] = [];
      // #5572: who the registry's provenance for each package names, so `release verify --sigstore` checks it against the same identity as an OCI or forge bundle.
      const signed = provenanceIdentity(ctx);
      const revealed = (pkg: NpmPackage): PublishItem => ({ name: `${pkg.name}@${pkg.version}`, destination: shown(tag), ...extra(pkg), ...signed });
      if (!staging) {
        // Already under the reveal tag since the stage; only the audit is left.
        if (ctx.provenance.oidc) await audit(ctx, pkgs);
        return { target: this.name, destination: this.destination, items: pkgs.map(revealed) };
      }
      // The declared order: the first package is the set's core, and its tag moves first.
      for (const pkg of pkgs) {
        const args = npmDistTagArgs(decl, pkg.name, pkg.version, tag);
        ctx.log(`npm ${args.join(" ")}`);
        const result = await npmAgain(ctx, args);
        for (const line of result.output) ctx.log(`  ${line}`);
        if (result.code !== 0) {
          const moved = items.map((i) => i.name);
          throw new PublishTargetError(
            "publish-npm-tag-failed",
            `npm dist-tag add ${pkg.name}@${pkg.version} ${tag} exited ${result.code}${moved.length > 0 ? `, after ${tag} moved for ${moved.join(", ")}` : `, before ${tag} moved for any package`}: ${npmCause(result.output)}`,
            `Moving a dist-tag needs npm credentials that may change dist-tags; over OIDC that is "Allow npm dist-tag" on the package's trusted-publisher record.`,
          );
        }
        items.push(revealed(pkg));
      }
      if (ctx.provenance.oidc) await audit(ctx, pkgs);
      return { target: this.name, destination: this.destination, items };
    },
  };
}
