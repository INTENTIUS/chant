/**
 * `chant release doctor` (#5161): before anything is cut, ask each target
 * `release.publish` declares whether a publish from this environment can
 * succeed, without changing anything on any registry.
 *
 * Each check ends in one of four states:
 *
 * - `ok`: the registry or forge said yes.
 * - `fail`: it said no, or a credential the publish needs is not here. In CI
 *   a missing credential fails; on a workstation it is a warning, since the
 *   release job's environment is not this one.
 * - `warn`: something the publish can live with, or evidence that points the
 *   wrong way without proving it, such as the workflow the last version was
 *   published from.
 * - `unknown`: what can't be observed from here. npm matches a trusted
 *   publisher against the workflow that asks, so only a run of the release
 *   workflow can test the record; whether a record allows `npm dist-tag`, and
 *   what a job token may do, are not shown to anyone. The doctor says so
 *   rather than guessing.
 *
 * The probes are reads, apart from two exchanges that hand back a short-lived
 * publishing token, which is masked and dropped: npm's OIDC exchange and Open
 * VSX's trusted-publishing exchange, the same requests a publish makes first.
 *
 * Under `release.green: "forge-checks"` (#5149) the cut asks the forge for the
 * commit's checks, so the doctor reads the checks of the checked-out commit
 * with the token the cut would use (`green-forge-checks`). Whether that
 * commit is green is the cut's question; the doctor only asks whether the
 * forge answers.
 *
 * When the publish signs with Sigstore (#5164, ./publish-signing.ts), the
 * doctor checks what signing needs from the job it runs in: the OIDC token
 * cosign signs with (`signing-oidc`) and cosign 3 (`signing-cosign`).
 *
 * When the publish scans before the stage (#5446, ./publish-scan.ts), the
 * doctor checks that the scanner runs, and syft when an `oci` target is
 * declared (`scan-tool`), and says where the scanner's database comes from
 * (`scan-database`). On a workstation a missing scanner is a warning, so a
 * cut is not started with a publish that would be refused.
 *
 * Under the `supply-chain` group the doctor reads each Dockerfile
 * `release.images` names and warns of a `FROM` not pinned by digest
 * (`image-base-pinned`, #5457, ./dockerfile-pins.ts). For each registry a
 * `release.images` entry's `pull` names, it checks that the username and
 * password variables are set (`image-pull-login`).
 *
 * Every report carries `crypto` (#5470, ../crypto-module.ts): the Node and
 * OpenSSL the doctor runs on and whether in FIPS mode, printed under the
 * header. In FIPS mode with SHA-256 or ECDSA P-256 not fetchable it adds a
 * `crypto-module` warning. When the publish signs, `signing-cosign-build`
 * names the cosign it would run and whether that is chant's pinned upstream
 * build or one the job supplies through `CHANT_COSIGN`.
 */

import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { parseYAML } from "../yaml";
import { createRedactor, readCredential, type Redactor } from "./publish-credentials";
import { RELEASE_PUBLISH_ENV_VAR } from "../workspace/release-steps/publish-env";
import { unpinnedFroms } from "./dockerfile-pins";
import { releaseImagePulls } from "./release-images";
import type {
  CargoPublishDeclaration,
  ForgePublishDeclaration,
  HomebrewPublishDeclaration,
  HelmPublishDeclaration,
  IndexPublishDeclaration,
  MarketplacePublishDeclaration,
  MavenPublishDeclaration,
  NugetPublishDeclaration,
  RubygemsPublishDeclaration,
  McpRegistryPublishDeclaration,
  NpmPublishDeclaration,
  OciPublishDeclaration,
  PublishDeclaration,
  PypiPublishDeclaration,
  TauriUpdaterPublishDeclaration,
} from "./publish-declaration";
import { isForgejoJob, type PublishFetch } from "./release-publish";

/** The first chant with `chant release doctor`, which checks each `release.publish` target before a cut, and whose `chant release workflow` runs it in a dispatched release's cut job (`release.workflow.doctor`) (#5161). */
export const RELEASE_DOCTOR_FLOOR = "0.124.101";

export type DoctorStatus = "ok" | "warn" | "fail" | "unknown";

export interface DoctorCheck {
  /** What was checked, such as `npm-trusted-publisher`. */
  check: string;
  status: DoctorStatus;
  /** What the check found, or why it can't tell. */
  message: string;
  fix?: string;
}

export interface DoctorTarget {
  kind: string;
  /** For messages, such as `npm @acme/core` or `oci ghcr.io/acme/api`. */
  name: string;
  checks: DoctorCheck[];
}

/** Where the doctor runs, which decides what it can observe. */
export interface DoctorEnvironment {
  /** `github`, `gitlab`, another CI, or null on a workstation. */
  ci: "github" | "gitlab" | "other" | null;
  /** Whether the run can get an OIDC ID token. */
  oidc: boolean;
  /** The workflow file this run is, from the repository root, when the CI says (GitHub: `GITHUB_WORKFLOW_REF`). */
  workflow: string | null;
  /** `owner/name` of the repository, from the CI or the `origin` remote. */
  repository: string | null;
  /** The release workflow file, from the repository root: `release.workflow.file` or the forge's default. */
  releaseWorkflow: string | null;
  /**
   * `cut` under `chant release doctor --from cut`: this is the cut job of a
   * release workflow, which runs without OIDC on purpose (it runs the
   * project's build), and the publish job holds the credentials. The checks
   * that need an OIDC token then can't tell from here, rather than fail.
   */
  from?: "cut";
}

export interface DoctorReport {
  environment: DoctorEnvironment;
  /** The crypto module this process runs on (#5470). */
  crypto: import("../crypto-module").CryptoModuleReport;
  targets: DoctorTarget[];
  counts: Record<DoctorStatus, number>;
}

/** A command run for a check: npm or vsce. */
export type DoctorRun = (bin: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<{ code: number; stdout: string; stderr: string }>;

export interface DoctorDeps {
  fetch?: PublishFetch;
  run?: DoctorRun;
  /** The npm executable. Default `npm`. */
  npm?: string;
  /** The vsce executable. Default `vsce`. */
  vsce?: string;
  /** What would sign with Sigstore (#5164). Default: cosign, as the publish runs it. */
  signer?: Pick<import("./publish-signing").Signer, "name" | "unavailable">;
  /** The cargo executable. Default `cargo`. */
  cargo?: string;
  /** What would scan before the stage (#5446). Default: grype or trivy and syft, as the publish runs them. */
  scanner?: Pick<import("./publish-scan").ReleaseScanner, "name" | "unavailable">;
  /** What reads whether the forge protects `chant/lifecycle` (#5469). Default: the forge's REST API, read-only. */
  lifecycleProtection?: (target: import("./lifecycle-protection").ProtectionTarget, fetch: import("../pr-forge").ForgeFetch) => Promise<import("./lifecycle-protection").LifecycleProtection>;
  /** The crypto module's probes (#5470). Default: this process's. */
  crypto?: import("../crypto-module").CryptoModuleDeps;
  /** Which cosign signing would run (#5470). Default: `CHANT_COSIGN` or `cosign` on PATH, read and hashed; skipped when `signer` is given and this is not. */
  cosignBinary?: (env: NodeJS.ProcessEnv) => import("../crypto-module").CosignBinary;
}

export const DEFAULT_NPM_REGISTRY = "https://registry.npmjs.org";

function defaultRun(bin: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv }): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(bin, args, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (c: Buffer) => (stdout += c.toString("utf-8")));
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString("utf-8")));
    child.on("error", (err) => done({ code: 127, stdout, stderr: err.message }));
    child.on("close", (code) => done({ code: code ?? 1, stdout, stderr }));
  });
}

/** The CI this process runs in, and whether it can get an OIDC token, from its environment. */
export function doctorEnvironment(env: NodeJS.ProcessEnv, req: { cwd: string; releaseWorkflow: string | null; from?: "cut" }): DoctorEnvironment {
  // #5458: a Forgejo runner sets GITHUB_ACTIONS too, and is not GitHub.
  const ci = isForgejoJob(env) ? "other" : env.GITHUB_ACTIONS === "true" ? "github" : env.GITLAB_CI === "true" ? "gitlab" : env.CI ? "other" : null;
  const oidc = ci === "github" ? Boolean(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) : ci === "gitlab" ? Boolean(env.NPM_ID_TOKEN || env.SIGSTORE_ID_TOKEN || env.OVSX_ID_TOKEN) : Boolean(env.OVSX_ID_TOKEN);
  // GITHUB_WORKFLOW_REF is `owner/name/.github/workflows/release.yml@refs/heads/main`.
  const ref = env.GITHUB_WORKFLOW_REF ?? "";
  const repository = env.GITHUB_REPOSITORY ?? (ci === "gitlab" ? (env.CI_PROJECT_PATH ?? null) : originRepository(req.cwd));
  const workflow = ci === "github" && repository && ref.startsWith(`${repository}/`) ? ref.slice(repository.length + 1).replace(/@.*$/, "") : null;
  return { ci, oidc, workflow, repository, releaseWorkflow: req.releaseWorkflow, ...(req.from ? { from: req.from } : {}) };
}

/** `owner/name` of the `origin` remote, or null. */
function originRepository(cwd: string): string | null {
  try {
    const url = execFileSync("git", ["remote", "get-url", "origin"], { cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const m = /[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(url);
    return m ? m[1]! : null;
  } catch {
    return null;
  }
}

interface Ctx {
  cwd: string;
  env: NodeJS.ProcessEnv;
  environment: DoctorEnvironment;
  redactor: Redactor;
  fetch: PublishFetch;
  run: DoctorRun;
  npm: string;
  vsce: string;
  cargo: string;
}

/** Check every declared target. Nothing is published, tagged or changed. */
export async function releaseDoctor(req: {
  cwd: string;
  publish: readonly PublishDeclaration[];
  env?: NodeJS.ProcessEnv;
  releaseWorkflow: string | null;
  /** `cut` when the doctor runs in the cut job of the release workflow, whose publish job holds the OIDC credentials. */
  from?: "cut";
  /** The cut's green gate (#5149); `forge-checks` adds the check that the forge answers for the commit's checks. */
  green?: import("./release-green").ReleaseGreenSource;
  /** The commit whose checks are read under `forge-checks`. Default: HEAD of `cwd`. */
  commit?: string;
  /** `release.signing` (#5164), and the workspace's security groups, which decide whether the publish signs. */
  signing?: import("./publish-signing").SigningConfig;
  groups?: ReadonlySet<import("../workspace/security").SecurityGroup>;
  /** `release.scan` (#5446) and `vulnPolicy.scanner`, which with the groups decide whether and with what the publish scans. */
  scan?: import("./publish-scan").ReleaseScanConfig;
  scanner?: "grype" | "trivy";
  /** `release.images` (#5457): under `supply-chain`, each Dockerfile entry's bases are checked for a digest. */
  images?: readonly import("./release-images").ReleaseImageDeclaration[];
  deps?: DoctorDeps;
}): Promise<DoctorReport> {
  const env = req.env ?? process.env;
  const deps = req.deps ?? {};
  const environment = doctorEnvironment(env, { cwd: req.cwd, releaseWorkflow: req.releaseWorkflow, ...(req.from ? { from: req.from } : {}) });
  const redactor = createRedactor(env);
  const ctx: Ctx = {
    cwd: req.cwd,
    env,
    environment,
    redactor,
    fetch: deps.fetch ?? (globalThis.fetch as unknown as PublishFetch),
    run: deps.run ?? defaultRun,
    npm: deps.npm ?? "npm",
    vsce: deps.vsce ?? "vsce",
    cargo: deps.cargo ?? "cargo",
  };
  const targets: DoctorTarget[] = [];
  for (const decl of req.publish) {
    try {
      targets.push(...(await checkTarget(decl, ctx)));
    } catch (err) {
      targets.push({ kind: decl.type, name: decl.type, checks: [{ check: `${decl.type}-check`, status: "unknown", message: `the check could not run: ${err instanceof Error ? err.message : String(err)}` }] });
    }
  }
  if (req.green === "forge-checks") targets.push(await checkForgeChecks(ctx, req.commit));
  const signing = await checkSigning(ctx, req.publish, req.signing, req.groups ?? new Set(), deps.signer, deps.cosignBinary);
  if (signing) targets.push(signing);
  const scan = await checkScan(ctx, req.publish, req.scan, req.groups ?? new Set(), req.scanner, deps.scanner);
  if (scan) targets.push(scan);
  const bases = checkImageBases(ctx, req.images ?? [], req.groups ?? new Set());
  if (bases) targets.push(bases);
  const pull = checkPullLogin(ctx, req.images ?? []);
  if (pull) targets.push(pull);
  const lifecycle = await checkLifecycleBranch(ctx, req.groups ?? new Set(), deps.lifecycleProtection);
  if (lifecycle) targets.push(lifecycle);
  const { cryptoModule, cryptoModuleBroken } = await import("../crypto-module");
  const crypto = cryptoModule(deps.crypto);
  const broken = cryptoModuleBroken(crypto);
  if (broken) targets.push({ kind: "crypto", name: "crypto module", checks: [{ check: "crypto-module", status: "warn", message: broken, fix: "Load a FIPS provider that supplies SHA-256 and ECDSA P-256 in the OpenSSL config Node reads, or run without FIPS mode." }] });
  for (const t of targets) for (const c of t.checks) c.message = redactor.redact(c.message);
  const counts: Record<DoctorStatus, number> = { ok: 0, warn: 0, fail: 0, unknown: 0 };
  for (const t of targets) for (const c of t.checks) counts[c.status]++;
  return { environment, crypto, targets, counts };
}

/**
 * #5469: under `verified-releases` or `who-ran-it`, whether the forge refuses
 * force pushes to and deletions of `chant/lifecycle`. No forge to ask (the
 * origin remote names none chant reads) is no target; a forge with no token
 * that reads it is `unknown`.
 */
async function checkLifecycleBranch(ctx: Ctx, groups: ReadonlySet<import("../workspace/security").SecurityGroup>, read?: DoctorDeps["lifecycleProtection"]): Promise<DoctorTarget | null> {
  if (!groups.has("verified-releases") && !groups.has("who-ran-it")) return null;
  const { forgeOfCheckout } = await import("../forge-remote");
  const { FORGE_TOKEN_ORDER } = await import("../pr-forge");
  const { readLifecycleProtection, protectionVerdict, LIFECYCLE_BRANCH } = await import("./lifecycle-protection");
  const remote = forgeOfCheckout(ctx.cwd);
  if (!remote) return null;
  const t: DoctorTarget = { kind: "lifecycle", name: `${LIFECYCLE_BRANCH} on ${remote.kind} ${remote.repo}`, checks: [] };
  if (remote.kind === "azure-devops") {
    t.checks.push({ check: "lifecycle-protected", status: "unknown", message: `chant does not read Azure Repos branch policies, so whether ${LIFECYCLE_BRANCH} refuses force pushes and deletions is not known`, fix: `Deny Force push on ${LIFECYCLE_BRANCH} in the repository's security settings.` });
    return t;
  }
  const source = FORGE_TOKEN_ORDER[remote.kind].find((n) => ctx.env[n]?.trim());
  if (!source) {
    t.checks.push({ check: "lifecycle-protected", status: "unknown", message: `no token to ask ${remote.kind} whether ${LIFECYCLE_BRANCH} refuses force pushes and deletions is set: ${FORGE_TOKEN_ORDER[remote.kind].join(", ")}`, fix: `Set ${FORGE_TOKEN_ORDER[remote.kind][0]} to a token that reads ${remote.repo}.` });
    return t;
  }
  const apiBase = remote.kind === "github" ? (remote.host === "github.com" ? "https://api.github.com" : `${remote.url}/api/v3`) : remote.kind === "gitlab" ? `${remote.url}/api/v4` : `${remote.url}/api/v1`;
  const target = { kind: remote.kind, apiBase, repo: remote.repo, token: ctx.env[source]!.trim() };
  const protection = await (read ?? readLifecycleProtection)(target, ctx.fetch as never);
  const v = protectionVerdict(protection);
  t.checks.push({ check: "lifecycle-protected", status: v.status, message: v.message, ...(v.fix ? { fix: v.fix } : {}) });
  return t;
}

async function checkTarget(decl: PublishDeclaration, ctx: Ctx): Promise<DoctorTarget[]> {
  switch (decl.type) {
    case "npm":
      return checkNpm(decl, ctx);
    case "oci":
      return [await checkOci(decl, ctx)];
    case "forge":
      return [await checkForge(decl, ctx)];
    case "homebrew":
      return [await checkHomebrew(decl, ctx)];
    case "marketplace":
      return [await checkMarketplace(decl, ctx)];
    case "tauri-updater":
      return [await checkTauri(decl, ctx)];
    case "pypi":
      return [await checkPypi(decl, ctx)];
    case "cargo":
      return [await checkCargo(decl, ctx)];
    case "mcp-registry":
      return [await checkMcpRegistry(decl, ctx)];
    case "index":
      return [await checkIndex(decl, ctx)];
    case "helm":
      return checkHelm(decl, ctx);
    case "maven":
      return [await checkMaven(decl, ctx)];
    case "nuget":
      return [await checkNuget(decl, ctx)];
    case "rubygems":
      return [await checkRubygems(decl, ctx)];
  }
}

/**
 * `release.green: "forge-checks"`: the forge and token the cut would ask, and
 * whether that token reads the commit's checks and statuses.
 */
async function checkForgeChecks(ctx: Ctx, commit: string | undefined): Promise<DoctorTarget> {
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "green", name: "release.green forge-checks", checks };
  const { forgeChecksReader, forgeChecksTarget, ForgeChecksUnavailableError } = await import("./release-green");
  let target: Awaited<ReturnType<typeof forgeChecksTarget>>;
  try {
    target = await forgeChecksTarget(ctx.cwd, ctx.env);
  } catch (err) {
    if (!(err instanceof ForgeChecksUnavailableError)) throw err;
    checks.push(missing(ctx, "green-forge-checks", err.message, err.fix ?? "Set release.green in chant.config.ts to \"chant\" or \"none\", or give the cut a forge token."));
    return t;
  }
  let sha = commit;
  if (!sha) {
    try {
      sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ctx.cwd, encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      checks.push({ check: "green-forge-checks", status: "unknown", message: `the token comes from ${target.tokenSource}, and there is no commit here to read the checks of` });
      return t;
    }
  }
  try {
    const verdict = await forgeChecksReader(target, ctx.env, ctx.fetch)(sha, null);
    const n = verdict.checks.length;
    checks.push({ check: "green-forge-checks", status: "ok", message: `the token from ${target.tokenSource} reads ${target.kind}'s checks on ${target.repo}: ${n} on ${sha.slice(0, 12)}${verdict.green ? ", all passed" : `; ${verdict.why}, which the cut will refuse unless it passes first`}` });
  } catch (err) {
    if (!(err instanceof ForgeChecksUnavailableError)) throw err;
    checks.push({ check: "green-forge-checks", status: "fail", message: `the cut can't read the commit's checks: ${err.message}`, fix: err.fix ?? `Give the token from ${target.tokenSource} read access to ${target.repo}'s checks and statuses.` });
  }
  return t;
}

/**
 * Sigstore signing (#5164), when `release.signing` or the `supply-chain`
 * group turns it on and an `oci`, `forge` or `pypi` target signs: whether
 * this job can sign in the mode the config names, and cosign 3. Keyless
 * needs the OIDC token the certificate is issued for (`signing-oidc`, which
 * the cut job leaves to the publish job, the one that holds it); a KMS
 * key (#5458) needs its credentials' variables, and a key its file or
 * variable and its password variable, each its public key when it names one
 * (`signing-key`). The release workflow gives the key's variables to the
 * publish step alone, so in the cut job (`--from cut`) a missing one is
 * unknown rather than a failure. Null when the publish does not sign.
 */
async function checkSigning(
  ctx: Ctx,
  publish: readonly PublishDeclaration[],
  config: import("./publish-signing").SigningConfig | undefined,
  groups: ReadonlySet<import("../workspace/security").SecurityGroup>,
  injected: DoctorDeps["signer"],
  binary?: DoctorDeps["cosignBinary"],
): Promise<DoctorTarget | null> {
  const { resolveSigning, signingReadiness, signingIdentity, cosignSigner, KEYLESS_FIX } = await import("./publish-signing");
  const setting = resolveSigning(config, groups);
  if (!setting.on || !publish.some((d) => d.type === "oci" || d.type === "forge" || d.type === "pypi")) return null;
  const why = setting.from === "config" ? "release.signing" : "the supply-chain group";
  const checks: DoctorCheck[] = [];
  if (setting.mode === "keyless") {
    const id = signingIdentity(ctx.env, setting);
    const what = "reason" in id ? `${why} signs images and forge assets keylessly, and ${id.reason}` : "";
    // The publish job's token is not the cut's. Any other reason, such as public Sigstore on Forgejo, holds in both jobs.
    if ("reason" in id && ctx.environment.from === "cut" && /has no (OIDC token|SIGSTORE_ID_TOKEN);/.test(id.reason)) checks.push(deferredToPublish(ctx, "signing-oidc", what));
    else if ("reason" in id) checks.push(missing(ctx, "signing-oidc", what, KEYLESS_FIX));
    else checks.push({ check: "signing-oidc", status: "ok", message: `the certificate will name ${id.identity.identity}, issuer ${id.identity.issuer}` });
  } else {
    const refused = signingReadiness({ ...setting, trustRoot: undefined }, ctx.env, ctx.cwd);
    const held = refused !== null && /not set here$/.test(refused.reason);
    const what = setting.mode === "kms" ? `the KMS key ${setting.kms}` : `the key ${setting.key}`;
    if (refused === null) checks.push({ check: "signing-key", status: "ok", message: `${why} signs with ${what}, verified with ${setting.publicKey ?? setting.kms}` });
    else if (held && ctx.environment.from === "cut") checks.push({ check: "signing-key", status: "unknown", message: `${refused.reason}; this is the cut job, and the release workflow gives the key's variables to the publish step alone, so only a run of the publish can test this` });
    else checks.push(missing(ctx, "signing-key", `${why} signs with ${what}, and ${refused.reason}`, refused.fix));
  }
  // #5458: a private Sigstore instance's trusted root.
  if (setting.trustRoot) {
    const at = [setting.fulcio ? `Fulcio ${setting.fulcio}` : null, setting.rekor ? `Rekor ${setting.rekor}` : null].filter(Boolean).join(" and ");
    checks.push(
      existsSync(resolve(ctx.cwd, setting.trustRoot))
        ? { check: "signing-trust-root", status: "ok", message: `${setting.trustRoot} is the trusted root${at ? ` of ${at}` : ""}` }
        : { check: "signing-trust-root", status: "fail", message: `release.signing.trustRoot names ${setting.trustRoot}, which is not there, so cosign can't trust the private Sigstore instance`, fix: "Commit the instance's trusted_root.json where release.signing.trustRoot names it." },
    );
  }
  const signer = injected ?? cosignSigner(ctx.env, ctx.redactor);
  const gone = signer.unavailable();
  checks.push(gone ? missing(ctx, "signing-cosign", gone, "Install cosign 3 in the job, as chant release workflow does, or point CHANT_COSIGN at it.") : { check: "signing-cosign", status: "ok", message: `${signer.name} signs` });
  // #5470: which cosign build signs, so its crypto module can be named.
  const which = binary ?? (injected ? undefined : (await import("../crypto-module")).cosignBinary);
  if (!gone && which) {
    const { describeCosignBinary } = await import("../crypto-module");
    const c = which(ctx.env);
    checks.push({ check: "signing-cosign-build", status: c.sha256 === null ? "unknown" : "ok", message: describeCosignBinary(c) });
  }
  return { kind: "signing", name: "Sigstore signing", checks };
}

/**
 * The scan before the stage (#5446), when `release.scan` or the
 * `supply-chain` group turns it on and an `oci`, `forge` or `npm` target is
 * declared: whether the scanner runs, and syft for an image's SBOM, and
 * where the scanner's database comes from. Null when the publish does not scan.
 */
async function checkScan(
  ctx: Ctx,
  publish: readonly PublishDeclaration[],
  config: import("./publish-scan").ReleaseScanConfig | undefined,
  groups: ReadonlySet<import("../workspace/security").SecurityGroup>,
  tool: "grype" | "trivy" | undefined,
  injected: DoctorDeps["scanner"],
): Promise<DoctorTarget | null> {
  const { resolveScan, toolReleaseScanner } = await import("./publish-scan");
  const setting = resolveScan(config, groups);
  if (!setting.on || !publish.some((d) => d.type === "oci" || d.type === "forge" || d.type === "npm")) return null;
  const why = setting.from === "config" ? "release.scan" : "the supply-chain group";
  const images = publish.some((d) => d.type === "oci");
  const db = setting.db ? resolve(ctx.cwd, setting.db) : null;
  const { withImageScanner } = await import("./publish-scan-wiz");
  const scanner = injected ?? withImageScanner(setting, ctx.env, toolReleaseScanner(ctx.env, { tool: tool ?? "grype", db, redactor: ctx.redactor }), { redactor: ctx.redactor });
  const gone = scanner.unavailable({ images });
  const checks: DoctorCheck[] = [
    gone
      ? missing(ctx, "scan-tool", `${why} scans what the publish puts out before anything is pushed, and ${gone}`, "Install grype (or trivy) and syft, as chant release workflow does in the job, or point CHANT_GRYPE, CHANT_TRIVY and CHANT_SYFT at them; with imageScanner wiz, set WIZ_CLIENT_ID and WIZ_CLIENT_SECRET and put wizcli on PATH; or set release.scan: false.")
      : { check: "scan-tool", status: "ok", message: `${scanner.name} scans${images ? ", and syft makes each image's SBOM from its layers" : ""}` },
    db
      ? { check: "scan-database", status: "ok", message: `the scanner reads its database from ${db} and does not update it` }
      : { check: "scan-database", status: "ok", message: "the scanner downloads its database on first use, which needs the network; release.scan.db names a directory that holds one for a job without it" },
  ];
  return { kind: "scan", name: "vulnerability scan", checks };
}

/**
 * Under `supply-chain` (#5457): each Dockerfile `release.images` names, with
 * the entry's build arguments, starts from bases pinned by digest. Null
 * without the group or a Dockerfile entry.
 */
function checkImageBases(ctx: Ctx, images: readonly import("./release-images").ReleaseImageDeclaration[], groups: ReadonlySet<import("../workspace/security").SecurityGroup>): DoctorTarget | null {
  const entries = images.filter((i): i is import("./release-images").ReleaseImageDockerfile => "dockerfile" in i);
  if (!groups.has("supply-chain") || entries.length === 0) return null;
  const checks: DoctorCheck[] = [];
  for (const entry of entries) {
    const abs = resolve(ctx.cwd, entry.dockerfile);
    if (!existsSync(abs)) {
      checks.push({ check: "image-base-pinned", status: "unknown", message: `${entry.name}: ${entry.dockerfile} is not there, so its bases can't be read` });
      continue;
    }
    const found = unpinnedFroms(readFileSync(abs, "utf-8"), entry.args ?? {});
    checks.push(
      found.length === 0
        ? { check: "image-base-pinned", status: "ok", message: `${entry.name}: every FROM in ${entry.dockerfile} is pinned by digest` }
        : {
            check: "image-base-pinned",
            status: "warn",
            message: `${entry.name}: ${found.map((u) => `${entry.dockerfile}:${u.line} FROM ${u.image}: ${u.why}`).join("; ")}`,
            fix: "Pin each FROM as name:tag@sha256:<digest>, the digest docker buildx imagetools inspect prints for the tag; chant release images --repin then moves the pins as the tags move.",
          },
    );
  }
  return { kind: "images", name: "release image bases", checks };
}

/**
 * Each registry `release.images` pulls from that needs a login (#5457):
 * both its variables are set here. Null when no entry names one.
 */
function checkPullLogin(ctx: Ctx, images: readonly import("./release-images").ReleaseImageDeclaration[]): DoctorTarget | null {
  const pulls = releaseImagePulls(images);
  if (pulls.length === 0) return null;
  const checks: DoctorCheck[] = pulls.map((p) => {
    const unset = [p.usernameEnv, p.passwordEnv].filter((v) => !ctx.env[v]);
    return unset.length === 0
      ? { check: "image-pull-login", status: "ok", message: `${p.registry}: ${p.usernameEnv} and ${p.passwordEnv} are set for docker login` }
      : missing(ctx, "image-pull-login", `${p.registry}: release.images pulls from it with a login, and ${unset.join(" and ")} ${unset.length === 1 ? "is" : "are"} not set`, `Set ${unset.join(" and ")} in the job, as chant release workflow does from the repository's secrets of the same names; on a workstation, export them, or docker login to ${p.registry} yourself.`);
  });
  return { kind: "pull", name: "image pull logins", checks };
}

/**
 * A credential the publish needs and this environment lacks: a failure in
 * CI, a warning on a workstation. One the release workflow gives the publish
 * alone (`release.workflow.publishEnv`, named in
 * {@link RELEASE_PUBLISH_ENV_VAR}) is neither: this step can't see it.
 */
function missing(ctx: Ctx, check: string, what: string, fix: string): DoctorCheck {
  const held = (ctx.env[RELEASE_PUBLISH_ENV_VAR] ?? "").split(",").filter((n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n) && !ctx.env[n] && new RegExp(`\\b${n}\\b`).test(`${what} ${fix}`));
  if (ctx.environment.ci && held.length > 0) {
    return { check, status: "unknown", message: `${what}; the release workflow gives ${held.join(" and ")} to the publish alone, so only a run of the publish can test this` };
  }
  return ctx.environment.ci
    ? { check, status: "fail", message: `${what}, so a publish from this job fails`, fix }
    : { check, status: "warn", message: `${what} in this shell; the release job needs it in its environment`, fix };
}

/**
 * An OIDC token this job lacks, where the job is the cut job (`--from cut`):
 * the release workflow gives the publish job the token and keeps it from the
 * cut, which runs the project's build. The check can't tell from here.
 */
function deferredToPublish(ctx: Ctx, check: string, what: string): DoctorCheck {
  const held = ctx.environment.ci === "gitlab" ? "the publish job's id_tokens" : "the publish job's id-token: write";
  return { check, status: "unknown", message: `${what}; this is the cut job, which runs without OIDC, and ${held} is what a publish uses, so only a run of the publish job can test this` };
}

/** No OIDC ID token for a trusted-publishing check: a failure, except in the cut job, where it can't be told. */
function noIdToken(ctx: Ctx, check: string, none: string, fix: string, failMessage: string = none): DoctorCheck {
  return ctx.environment.from === "cut" ? deferredToPublish(ctx, check, none) : { check, status: "fail", message: failMessage, fix };
}

/** A token the publish needs, unset here. Where the target could use OIDC instead and this is the cut job, the publish job may hold that. */
function tokenMissing(ctx: Ctx, check: string, what: string, fix: string, oidcCapable: boolean): DoctorCheck {
  return oidcCapable && ctx.environment.from === "cut" ? deferredToPublish(ctx, check, what) : missing(ctx, check, what, fix);
}

async function answer(ctx: Ctx, url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<{ status: number; text: string; json: unknown; header: (n: string) => string | null }> {
  const res = await ctx.fetch(url, { ...init, headers: { "user-agent": "chant", ...init.headers } });
  const text = await res.text().catch(() => "");
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, text, json, header: (n) => res.headers.get(n) };
}

const short = (text: string) => (text.length > 200 ? `${text.slice(0, 200)}...` : text);

/** An OIDC ID token for `audience`: GitHub Actions' token service, else the variable named. Null when this run has none. */
async function idToken(ctx: Ctx, audience: string, variable: string): Promise<{ token: string } | { none: string }> {
  const direct = readCredential(ctx.env, [variable], ctx.redactor);
  if (direct) return { token: direct.value };
  if (!(ctx.env.ACTIONS_ID_TOKEN_REQUEST_URL && ctx.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN)) return { none: ctx.environment.ci === "github" ? "this job has no id-token: write permission" : `this run has no OIDC token (no GitHub Actions id-token, and ${variable} is not set)` };
  ctx.redactor.add(ctx.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
  const url = new URL(ctx.env.ACTIONS_ID_TOKEN_REQUEST_URL);
  url.searchParams.set("audience", audience);
  const res = await answer(ctx, url.toString(), { method: "GET", headers: { authorization: `Bearer ${ctx.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`, accept: "application/json" } });
  const value = (res.json as { value?: unknown } | null)?.value;
  if (res.status !== 200 || typeof value !== "string" || !value) return { none: `GitHub Actions gave no ID token for ${audience} (it answered ${res.status})` };
  ctx.redactor.add(value);
  return { token: value };
}

/** The sentence for a check only a run of the release workflow can make, naming it when it is known. */
function onlyTheWorkflow(ctx: Ctx): string {
  return ctx.environment.releaseWorkflow ? `a run of ${ctx.environment.releaseWorkflow}` : "a run of the release workflow";
}

// npm

interface NpmPackageInfo {
  path: string;
  name: string | null;
  private: boolean;
  why?: string;
}

function npmPackageInfo(cwd: string, path: string): NpmPackageInfo {
  const abs = isAbsolute(path) ? path : resolve(cwd, path);
  if (path.endsWith(".tgz")) {
    if (!existsSync(abs)) return { path, name: null, private: false, why: `${path} is not built yet, so its name can't be read` };
    try {
      const manifest = JSON.parse(execFileSync("tar", ["-xzOf", abs, "package/package.json"], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] })) as { name?: unknown; private?: unknown };
      return { path, name: typeof manifest.name === "string" ? manifest.name : null, private: manifest.private === true };
    } catch {
      return { path, name: null, private: false, why: `${path} holds no package/package.json chant can read` };
    }
  }
  const file = join(abs, "package.json");
  if (!existsSync(file)) return { path, name: null, private: false, why: `${path} has no package.json` };
  try {
    const manifest = JSON.parse(readFileSync(file, "utf-8")) as { name?: unknown; private?: unknown };
    return { path, name: typeof manifest.name === "string" ? manifest.name : null, private: manifest.private === true, ...(typeof manifest.name === "string" ? {} : { why: `${path}/package.json names no package` }) };
  } catch (err) {
    return { path, name: null, private: false, why: `${path}/package.json does not parse: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** The registry the npm target publishes to: the declared one, else npm's own config, else npmjs. */
async function npmRegistry(decl: NpmPublishDeclaration, ctx: Ctx): Promise<string> {
  if (decl.registry) return decl.registry.replace(/\/+$/, "");
  const r = await ctx.run(ctx.npm, ["config", "get", "registry"], { cwd: ctx.cwd, env: ctx.env }).catch(() => null);
  const out = r && r.code === 0 ? r.stdout.trim() : "";
  return (/^https?:\/\//.test(out) ? out : DEFAULT_NPM_REGISTRY).replace(/\/+$/, "");
}

/** The repository and workflow file a version's SLSA provenance names, when npm has one from GitHub Actions. */
async function provenanceWorkflow(ctx: Ctx, url: string): Promise<{ repository: string; path: string } | null> {
  const res = await answer(ctx, url, { method: "GET", headers: { accept: "application/json" } });
  if (res.status !== 200) return null;
  const attestations = (res.json as { attestations?: Array<{ predicateType?: unknown; bundle?: { dsseEnvelope?: { payload?: unknown } } }> } | null)?.attestations ?? [];
  for (const a of attestations) {
    const payload = a.bundle?.dsseEnvelope?.payload;
    if (typeof payload !== "string" || !String(a.predicateType ?? "").startsWith("https://slsa.dev/provenance/")) continue;
    try {
      const statement = JSON.parse(Buffer.from(payload, "base64").toString("utf-8")) as { predicate?: { buildDefinition?: { externalParameters?: { workflow?: { repository?: unknown; path?: unknown } } } } };
      const w = statement.predicate?.buildDefinition?.externalParameters?.workflow;
      if (typeof w?.repository === "string" && typeof w.path === "string") return { repository: w.repository.replace(/^https:\/\/github\.com\//, ""), path: w.path };
    } catch {
      // A statement chant can't read is no evidence.
    }
  }
  return null;
}

async function checkNpm(decl: NpmPublishDeclaration, ctx: Ctx): Promise<DoctorTarget[]> {
  const registry = await npmRegistry(decl, ctx);
  const host = new URL(registry).host;
  const npmjs = host === "registry.npmjs.org";
  const run = (args: string[]) => ctx.run(ctx.npm, [...args, "--registry", registry], { cwd: ctx.cwd, env: ctx.env }).catch((err: unknown) => ({ code: 127, stdout: "", stderr: err instanceof Error ? err.message : String(err) }));
  // npm's own credentials, the same for every package: a token in its config.
  const whoami = await run(["whoami"]);
  const user = whoami.code === 0 ? whoami.stdout.trim() : null;
  const out: DoctorTarget[] = [];
  for (const path of decl.packages) {
    const info = npmPackageInfo(ctx.cwd, path);
    const checks: DoctorCheck[] = [];
    const t: DoctorTarget = { kind: "npm", name: `npm ${info.name ?? path}`, checks };
    out.push(t);
    if (!info.name) {
      checks.push({ check: "npm-package", status: path.endsWith(".tgz") ? "unknown" : "fail", message: info.why ?? `${path} names no package` });
      continue;
    }
    if (info.private) {
      checks.push({ check: "npm-package", status: "fail", message: `${info.name} is private: true in its package.json, and npm refuses to publish it`, fix: "Remove private: true, or take the package out of the npm target." });
      continue;
    }
    const name = info.name;
    const packument = await answer(ctx, `${registry}/${name.replace("/", "%2f")}`, { method: "GET", headers: { accept: "application/json" } });
    const doc = packument.json as { "dist-tags"?: Record<string, string>; versions?: Record<string, { _npmUser?: { trustedPublisher?: unknown }; dist?: { attestations?: { url?: unknown } } }> } | null;
    const exists = packument.status === 200 && doc !== null;
    if (packument.status === 404 && !npmjs) {
      checks.push({ check: "npm-registry", status: "ok", message: `${name} is not on ${registry} yet; its first publish creates it there, and its first version becomes latest as soon as it stages` });
    } else if (packument.status === 404) {
      checks.push({
        check: "npm-registry",
        status: "fail",
        message: `${name} is not on ${registry} yet (publish-npm-never-published, which refuses the cut). npm makes its first version latest as soon as it stages, and trusted publishing can't publish it, since a trusted publisher is set on a package that exists${user ? `; npm's config here signs in as ${user}, which can publish it by hand` : ""}`,
        fix: "Publish one placeholder version by hand (npm login, then npm publish), then add the trusted publisher on npmjs.com under the package's Settings.",
      });
    } else if (!exists) {
      checks.push({ check: "npm-registry", status: "unknown", message: `${registry} answered ${packument.status} for ${name}, so whether it exists can't be told${packument.text ? `: ${short(packument.text)}` : ""}` });
    } else {
      const latest = doc["dist-tags"]?.latest ?? null;
      checks.push({ check: "npm-registry", status: "ok", message: `${name} is on ${registry}${latest ? `, latest ${latest}` : ""}` });
      // Evidence from outside: how the latest version was published. Not the record itself, which only the package's owners can read.
      const version = latest ? doc.versions?.[latest] : undefined;
      if (version) {
        const trusted = version._npmUser?.trustedPublisher !== undefined;
        const url = typeof version.dist?.attestations?.url === "string" ? version.dist.attestations.url : null;
        const from = url ? await provenanceWorkflow(ctx, url).catch(() => null) : null;
        const expected = ctx.environment.releaseWorkflow;
        const repo = ctx.environment.repository;
        if (from) {
          const sameRepo = repo === null || from.repository.toLowerCase() === repo.toLowerCase();
          const sameFile = expected === null || from.path === expected;
          checks.push({
            check: "npm-last-publisher",
            status: sameRepo && sameFile ? "ok" : "warn",
            message: `${name}@${latest} was published ${trusted ? "by trusted publishing " : ""}from ${from.repository}, ${from.path}, by its provenance${sameRepo && sameFile ? "" : `, and this release publishes from ${repo ?? "this repository"}, ${expected ?? "its release workflow"}`}. This is the last publish, not the trusted-publisher record, which npm shows only to the package's owners`,
            ...(sameRepo && sameFile ? {} : { fix: `On ${npmjs ? "npmjs.com, the package's Settings, Trusted Publisher" : "the registry"}, name ${repo ?? "this repository"} and the workflow file ${expected ? expected.split("/").pop() : "of the release"}.` }),
          });
        } else {
          checks.push({ check: "npm-last-publisher", status: "unknown", message: `${name}@${latest} carries no GitHub Actions provenance, so where it was published from can't be read${trusted ? "; it was published by trusted publishing" : ""}` });
        }
      }
    }

    // Signatures are audited where the registry serves them (#5522).
    if (!npmjs) {
      const last = checks[checks.length - 1];
      if (last) last.message += `. The reveal's npm audit signatures is skipped where ${host} serves no signatures; it audits only where the registry does`;
    }

    // The trusted-publisher record: only a run of the workflow it names can test it.
    const env = ctx.environment;
    if (!env.ci) {
      checks.push({ check: "npm-trusted-publisher", status: "unknown", message: `whether ${name}'s trusted publisher names this workflow can only be tested by ${onlyTheWorkflow(ctx)}: npm matches the record against the workflow whose OIDC token asks, and a workstation has none` });
    } else if (env.ci === "github" && env.workflow && env.releaseWorkflow && env.workflow !== env.releaseWorkflow) {
      checks.push({ check: "npm-trusted-publisher", status: "unknown", message: `this run is ${env.workflow}, and npm matches the trusted publisher against the workflow file that asks, so an exchange here says nothing about ${env.releaseWorkflow}` });
    } else if (exists) {
      const id = await idToken(ctx, `npm:${host}`, "NPM_ID_TOKEN");
      if ("none" in id) {
        checks.push(user ? { check: "npm-trusted-publisher", status: "unknown", message: `no trusted-publisher exchange: ${id.none}. npm's config signs in as ${user}, which the publish uses instead` } : noIdToken(ctx, "npm-trusted-publisher", `${id.none}, and npm's config has no token`, "Give the job permissions: id-token: write (GitLab: an NPM_ID_TOKEN under id_tokens), or a token in the npm config it reads.", `${id.none}, and npm's config has no token, so nothing here can publish ${name}`));
      } else {
        const ex = await answer(ctx, `${registry}/-/npm/v1/oidc/token/exchange/package/${name.replace("/", "%2f")}`, { method: "POST", headers: { authorization: `Bearer ${id.token}` } });
        const token = (ex.json as { token?: unknown } | null)?.token;
        if (typeof token === "string") ctx.redactor.add(token);
        const reason = (ex.json as { message?: unknown; error?: unknown } | null)?.message ?? (ex.json as { error?: unknown } | null)?.error ?? short(ex.text);
        if (ex.status >= 200 && ex.status < 300) checks.push({ check: "npm-trusted-publisher", status: "ok", message: `npm exchanged this run's OIDC token for a publishing token for ${name}: its trusted publisher names this workflow` });
        else if (ex.status >= 400 && ex.status < 500)
          checks.push({
            check: "npm-trusted-publisher",
            status: user ? "warn" : "fail",
            message: `npm refused this run's OIDC token for ${name} (${ex.status}: ${String(reason)})${user ? `; the publish falls back to npm's config, signed in as ${user}` : ""}`,
            fix: `On ${npmjs ? "npmjs.com, the package's Settings, Trusted Publisher" : "the registry"}, name ${env.repository ?? "this repository"} and the workflow file ${env.workflow ?? env.releaseWorkflow ?? "of this run"}, with no environment unless the job names one.`,
          });
        else checks.push({ check: "npm-trusted-publisher", status: "fail", message: `${registry} gave no usable answer to the OIDC exchange for ${name} (${ex.status}), so the record could not be checked`, fix: "Run the doctor again once the registry answers." });
      }
    }

    // Credentials in npm's config, and whether they may write the package.
    if (user && exists) {
      const access = await run(["access", "list", "collaborators", name, "--json"]);
      let rights: string | undefined;
      try {
        rights = (JSON.parse(access.stdout) as Record<string, string>)[user];
      } catch {
        rights = undefined;
      }
      checks.push(
        rights === "read-write"
          ? { check: "npm-token", status: "ok", message: `npm's config signs in as ${user}, who may write ${name}` }
          : rights
            ? { check: "npm-token", status: "fail", message: `npm's config signs in as ${user}, who may only ${rights} ${name}`, fix: `Make ${user} a maintainer of ${name}, or publish with trusted publishing.` }
            : { check: "npm-token", status: "unknown", message: `npm's config signs in as ${user}; ${registry} did not say what ${user} may do to ${name}, and a granular token's own scope is not shown` },
      );
    } else if (!user && !env.oidc) {
      checks.push(tokenMissing(ctx, "npm-token", "npm's config has no token and the run has no OIDC token", "npm login on a workstation; in CI, permissions: id-token: write for trusted publishing, or a token in the npm config the job reads.", true));
    }

    // The reveal moves a dist-tag, unless the target publishes straight to latest.
    if (decl.stage !== false && exists) {
      const viaToken = checks.some((c) => c.check === "npm-token" && c.status === "ok");
      checks.push(
        viaToken
          ? { check: "npm-dist-tag", status: "ok", message: `the reveal moves latest with npm dist-tag add, and ${user} may write ${name}` }
          : {
              check: "npm-dist-tag",
              status: "unknown",
              message: `the reveal moves latest with npm dist-tag add; over trusted publishing that needs "Allow npm dist-tag" on ${name}'s record, which npm does not show, so the reveal is the first thing to try it`,
              fix: "When the record does not allow it, declare stage: false on the npm target to publish straight to latest.",
            },
      );
    }
  }
  return out;
}

// OCI

/** The scopes a registry token grants, when the token is a JWT with an `access` claim, as Docker Hub's is. */
function jwtAccess(token: string, name: string): string[] | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1]!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf-8")) as { access?: Array<{ type?: string; name?: string; actions?: string[] }> };
    if (!Array.isArray(claims.access)) return null;
    return claims.access.filter((a) => a.type === "repository" && a.name === name).flatMap((a) => a.actions ?? []);
  } catch {
    return null;
  }
}

async function checkOci(decl: OciPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { parseRepository, ociCredential } = await import("./publish-oci");
  const repo = parseRepository(decl.repository);
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "oci", name: `oci ${decl.repository}`, checks };
  const cred = ociCredential(decl, repo, { env: ctx.env, redactor: ctx.redactor });
  const local = /^http:/.test(repo.base);
  const vars = `${decl.usernameEnv ?? "OCI_USERNAME"} and ${decl.passwordEnv ?? "OCI_PASSWORD"}`;
  if (cred) checks.push({ check: "oci-credentials", status: "ok", message: `credentials for ${repo.host} come from ${cred.password.from}` });
  else if (local) checks.push({ check: "oci-credentials", status: "warn", message: `no credentials for ${repo.host}: neither ${vars} nor a docker config entry, so the push is anonymous` });
  else checks.push(missing(ctx, "oci-credentials", `no credentials for ${repo.host}: neither ${vars} nor a docker config entry`, `Set ${vars}, or docker login ${repo.host}.`));
  const basic = cred ? `Basic ${Buffer.from(`${cred.username}:${cred.password.value}`).toString("base64")}` : null;
  if (basic) ctx.redactor.add(basic.slice(6));
  const ping = await answer(ctx, `${repo.base}/v2/`, { method: "GET", headers: {} });
  const challenge = ping.header("www-authenticate") ?? "";
  if (ping.status === 200) {
    checks.push({ check: "oci-push", status: "unknown", message: `${repo.base} asks for no credentials, so whether it takes a push shows only at the push` });
  } else if (ping.status === 401 && /^basic/i.test(challenge)) {
    if (!basic) return t;
    const again = await answer(ctx, `${repo.base}/v2/`, { method: "GET", headers: { authorization: basic } });
    checks.push(
      again.status === 200
        ? { check: "oci-push", status: "unknown", message: `${repo.base} takes the credentials; a Basic registry does not say whether they may push to ${repo.name} before a push` }
        : { check: "oci-push", status: "fail", message: `${repo.base} refused the credentials (${again.status})`, fix: `Check ${vars}.` },
    );
  } else if (ping.status === 401 && /^bearer/i.test(challenge)) {
    const params = Object.fromEntries([...challenge.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1]!.toLowerCase(), m[2]!]));
    if (!params.realm) {
      checks.push({ check: "oci-push", status: "unknown", message: `${repo.base} sent a Bearer challenge with no realm` });
      return t;
    }
    const u = new URL(params.realm);
    if (params.service) u.searchParams.set("service", params.service);
    // GitLab's registry creates the repository when it hands out a push-scoped token, so a read-only check asks for pull there.
    const createsOnPush = /(^|\.)gitlab\./.test(repo.host);
    u.searchParams.set("scope", `repository:${repo.name}:${createsOnPush ? "pull" : "pull,push"}`);
    const res = await answer(ctx, u.toString(), { method: "GET", headers: basic ? { authorization: basic } : {} });
    const token = (res.json as { token?: unknown; access_token?: unknown } | null)?.token ?? (res.json as { access_token?: unknown } | null)?.access_token;
    if (typeof token === "string") ctx.redactor.add(token);
    if (res.status !== 200 || typeof token !== "string") {
      checks.push({ check: "oci-push", status: basic ? "fail" : "unknown", message: `the token service of ${repo.host} answered ${res.status}${basic ? " to these credentials" : " with no credentials"}${res.text ? `: ${short(res.text)}` : ""}`, ...(basic ? { fix: `Check ${vars}.` } : {}) });
    } else if (createsOnPush) {
      checks.push({ check: "oci-push", status: "unknown", message: `${repo.host} takes the credentials; it creates the repository ${repo.name} when it grants push, so the doctor asked for pull only, and whether the credentials may push shows only at the push` });
    } else {
      const actions = jwtAccess(token, repo.name);
      checks.push(
        actions === null
          ? { check: "oci-push", status: "unknown", message: `${repo.host} handed out a token for ${repo.name}, and its token does not say what it grants; whether it may push shows only at the push${repo.host === "ghcr.io" ? " (with the job's token, the workflow needs packages: write)" : ""}` }
          : actions.includes("push")
            ? { check: "oci-push", status: "ok", message: `${repo.host} grants push on ${repo.name}` }
            : { check: "oci-push", status: "fail", message: `${repo.host} grants ${actions.length > 0 ? actions.join(", ") : "nothing"} on ${repo.name}, not push`, fix: `Give the credentials write access to ${repo.name}.` },
      );
    }
  } else {
    checks.push({ check: "oci-push", status: "unknown", message: `${repo.base}/v2/ answered ${ping.status}, which says nothing about a push` });
  }
  return t;
}

// Forges

/** What a token may do on a GitHub or Forgejo repository, from `GET /repos/{repo}`. */
async function repoAccess(ctx: Ctx, req: { forge: "github" | "forgejo"; api: string; repo: string; token: string; check: string; tokenFrom: string }): Promise<DoctorCheck> {
  const headers = req.forge === "github" ? { authorization: `Bearer ${req.token}`, accept: "application/vnd.github+json" } : { authorization: `token ${req.token}`, accept: "application/json" };
  const res = await answer(ctx, `${req.api}/repos/${req.repo}`, { method: "GET", headers });
  if (res.status === 401) return { check: req.check, status: "fail", message: `${req.api} refused the token in ${req.tokenFrom} (401)`, fix: `Check ${req.tokenFrom}.` };
  if (res.status === 404 || res.status === 403) return { check: req.check, status: "fail", message: `the token in ${req.tokenFrom} can't see ${req.repo} on ${req.api} (${res.status})`, fix: `Give the token access to ${req.repo}, or fix repo in the target.` };
  if (res.status !== 200) return { check: req.check, status: "unknown", message: `${req.api}/repos/${req.repo} answered ${res.status}` };
  const push = (res.json as { permissions?: { push?: unknown } } | null)?.permissions?.push;
  if (push === true) return { check: req.check, status: "ok", message: `the token in ${req.tokenFrom} may write ${req.repo}` };
  // A job's GITHUB_TOKEN is an installation token: the repository API reports no push right for it
  // (absent, or false), whatever the job's permissions grant. The workflow file says what it grants.
  if (ctx.environment.ci === "github" && req.tokenFrom === "GITHUB_TOKEN" && req.forge === "github") return jobTokenAccess(ctx, req);
  if (push === false) return { check: req.check, status: "fail", message: `the token in ${req.tokenFrom} may read ${req.repo} and not write it`, fix: `Give the token write access to ${req.repo}${req.forge === "github" ? " (contents: write)" : ""}.` };
  const scopes = res.header("x-oauth-scopes");
  if (scopes !== null) {
    const list = scopes.split(",").map((s) => s.trim());
    return list.includes("repo") || list.includes("public_repo")
      ? { check: req.check, status: "ok", message: `the token in ${req.tokenFrom} has the ${list.includes("repo") ? "repo" : "public_repo"} scope and sees ${req.repo}` }
      : { check: req.check, status: "fail", message: `the token in ${req.tokenFrom} sees ${req.repo} with scopes ${scopes || "none"}, and writing a release needs repo or public_repo`, fix: "Give the token the repo scope." };
  }
  return {
    check: req.check,
    status: "unknown",
    message: `the token in ${req.tokenFrom} sees ${req.repo}; ${req.api} does not say what this kind of token may write${ctx.environment.ci === "github" && req.tokenFrom === "GITHUB_TOKEN" ? ", and a job token gets contents: write from the workflow's permissions" : ""}`,
  };
}

type ContentsRight = "write" | "read" | "none";

/** The `contents` right the running job's declared `permissions` give its GITHUB_TOKEN, read from the workflow file in the checkout; null when it can't be told. */
function jobContentsPermission(ctx: Ctx): { right: ContentsRight | null; why: string; where: string } {
  const file = ctx.environment.workflow;
  const job = ctx.env.GITHUB_JOB;
  if (!file || !job) return { right: null, where: "the workflow file", why: "GITHUB_WORKFLOW_REF or GITHUB_JOB is not set" };
  const abs = join(ctx.env.GITHUB_WORKSPACE || ctx.cwd, file);
  const where = `${file}, job ${job}`;
  let doc: { permissions?: unknown; jobs?: Record<string, { permissions?: unknown; uses?: unknown }> };
  try {
    doc = parseYAML(readFileSync(abs, "utf-8")) as typeof doc;
  } catch {
    return { right: null, where, why: `${file} is not in the checkout, or does not parse` };
  }
  const j = doc.jobs?.[job];
  if (!j || typeof j !== "object") return { right: null, where, why: `${file} has no job ${job}` };
  // A job's own `permissions` replaces the workflow's whole; with neither, the repository's default decides.
  const declared = j.permissions !== undefined ? j.permissions : doc.permissions;
  if (declared === undefined || declared === null) return { right: null, where, why: "neither the job nor the workflow declares permissions, so the repository's default token permissions apply" };
  if (declared === "write-all") return { right: "write", where, why: "" };
  if (declared === "read-all") return { right: "read", where, why: "" };
  if (typeof declared !== "object") return { right: null, where, why: "its permissions are an expression" };
  const contents = (declared as Record<string, unknown>).contents;
  if (contents === "write") return { right: "write", where, why: "" };
  if (contents === "read") return { right: "read", where, why: "" };
  if (contents === undefined || contents === "none") return { right: "none", where, why: "" };
  return { right: null, where, why: "its contents permission is an expression" };
}

/** What the job's GITHUB_TOKEN may do on the repository: ok or fail from the declared permissions, unknown when they can't be read. Never fail on the API's silence. */
function jobTokenAccess(ctx: Ctx, req: { repo: string; check: string; tokenFrom: string }): DoctorCheck {
  const p = jobContentsPermission(ctx);
  if (p.right === "write") return { check: req.check, status: "ok", message: `the job's ${req.tokenFrom} may write ${req.repo}: ${p.where} declares contents: write` };
  if (ctx.environment.from === "cut" && p.right !== null)
    return { check: req.check, status: "unknown", message: `this is the cut job, whose ${req.tokenFrom} has contents: ${p.right} (${p.where}); the publish job holds the write the forge target needs, so only a run of the publish job can test this` };
  if (p.right === "read" || p.right === "none")
    return { check: req.check, status: "fail", message: `${p.where} declares contents: ${p.right}, so the job's ${req.tokenFrom} may read ${req.repo} and not write it`, fix: "Give the job permissions: contents: write." };
  return { check: req.check, status: "unknown", message: `the job's ${req.tokenFrom} sees ${req.repo}; the API does not report what an Actions token may write, and ${p.why}` };
}

async function checkForge(decl: ForgePublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { forgeApi, forgeTokenEnv } = await import("./publish-forge");
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "forge", name: `forge ${decl.forge} ${decl.repo}`, checks };
  const api = forgeApi(decl, ctx.env);
  if (!api) {
    checks.push({ check: "forge-api", status: "fail", message: "a Forgejo target has no API root: api is not declared and GITHUB_API_URL is not set", fix: "Declare api on the target, such as https://forgejo.example.com/api/v1." });
    return t;
  }
  const names = forgeTokenEnv(decl);
  const token = readCredential(ctx.env, names, ctx.redactor);
  if (!token) {
    checks.push(missing(ctx, "forge-token", `none of ${names.join(", ")} is set`, `Set ${names[0]}${decl.forge === "github" ? "; in GitHub Actions, GITHUB_TOKEN: ${{ github.token }} in the job's env" : ""}.`));
    return t;
  }
  checks.push({ check: "forge-token", status: "ok", message: `the token comes from ${token.from}` });
  if (decl.forge === "gitlab") {
    checks.push(await gitlabAccess(ctx, api, decl.repo, token));
    return t;
  }
  checks.push(await repoAccess(ctx, { forge: decl.forge, api, repo: decl.repo, token: token.value, check: "forge-access", tokenFrom: token.from }));
  return t;
}

/** What a GitLab token may do on a project: its scopes, and its access level there. A job token is not introspectable. */
async function gitlabAccess(ctx: Ctx, api: string, project: string, token: { value: string; from: string }): Promise<DoctorCheck> {
  if (token.from === "CI_JOB_TOKEN") return { check: "forge-access", status: "unknown", message: "the token is the job's CI_JOB_TOKEN, whose rights are the job's and can't be read; GitLab lets it create releases and upload to the generic package registry of its own project" };
  const headers = { "private-token": token.value };
  const self = await answer(ctx, `${api}/personal_access_tokens/self`, { method: "GET", headers });
  if (self.status === 401) return { check: "forge-access", status: "fail", message: `${api} refused the token in ${token.from} (401)`, fix: `Check ${token.from}; it may have expired.` };
  const scopes = (self.json as { scopes?: unknown } | null)?.scopes;
  if (self.status === 200 && Array.isArray(scopes) && !scopes.includes("api")) {
    return { check: "forge-access", status: "fail", message: `the token in ${token.from} has scopes ${scopes.join(", ") || "none"}, and releases and the package registry need api`, fix: "Give the token the api scope." };
  }
  const proj = await answer(ctx, `${api}/projects/${encodeURIComponent(project)}`, { method: "GET", headers });
  if (proj.status === 404 || proj.status === 403) return { check: "forge-access", status: "fail", message: `the token in ${token.from} can't see project ${project} (${proj.status})`, fix: `Give the token's user access to ${project}, or fix repo in the target.` };
  const perms = (proj.json as { permissions?: { project_access?: { access_level?: number } | null; group_access?: { access_level?: number } | null } } | null)?.permissions;
  const level = Math.max(perms?.project_access?.access_level ?? 0, perms?.group_access?.access_level ?? 0);
  if (proj.status === 200 && perms && level >= 30) return { check: "forge-access", status: "ok", message: `the token in ${token.from}${Array.isArray(scopes) ? " has the api scope and" : ""} is Developer or above on ${project}` };
  if (proj.status === 200 && perms && level > 0) return { check: "forge-access", status: "fail", message: `the token in ${token.from} has access level ${level} on ${project}, and creating a release needs Developer (30)`, fix: `Raise the token's role on ${project} to Developer.` };
  return { check: "forge-access", status: "unknown", message: `${api} did not say what the token in ${token.from} may do on ${project} (${proj.status})` };
}

async function checkHomebrew(decl: HomebrewPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { HOMEBREW_TOKEN_ENV } = await import("./publish-homebrew");
  const { githubApi } = await import("./publish-github");
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "homebrew", name: `homebrew ${decl.tap}`, checks };
  if (decl.sshKeyEnv) {
    const key = readCredential(ctx.env, [decl.sshKeyEnv], ctx.redactor);
    if (!key) checks.push(missing(ctx, "homebrew-credentials", `${decl.sshKeyEnv} is not set`, `Set ${decl.sshKeyEnv} to a deploy key of ${decl.tap} with write access.`));
    else checks.push({ check: "homebrew-access", status: "unknown", message: `the SSH key in ${decl.sshKeyEnv} is set; whether it is a deploy key with write access shows only when it pushes` });
    return t;
  }
  const name = decl.tokenEnv ?? HOMEBREW_TOKEN_ENV;
  const token = readCredential(ctx.env, [name], ctx.redactor);
  if (!token) {
    checks.push(missing(ctx, "homebrew-credentials", `${name} is not set`, `Set ${name} to a token that may push to ${decl.tap}.`));
    return t;
  }
  checks.push(await repoAccess(ctx, { forge: "github", api: githubApi(decl.api, ctx.env), repo: decl.tap, token: token.value, check: "homebrew-access", tokenFrom: token.from }));
  return t;
}

/**
 * An index target (#5158): the token is set, and may do what the target's
 * mode needs. `commit`: write the repository. `pull-request`: read the
 * index, push a branch to the fork (or make the fork), and open a pull
 * request, read from the fork's `permissions.push` and a classic token's
 * scopes. A fine-grained or app token's rights on a repository its owner
 * does not own are not shown.
 */
/**
 * A helm target (#5233): the registry's credentials as the oci target's
 * checks read them, for the repository the charts go under, and the token
 * that pushes the index and whether it sees the repository.
 */
async function checkHelm(decl: HelmPublishDeclaration, ctx: Ctx): Promise<DoctorTarget[]> {
  const out: DoctorTarget[] = [];
  if (decl.oci) {
    const oci = await checkOci({ type: "oci", image: "", repository: decl.oci.repository, ...(decl.oci.usernameEnv ? { usernameEnv: decl.oci.usernameEnv } : {}), ...(decl.oci.passwordEnv ? { passwordEnv: decl.oci.passwordEnv } : {}) }, ctx);
    out.push({ ...oci, kind: "helm", name: `helm oci ${decl.oci.repository}` });
  }
  if (decl.index) {
    const checks: DoctorCheck[] = [];
    const tokenEnv = decl.index.tokenEnv ?? "GITHUB_TOKEN";
    const branch = decl.index.branch ?? "gh-pages";
    out.push({ kind: "helm", name: `helm index ${decl.index.repo}@${branch}`, checks });
    const token = readCredential(ctx.env, [tokenEnv], ctx.redactor);
    if (!token) checks.push(missing(ctx, "helm-index-credentials", `${tokenEnv} is not set`, `Set ${tokenEnv} to a token that may push to ${branch} of ${decl.index.repo}.`));
    else {
      const { githubApi } = await import("./publish-github");
      checks.push(await repoAccess(ctx, { forge: "github", api: githubApi(decl.index.api, ctx.env), repo: decl.index.repo, token: token.value, check: "helm-index-access", tokenFrom: token.from }));
    }
  }
  return out;
}

async function checkIndex(decl: IndexPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { indexSettings } = await import("./publish-index");
  const { githubApi } = await import("./publish-github");
  const checks: DoctorCheck[] = [];
  let s: ReturnType<typeof indexSettings>;
  try {
    s = indexSettings(decl);
  } catch (err) {
    const e = err as { message?: string; fix?: string };
    return { kind: "index", name: `index ${decl.name}`, checks: [{ check: "index-config", status: "fail", message: e.message ?? String(err), ...(e.fix ? { fix: e.fix } : {}) }] };
  }
  const t: DoctorTarget = { kind: "index", name: `index ${s.name} in ${s.repo}${s.mode === "pull-request" ? " (pull request)" : ""}`, checks };
  if (s.sshKeyEnv) {
    const key = readCredential(ctx.env, [s.sshKeyEnv], ctx.redactor);
    if (!key) checks.push(missing(ctx, "index-credentials", `${s.sshKeyEnv} is not set`, `Set ${s.sshKeyEnv} to a deploy key of ${s.repo} with write access.`));
    else checks.push({ check: "index-access", status: "unknown", message: `the SSH key in ${s.sshKeyEnv} is set; whether it is a deploy key with write access shows only when it pushes` });
    return t;
  }
  const token = readCredential(ctx.env, [s.tokenEnv], ctx.redactor);
  if (!token) {
    checks.push(
      missing(
        ctx,
        "index-credentials",
        `${s.tokenEnv} is not set`,
        s.mode === "commit" ? `Set ${s.tokenEnv} to a token that may push to ${s.repo}.` : `Set ${s.tokenEnv} to a classic token with public_repo, which may fork ${s.repo}, push to the fork and open a pull request.`,
      ),
    );
    return t;
  }
  const api = githubApi(decl.api, ctx.env);
  if (s.mode === "commit") {
    checks.push(await repoAccess(ctx, { forge: "github", api, repo: s.repo, token: token.value, check: "index-access", tokenFrom: token.from }));
    return t;
  }
  const headers = { authorization: `Bearer ${token.value}`, accept: "application/vnd.github+json" };
  const up = await answer(ctx, `${api}/repos/${s.repo}`, { method: "GET", headers });
  if (up.status === 401) {
    checks.push({ check: "index-upstream", status: "fail", message: `${api} refused the token in ${token.from} (401)`, fix: `Check ${token.from}; it may have expired.` });
    return t;
  }
  if (up.status !== 200) {
    checks.push({ check: "index-upstream", status: "fail", message: `the token in ${token.from} can't see ${s.repo} on ${api} (${up.status})`, fix: `Fix repo in the target, or give the token access to ${s.repo}.` });
    return t;
  }
  checks.push({ check: "index-upstream", status: "ok", message: `the token in ${token.from} sees ${s.repo}` });
  const scopes = up.header("x-oauth-scopes");
  const list = scopes === null ? null : scopes.split(",").map((x) => x.trim()).filter(Boolean);
  const classic = list !== null && (list.includes("repo") || list.includes("public_repo"));
  const fork = s.fork ?? null;
  if (fork !== null) {
    checks.push(await repoAccess(ctx, { forge: "github", api, repo: fork, token: token.value, check: "index-fork", tokenFrom: token.from }));
  } else {
    const me = await answer(ctx, `${api}/user`, { method: "GET", headers });
    const login = (me.json as { login?: unknown } | null)?.login;
    if (me.status !== 200 || typeof login !== "string") {
      checks.push({ check: "index-fork", status: "unknown", message: `${api}/user did not name the token's user (${me.status}), so its fork of ${s.repo} can't be found; the publish asks GitHub for it` });
    } else {
      const repoName = s.repo.split("/")[1]!;
      const theirs = await answer(ctx, `${api}/repos/${login}/${repoName}`, { method: "GET", headers });
      const body = theirs.json as { fork?: unknown; permissions?: { push?: unknown } } | null;
      if (theirs.status === 200 && body?.fork === true && body.permissions?.push !== false) {
        checks.push({ check: "index-fork", status: "ok", message: `${login}/${repoName} is ${login}'s fork of ${s.repo}, and the token may push its branch there` });
      } else if (theirs.status === 200 && body?.fork !== true) {
        checks.push({ check: "index-fork", status: "warn", message: `${login}/${repoName} is a repository of ${login} that is not a fork, so GitHub names the fork it makes otherwise`, fix: `Fork ${s.repo} and set fork in the target to it.` });
      } else if (classic) {
        checks.push({ check: "index-fork", status: "ok", message: `${login} has no fork of ${s.repo}; the publish makes one, which the token's ${list!.includes("repo") ? "repo" : "public_repo"} scope allows` });
      } else if (list !== null) {
        checks.push({ check: "index-fork", status: "fail", message: `${login} has no fork of ${s.repo}, and the token in ${token.from} has scopes ${scopes || "none"}, which can't make one`, fix: "Give the token the public_repo scope, or fork the index and set fork in the target." });
      } else {
        checks.push({ check: "index-fork", status: "unknown", message: `${login} has no fork of ${s.repo}; whether this kind of token may make one shows only when the publish asks` });
      }
    }
  }
  checks.push(
    classic
      ? { check: "index-pull-request", status: "ok", message: `the token in ${token.from} has the ${list!.includes("repo") ? "repo" : "public_repo"} scope, which may open a pull request on ${s.repo}` }
      : list !== null
        ? { check: "index-pull-request", status: "fail", message: `the token in ${token.from} has scopes ${scopes || "none"}, and opening a pull request on ${s.repo} needs public_repo or repo`, fix: "Give the token the public_repo scope." }
        : {
            check: "index-pull-request",
            status: "unknown",
            message: `GitHub does not say what this kind of token may do on ${s.repo}, which its owner may not own; opening the pull request shows whether it can`,
          },
  );
  return t;
}

async function checkTauri(decl: TauriUpdaterPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { githubApi } = await import("./publish-github");
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "tauri-updater", name: `tauri-updater ${decl.repo}`, checks };
  const name = decl.tokenEnv ?? "GITHUB_TOKEN";
  const token = readCredential(ctx.env, [name], ctx.redactor);
  if (!token) {
    checks.push(missing(ctx, "tauri-token", `${name} is not set`, `Set ${name}.`));
    return t;
  }
  checks.push(await repoAccess(ctx, { forge: "github", api: githubApi(decl.api, ctx.env), repo: decl.repo, token: token.value, check: "tauri-access", tokenFrom: token.from }));
  return t;
}

// MCP Registry

/**
 * The `server.json` is read and its name checked against the namespace the
 * auth can claim, the registry is asked whether it serves and holds the
 * server, and under GitHub OIDC in CI the exchange for a registry token is
 * made, which proves the registry takes this run for the name's owner. The
 * version is not checked: the cut stamps the label into the file.
 */
async function checkMcpRegistry(decl: McpRegistryPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { MCP_REGISTRY, MCP_GITHUB_TOKEN_ENV, MCP_REGISTRY_TOKEN_ENV, mcpRegistryAudience } = await import("./publish-mcp-registry");
  const registry = (decl.registry ?? MCP_REGISTRY).replace(/\/+$/, "");
  const path = decl.server ?? "server.json";
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "mcp-registry", name: `mcp-registry ${path}`, checks };
  const abs = isAbsolute(path) ? path : resolve(ctx.cwd, path);
  if (!existsSync(abs)) {
    checks.push({ check: "mcp-registry-server", status: "fail", message: `${path} does not exist in ${ctx.cwd}`, fix: "Add the server.json, with the name and the packages it publishes." });
    return t;
  }
  let name: string;
  try {
    const m = JSON.parse(readFileSync(abs, "utf-8")) as { name?: unknown };
    if (typeof m.name !== "string" || !m.name) throw new Error("it has no name");
    name = m.name;
  } catch (err) {
    checks.push({ check: "mcp-registry-server", status: "fail", message: `${path} is not a server.json: ${err instanceof Error ? err.message : String(err)}`, fix: "Fix the file." });
    return t;
  }
  t.name = `mcp-registry ${name}`;
  const auth = decl.auth ?? "github-oidc";
  const owner = ctx.environment.repository?.split("/")[0]?.toLowerCase() ?? null;
  const namespace = /^io\.github\.([^/]+)\//i.exec(name)?.[1]?.toLowerCase() ?? null;
  if (auth === "github-oidc" && namespace === null) {
    checks.push({ check: "mcp-registry-namespace", status: "fail", message: `${name} is not under io.github.<owner>/, the only namespace a GitHub OIDC login can claim`, fix: `Name the server io.github.${owner ?? "<owner>"}/<name>, or publish with registry-token after a DNS or HTTP login.` });
  } else if (auth === "github-oidc" && owner !== null && namespace !== owner) {
    checks.push({ check: "mcp-registry-namespace", status: "fail", message: `${name} is under io.github.${namespace}/, and this repository's owner is ${owner}`, fix: `Name the server io.github.${owner}/<name>.` });
  } else {
    checks.push({ check: "mcp-registry-namespace", status: "ok", message: `${name} is a namespace the ${auth} login can claim` });
  }
  const held = await answer(ctx, `${registry}/v0.1/servers/${encodeURIComponent(name)}/versions`, { method: "GET", headers: {} });
  checks.push(
    held.status === 200
      ? { check: "mcp-registry-server-listed", status: "ok", message: `${name} is on ${registry}` }
      : held.status === 404
        ? { check: "mcp-registry-server-listed", status: "ok", message: `${name} is not on ${registry} yet; the first publish adds it` }
        : { check: "mcp-registry-server-listed", status: "unknown", message: `${registry} answered ${held.status} for ${name}'s versions` },
  );
  if (auth !== "github-oidc") {
    const names = [decl.tokenEnv ?? (auth === "github-token" ? MCP_GITHUB_TOKEN_ENV : MCP_REGISTRY_TOKEN_ENV)];
    const token = readCredential(ctx.env, names, ctx.redactor);
    if (!token) {
      checks.push(missing(ctx, "mcp-registry-token", `${names[0]} is not set`, `Set ${names[0]}.`));
    } else if (auth === "github-token") {
      const ex = await answer(ctx, `${registry}/v0.1/auth/github-at`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ github_token: token.value }) });
      const value = (ex.json as { registry_token?: unknown } | null)?.registry_token;
      if (typeof value === "string") ctx.redactor.add(value);
      checks.push(ex.status === 200 && typeof value === "string" ? { check: "mcp-registry-auth", status: "ok", message: `the registry takes the token from ${token.from}` } : { check: "mcp-registry-auth", status: "fail", message: `the registry gave no token for the one in ${token.from} (${ex.status}${ex.text ? `: ${short(ex.text)}` : ""})`, fix: "Check the GitHub token, and that its owner may publish the server's namespace." });
    } else {
      checks.push({ check: "mcp-registry-auth", status: "unknown", message: `the token in ${token.from} is set; a registry token is checked only when it publishes` });
    }
    return t;
  }
  if (!ctx.environment.ci) {
    checks.push({ check: "mcp-registry-auth", status: "unknown", message: `whether the registry takes this workflow as the owner of ${name} can only be tested by ${onlyTheWorkflow(ctx)}, with its OIDC token` });
    return t;
  }
  const audience = mcpRegistryAudience(registry);
  // The target reads only GitHub Actions' token service, so no variable stands in for it.
  const tok = await idToken(ctx, audience, "");
  if ("none" in tok) {
    checks.push(noIdToken(ctx, "mcp-registry-auth", ctx.environment.ci === "github" ? tok.none : "this publish gets its OIDC token from GitHub Actions, and this run is not one", "Give the job permissions: id-token: write."));
    return t;
  }
  const ex = await answer(ctx, `${registry}/v0.1/auth/github-oidc`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ oidc_token: tok.token }) });
  const value = (ex.json as { registry_token?: unknown } | null)?.registry_token;
  if (typeof value === "string") ctx.redactor.add(value);
  checks.push(
    ex.status === 200 && typeof value === "string"
      ? { check: "mcp-registry-auth", status: "ok", message: `the registry takes this run's GitHub OIDC token` }
      : { check: "mcp-registry-auth", status: "fail", message: `the registry gave no token for this run's OIDC token (${ex.status}${ex.text ? `: ${short(ex.text)}` : ""})`, fix: "Publish from a GitHub Actions job with id-token: write." },
  );
  return t;
}

// Marketplaces

/** The extension's publisher and name: from the `.vsix` when it is built, else from the member's package.json. */
async function extensionIdentity(decl: MarketplacePublishDeclaration, ctx: Ctx): Promise<{ publisher: string; name: string; from: string } | null> {
  const abs = isAbsolute(decl.vsix) ? decl.vsix : resolve(ctx.cwd, decl.vsix);
  if (existsSync(abs)) {
    const { vsixIdentity } = await import("./publish-marketplace");
    try {
      const id = vsixIdentity(readFileSync(abs), decl.vsix);
      return { publisher: id.publisher, name: id.name, from: decl.vsix };
    } catch {
      return null;
    }
  }
  const pkg = join(ctx.cwd, "package.json");
  if (!existsSync(pkg)) return null;
  try {
    const m = JSON.parse(readFileSync(pkg, "utf-8")) as { publisher?: unknown; name?: unknown };
    return typeof m.publisher === "string" && typeof m.name === "string" ? { publisher: m.publisher, name: m.name, from: "package.json" } : null;
  } catch {
    return null;
  }
}

async function checkMarketplace(decl: MarketplacePublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { OPEN_VSX_REGISTRY, VSCODE_GALLERY, OVSX_ID_TOKEN_ENV, marketplaceTokenEnv } = await import("./publish-marketplace");
  const label = decl.marketplace === "vscode" ? "the VS Code Marketplace" : "Open VSX";
  const registry = (decl.registry ?? (decl.marketplace === "vscode" ? VSCODE_GALLERY : OPEN_VSX_REGISTRY)).replace(/\/+$/, "");
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "marketplace", name: `marketplace ${decl.marketplace}`, checks };
  const id = await extensionIdentity(decl, ctx);
  if (!id) {
    checks.push({ check: "marketplace-identity", status: "unknown", message: `${decl.vsix} is not built, and the member's package.json names no publisher and name, so the extension can't be looked up` });
    return t;
  }
  t.name = `marketplace ${decl.marketplace} ${id.publisher}.${id.name}`;
  const auth = decl.auth ?? "token";
  if (decl.marketplace === "openvsx") {
    const ns = await answer(ctx, `${registry}/api/${encodeURIComponent(id.publisher)}`, { method: "GET", headers: {} });
    checks.push(
      ns.status === 200
        ? { check: "marketplace-namespace", status: "ok", message: `the namespace ${id.publisher} is on ${registry}` }
        : ns.status === 404
          ? { check: "marketplace-namespace", status: "fail", message: `${registry} has no namespace ${id.publisher}`, fix: `Create it: ovsx create-namespace ${id.publisher}.` }
          : { check: "marketplace-namespace", status: "unknown", message: `${registry}/api/${id.publisher} answered ${ns.status}` },
    );
    if (auth === "trusted-publishing") {
      if (!ctx.environment.ci && !ctx.env[OVSX_ID_TOKEN_ENV]) {
        checks.push({ check: "marketplace-trusted-publisher", status: "unknown", message: `whether Open VSX takes this workflow as a trusted publisher of ${id.publisher}.${id.name} can only be tested by ${onlyTheWorkflow(ctx)}, with its OIDC token` });
        return t;
      }
      const tok = await idToken(ctx, registry, OVSX_ID_TOKEN_ENV);
      if ("none" in tok) {
        checks.push(noIdToken(ctx, "marketplace-trusted-publisher", tok.none, `Give the job permissions: id-token: write, or put an ID token in ${OVSX_ID_TOKEN_ENV}.`));
        return t;
      }
      const ex = await answer(ctx, `${registry}/api/-/trusted-publishing/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ namespace: id.publisher, extension: id.name, token: tok.token }) });
      const value = (ex.json as { value?: unknown } | null)?.value;
      if (typeof value === "string") ctx.redactor.add(value);
      checks.push(
        ex.status >= 200 && ex.status < 300 && typeof value === "string"
          ? { check: "marketplace-trusted-publisher", status: "ok", message: `Open VSX takes this workflow as a trusted publisher of ${id.publisher}.${id.name}` }
          : { check: "marketplace-trusted-publisher", status: "fail", message: `Open VSX gave no trusted-publishing token for ${id.publisher}.${id.name} (${ex.status}${ex.text ? `: ${short(ex.text)}` : ""})`, fix: `Register this workflow at ${registry}/user-settings/trusted-publishers.` },
      );
      return t;
    }
    const names = marketplaceTokenEnv(decl);
    const token = readCredential(ctx.env, names, ctx.redactor);
    checks.push(token ? { check: "marketplace-token", status: "unknown", message: `the token in ${token.from} is set; Open VSX has no read-only check of a token, so whether it may publish to ${id.publisher} shows at the upload` } : missing(ctx, "marketplace-token", `${names[0]} is not set`, `Set ${names[0]} to an Open VSX access token.`));
    return t;
  }
  // The VS Code Marketplace: vsce verify-pat asks the marketplace for the identity's role on the publisher and changes nothing.
  let env: NodeJS.ProcessEnv = { ...ctx.env };
  let args = ["verify-pat", id.publisher];
  if (auth === "azure-credential") {
    delete env.VSCE_PAT;
    args = [...args, "--azure-credential"];
  } else {
    const names = marketplaceTokenEnv(decl);
    const token = readCredential(ctx.env, names, ctx.redactor);
    if (!token) {
      checks.push(missing(ctx, "marketplace-token", `${names[0]} is not set`, `Set ${names[0]} to a personal access token with the Marketplace (Manage) scope.`));
      return t;
    }
    env = { ...env, VSCE_PAT: token.value };
  }
  const r = await ctx.run(ctx.vsce, args, { cwd: ctx.cwd, env }).catch((err: unknown) => ({ code: 127, stdout: "", stderr: err instanceof Error ? err.message : String(err) }));
  const said = short((r.stderr || r.stdout).trim().split("\n").at(-1) ?? "");
  checks.push(
    r.code === 0
      ? { check: "marketplace-access", status: "ok", message: `${label} takes the ${auth === "azure-credential" ? "Entra identity" : "token"} for publisher ${id.publisher}` }
      : r.code === 127
        ? { check: "marketplace-access", status: ctx.environment.ci ? "fail" : "unknown", message: `vsce could not be run, so the ${auth === "azure-credential" ? "identity" : "token"} was not checked: ${said}`, fix: "npm install -g @vscode/vsce" }
        : { check: "marketplace-access", status: "fail", message: `vsce verify-pat refused publisher ${id.publisher}: ${said}`, fix: auth === "azure-credential" ? `Add the job's Entra identity to the publisher ${id.publisher} as a member.` : `Give the token the Marketplace (Manage) scope for ${id.publisher}.` },
  );
  return t;
}

// Python and Rust registries (#5167)

async function checkPypi(decl: PypiPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { PYPI_ID_TOKEN_ENV, normalizeProjectName, pypiAuth, pypiIndex, pypiProjectName, pypiTokenEnv } = await import("./publish-pypi");
  const index = pypiIndex(decl);
  const checks: DoctorCheck[] = [];
  const name = pypiProjectName(ctx.cwd, decl.files);
  const t: DoctorTarget = { kind: "pypi", name: `pypi ${index.label}${name ? ` ${name}` : ""}`, checks };
  let exists: boolean | null = null;
  if (!name) {
    checks.push({ check: "pypi-project", status: "unknown", message: "no distribution is built and pyproject.toml names no [project] name, so the project can't be looked up" });
  } else {
    const res = await answer(ctx, `${index.simple}${normalizeProjectName(name)}/`, { method: "GET", headers: { accept: "application/vnd.pypi.simple.v1+json" } });
    exists = res.status === 200 ? true : res.status === 404 ? false : null;
    checks.push(
      exists === true
        ? { check: "pypi-project", status: "ok", message: `${index.label} has the project ${name}` }
        : exists === false
          ? { check: "pypi-project", status: "warn", message: `${index.label} has no project ${name} yet; the first upload creates it`, fix: index.site ? `For trusted publishing, add a pending publisher for ${name} at ${index.site}/manage/account/publishing/.` : undefined }
          : { check: "pypi-project", status: "unknown", message: `${index.simple}${normalizeProjectName(name)}/ answered ${res.status}` },
    );
  }
  const auth = pypiAuth(decl, ctx.env);
  if (auth === "token") {
    const tokenName = pypiTokenEnv(decl);
    const token = readCredential(ctx.env, [tokenName], ctx.redactor);
    checks.push(
      token
        ? { check: "pypi-token", status: "unknown", message: `the token in ${tokenName} is set; ${index.label} has no read-only check of a token, so whether it may upload shows at the upload` }
        : tokenMissing(ctx, "pypi-token", `${tokenName} is not set${index.site ? " and there is no OIDC ID token for trusted publishing" : ""}`, `Set ${tokenName} to an API token for the project${index.site ? ", or publish with trusted publishing from a CI job with an OIDC ID token" : ""}.`, decl.auth === undefined && index.site !== null),
    );
    return t;
  }
  if (!ctx.environment.ci && !ctx.env[PYPI_ID_TOKEN_ENV]) {
    checks.push({ check: "pypi-trusted-publisher", status: "unknown", message: `whether ${index.label} takes this workflow as a trusted publisher can only be tested by ${onlyTheWorkflow(ctx)}, with its OIDC token` });
    return t;
  }
  const aud = await answer(ctx, `${index.site}/_/oidc/audience`, { method: "GET", headers: { accept: "application/json" } });
  const audience = (aud.json as { audience?: unknown } | null)?.audience;
  if (typeof audience !== "string") {
    checks.push({ check: "pypi-trusted-publisher", status: "fail", message: `${index.site}/_/oidc/audience answered ${aud.status}, so trusted publishing can't start` });
    return t;
  }
  const tok = await idToken(ctx, audience, PYPI_ID_TOKEN_ENV);
  if ("none" in tok) {
    checks.push(noIdToken(ctx, "pypi-trusted-publisher", tok.none, `Give the job permissions: id-token: write, or declare ${PYPI_ID_TOKEN_ENV} under the GitLab job's id_tokens with the audience ${audience}.`));
    return t;
  }
  const ex = await answer(ctx, `${index.site}/_/oidc/mint-token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: tok.token }) });
  const value = (ex.json as { token?: unknown } | null)?.token;
  if (typeof value === "string") ctx.redactor.add(value);
  checks.push(
    ex.status >= 200 && ex.status < 300 && typeof value === "string"
      ? { check: "pypi-trusted-publisher", status: "ok", message: `${index.label} takes this workflow as a trusted publisher` }
      : { check: "pypi-trusted-publisher", status: "fail", message: `${index.label} gave no upload token for this run (${ex.status}${ex.text ? `: ${short(ex.text)}` : ""})`, fix: `Register this workflow as a trusted publisher${name ? ` of ${name}` : ""} at ${index.site}/manage/account/publishing/.` },
  );
  return t;
}

// Maven Central, NuGet and RubyGems (#5232)

/** The files with `ext` the build already wrote at the paths `entries` names; `artifact:` entries are the cut's, so none yet. */
function builtFiles(cwd: string, entries: readonly string[], ext: string): Array<{ path: string; abs: string }> {
  const out: Array<{ path: string; abs: string }> = [];
  for (const e of entries) {
    if (e.startsWith("artifact:")) continue;
    const abs = resolve(cwd, e);
    if (!existsSync(abs)) continue;
    if (statSync(abs).isDirectory()) for (const f of readdirSync(abs).filter((n) => n.endsWith(ext)).sort()) out.push({ path: join(e, f), abs: join(abs, f) });
    else out.push({ path: e, abs });
  }
  return out;
}

async function checkMaven(decl: MavenPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { CENTRAL_PORTAL, MAVEN_CENTRAL_REPOSITORY, mavenPasswordEnv, mavenUsernameEnv, readMavenBundle } = await import("./publish-maven");
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "maven", name: `maven ${decl.bundle}`, checks };
  if (decl.bundle.startsWith("artifact:") || !existsSync(resolve(ctx.cwd, decl.bundle))) {
    checks.push({ check: "maven-bundle", status: "unknown", message: `${decl.bundle} is not built yet; the publish reads its components and their signatures` });
  } else {
    try {
      const b = readMavenBundle({ cwd: ctx.cwd, release: { artifactDigests: [] } as unknown as import("./release-store").Release }, decl.bundle);
      t.name = `maven ${b.components.map((c) => `${c.groupId}:${c.artifactId}`).join(", ")}`;
      checks.push({ check: "maven-bundle", status: "ok", message: `holds ${b.components.map((c) => `${c.groupId}:${c.artifactId}:${c.version}`).join(", ")}, each file signed` });
      const repository = (decl.repository ?? MAVEN_CENTRAL_REPOSITORY).replace(/\/*$/, "/");
      const there: string[] = [];
      for (const c of b.components) {
        const res = await answer(ctx, `${repository}${c.groupId.split(".").join("/")}/${c.artifactId}/${c.version}/${c.artifactId}-${c.version}.pom`, { method: "GET", headers: {} });
        if (res.status === 200) there.push(`${c.groupId}:${c.artifactId}:${c.version}`);
      }
      if (there.length > 0) checks.push({ check: "maven-versions", status: "warn", message: `the repository already serves ${there.join(", ")}; Maven Central takes no version twice` });
    } catch (err) {
      checks.push({ check: "maven-bundle", status: "fail", message: err instanceof Error ? err.message : String(err), ...((err as { fix?: string }).fix ? { fix: (err as { fix?: string }).fix } : {}) });
    }
  }
  const user = mavenUsernameEnv(decl);
  const pass = mavenPasswordEnv(decl);
  const set = Boolean(readCredential(ctx.env, [user], ctx.redactor)) && Boolean(readCredential(ctx.env, [pass], ctx.redactor));
  checks.push(
    set
      ? { check: "maven-token", status: "unknown", message: `the user token in ${user} and ${pass} is set; whether the Central Portal takes it, and for which namespace, shows at the stage's upload` }
      : missing(ctx, "maven-token", `${user} and ${pass} are not both set`, `Generate a user token at ${CENTRAL_PORTAL}/account and set ${user} and ${pass}.`),
  );
  return t;
}

async function checkNuget(decl: NugetPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { NUGET_AUDIENCE, NUGET_ID_TOKEN_ENV, NUGET_ORG, nugetAuth, nugetFeed, nugetTokenEnv, nugetUserEnv, readNupkg } = await import("./publish-nuget");
  const feed = nugetFeed(decl);
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "nuget", name: `nuget ${feed.label}`, checks };
  const ids: string[] = [];
  for (const f of builtFiles(ctx.cwd, decl.packages, ".nupkg")) {
    try {
      ids.push(readNupkg(f.path, f.abs).id);
    } catch (err) {
      checks.push({ check: "nuget-package", status: "fail", message: err instanceof Error ? err.message : String(err) });
    }
  }
  if (ids.length === 0) checks.push({ check: "nuget-package", status: "unknown", message: "no package is built yet, so the ids can't be looked up" });
  else t.name = `nuget ${feed.label} ${[...new Set(ids)].join(", ")}`;
  for (const id of new Set(ids)) {
    const res = await answer(ctx, `${feed.flat}${id.toLowerCase()}/index.json`, { method: "GET", headers: { accept: "application/json" } });
    checks.push(
      res.status === 200
        ? { check: "nuget-package", status: "ok", message: `${feed.label} has the package ${id}` }
        : res.status === 404
          ? { check: "nuget-package", status: "warn", message: `${feed.label} has no package ${id} yet; the first push creates it`, fix: feed.nugetOrg ? "The key's or the trusted publishing policy's scope must allow pushing new packages." : undefined }
          : { check: "nuget-package", status: "unknown", message: `${feed.flat}${id.toLowerCase()}/index.json answered ${res.status}` },
    );
  }
  const auth = nugetAuth(decl, ctx.env);
  if (auth === "token") {
    const tokenName = nugetTokenEnv(decl);
    checks.push(
      readCredential(ctx.env, [tokenName], ctx.redactor)
        ? { check: "nuget-token", status: "unknown", message: `the API key in ${tokenName} is set; ${feed.label} has no read-only check of a key, so whether it may push shows at the push` }
        : tokenMissing(ctx, "nuget-token", `${tokenName} is not set${feed.nugetOrg ? " and there is no OIDC ID token for trusted publishing" : ""}`, `Set ${tokenName} to an API key that may push the packages${feed.nugetOrg ? ", or publish with trusted publishing from a CI job with an OIDC ID token" : ""}.`, decl.auth === undefined && Boolean(feed.nugetOrg)),
    );
    return t;
  }
  const userName = nugetUserEnv(decl);
  const user = readCredential(ctx.env, [userName], ctx.redactor);
  if (!user) {
    checks.push(missing(ctx, "nuget-trusted-publisher", `${userName} is not set, and trusted publishing names the nuget.org user whose policy trusts the workflow`, `Set ${userName} to that user's profile name.`));
    return t;
  }
  if (!ctx.environment.ci && !ctx.env[NUGET_ID_TOKEN_ENV]) {
    checks.push({ check: "nuget-trusted-publisher", status: "unknown", message: `whether nuget.org takes this workflow as a trusted publisher can only be tested by ${onlyTheWorkflow(ctx)}, with its OIDC token` });
    return t;
  }
  const tok = await idToken(ctx, NUGET_AUDIENCE, NUGET_ID_TOKEN_ENV);
  if ("none" in tok) {
    checks.push(noIdToken(ctx, "nuget-trusted-publisher", tok.none, `Give the job permissions: id-token: write, or declare ${NUGET_ID_TOKEN_ENV} under the GitLab job's id_tokens with aud: ${NUGET_AUDIENCE}.`));
    return t;
  }
  const ex = await answer(ctx, NUGET_ORG.token, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${tok.token}` }, body: JSON.stringify({ username: user.value, tokenType: "ApiKey" }) });
  const value = (ex.json as { apiKey?: unknown } | null)?.apiKey;
  if (typeof value === "string") ctx.redactor.add(value);
  checks.push(
    ex.status === 200 && typeof value === "string"
      ? { check: "nuget-trusted-publisher", status: "ok", message: "nuget.org takes this workflow as a trusted publisher" }
      : { check: "nuget-trusted-publisher", status: "fail", message: `nuget.org gave no API key for this run (${ex.status}${ex.text ? `: ${short(ex.text)}` : ""})`, fix: `Add a trusted publishing policy on nuget.org for this repository and workflow file, created by the user in ${userName}.` },
  );
  return t;
}

async function checkRubygems(decl: RubygemsPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { RUBYGEMS_AUDIENCE, RUBYGEMS_ID_TOKEN_ENV, readGem, rubygemsAuth, rubygemsHost, rubygemsTokenEnv } = await import("./publish-rubygems");
  const host = rubygemsHost(decl);
  const label = decl.host ? new URL(host).host : "RubyGems.org";
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "rubygems", name: `rubygems ${label}`, checks };
  const names = new Set<string>();
  for (const f of builtFiles(ctx.cwd, decl.gems, ".gem")) {
    try {
      names.add(readGem(f.path, f.abs).name);
    } catch (err) {
      checks.push({ check: "rubygems-gem", status: "fail", message: err instanceof Error ? err.message : String(err) });
    }
  }
  if (names.size === 0) {
    for (const spec of readdirSync(ctx.cwd).filter((n) => n.endsWith(".gemspec"))) {
      const m = /\.name\s*=\s*["']([^"']+)["']/.exec(readFileSync(join(ctx.cwd, spec), "utf-8"));
      names.add(m ? m[1]! : spec.slice(0, -".gemspec".length));
    }
  }
  if (names.size === 0) checks.push({ check: "rubygems-gem", status: "unknown", message: "no gem is built and there is no .gemspec here, so the gem can't be looked up" });
  else t.name = `rubygems ${label} ${[...names].join(", ")}`;
  for (const name of names) {
    const res = await answer(ctx, `${host}/api/v1/versions/${encodeURIComponent(name)}.json`, { method: "GET", headers: { accept: "application/json" } });
    checks.push(
      res.status === 200
        ? { check: "rubygems-gem", status: "ok", message: `${label} has the gem ${name}` }
        : res.status === 404
          ? { check: "rubygems-gem", status: "warn", message: `${label} has no gem ${name} yet; the first push creates it`, fix: decl.host ? undefined : `For trusted publishing, add a pending trusted publisher for ${name} on RubyGems.org.` }
          : { check: "rubygems-gem", status: "unknown", message: `${host}/api/v1/versions/${name}.json answered ${res.status}` },
    );
  }
  const auth = rubygemsAuth(decl, ctx.env);
  if (auth === "token") {
    const tokenName = rubygemsTokenEnv(decl);
    checks.push(
      readCredential(ctx.env, [tokenName], ctx.redactor)
        ? { check: "rubygems-token", status: "unknown", message: `the API key in ${tokenName} is set; ${label} has no read-only check of a key, so whether it may push shows at the push` }
        : tokenMissing(ctx, "rubygems-token", `${tokenName} is not set${decl.host ? "" : " and there is no OIDC ID token for trusted publishing"}`, `Set ${tokenName} to an API key with the push scope${decl.host ? "" : ", or publish with trusted publishing from a GitHub Actions job with id-token: write"}.`, decl.auth === undefined && !decl.host),
    );
    return t;
  }
  if (!ctx.environment.ci && !ctx.env[RUBYGEMS_ID_TOKEN_ENV]) {
    checks.push({ check: "rubygems-trusted-publisher", status: "unknown", message: `whether RubyGems.org takes this workflow as a trusted publisher can only be tested by ${onlyTheWorkflow(ctx)}, with its OIDC token` });
    return t;
  }
  const tok = await idToken(ctx, RUBYGEMS_AUDIENCE, RUBYGEMS_ID_TOKEN_ENV);
  if ("none" in tok) {
    checks.push(noIdToken(ctx, "rubygems-trusted-publisher", tok.none, "Give the job permissions: id-token: write."));
    return t;
  }
  const ex = await answer(ctx, `${host}/api/v1/oidc/trusted_publisher/exchange_token`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ jwt: tok.token }) });
  const value = (ex.json as { rubygems_api_key?: unknown } | null)?.rubygems_api_key;
  if (typeof value === "string") ctx.redactor.add(value);
  checks.push(
    ex.status >= 200 && ex.status < 300 && typeof value === "string"
      ? { check: "rubygems-trusted-publisher", status: "ok", message: "RubyGems.org takes this workflow as a trusted publisher" }
      : { check: "rubygems-trusted-publisher", status: "fail", message: `RubyGems.org gave no API key for this run (${ex.status}${ex.text ? `: ${short(ex.text)}` : ""})`, fix: "Add this repository and workflow as a trusted publisher of the gem on RubyGems.org." },
  );
  return t;
}

async function checkCargo(decl: CargoPublishDeclaration, ctx: Ctx): Promise<DoctorTarget> {
  const { CRATES_IO_API, CRATES_IO_AUDIENCE, CRATES_IO_ID_TOKEN_ENV, CRATES_IO_INDEX, cargoAuth, cargoPublishOrder, cargoTokenEnv, cargoWorkspace, sparseIndexPath } = await import("./publish-cargo");
  const label = decl.registry ? `registry ${decl.registry}` : "crates.io";
  const checks: DoctorCheck[] = [];
  const t: DoctorTarget = { kind: "cargo", name: `cargo ${label}`, checks };
  const manifest = resolve(ctx.cwd, decl.manifest ?? "Cargo.toml");
  let names: string[] = [];
  try {
    const crates = cargoPublishOrder(await cargoWorkspace(ctx.cargo, manifest, ctx.cwd, ctx.env, (bin, args, cwd, env) => ctx.run(bin, args, { cwd, env })), decl);
    names = crates.map((c) => c.name);
    t.name = `cargo ${label} ${names.join(", ")}`;
    checks.push({ check: "cargo-crates", status: "ok", message: `publishes ${crates.map((c) => `${c.name}@${c.version}`).join(", ")}, in that order` });
  } catch (err) {
    const code = (err as { code?: string }).code;
    checks.push({ check: "cargo-crates", status: code === "publish-cargo-missing" ? (ctx.environment.ci ? "fail" : "unknown") : "fail", message: err instanceof Error ? err.message : String(err), ...((err as { fix?: string }).fix ? { fix: (err as { fix?: string }).fix } : {}) });
  }
  const index = (decl.index ?? CRATES_IO_INDEX).replace(/^sparse\+/, "").replace(/\/*$/, "/");
  const fresh: string[] = [];
  for (const n of names) {
    const res = await answer(ctx, `${index}${sparseIndexPath(n)}`, { method: "GET", headers: {} });
    if (res.status === 404) fresh.push(n);
  }
  if (fresh.length > 0) checks.push({ check: "cargo-new-crates", status: "warn", message: `${fresh.join(", ")} ${fresh.length === 1 ? "is" : "are"} not on ${label} yet; the first version of a crate needs a token that may publish new crates, and trusted publishing can't make one` });
  const auth = cargoAuth(decl, ctx.env);
  if (auth === "token") {
    const tokenName = cargoTokenEnv(decl);
    const token = readCredential(ctx.env, [tokenName], ctx.redactor);
    checks.push(token ? { check: "cargo-token", status: "unknown", message: `the token in ${tokenName} is set; ${label} has no read-only check of a token, so whether it may publish shows at the publish` } : tokenMissing(ctx, "cargo-token", `${tokenName} is not set`, `Set ${tokenName} to a token of ${label}.`, decl.auth === undefined && decl.registry === undefined));
    return t;
  }
  if (!ctx.environment.ci && !ctx.env[CRATES_IO_ID_TOKEN_ENV]) {
    checks.push({ check: "cargo-trusted-publisher", status: "unknown", message: `whether crates.io takes this workflow as a trusted publisher can only be tested by ${onlyTheWorkflow(ctx)}, with its OIDC token` });
    return t;
  }
  const tok = await idToken(ctx, CRATES_IO_AUDIENCE, CRATES_IO_ID_TOKEN_ENV);
  if ("none" in tok) {
    checks.push(noIdToken(ctx, "cargo-trusted-publisher", tok.none, "Give the job permissions: id-token: write."));
    return t;
  }
  const api = (decl.api ?? CRATES_IO_API).replace(/\/+$/, "");
  const ex = await answer(ctx, `${api}/api/v1/trusted_publishing/tokens`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jwt: tok.token }) });
  const value = (ex.json as { token?: unknown } | null)?.token;
  if (typeof value === "string") {
    ctx.redactor.add(value);
    await answer(ctx, `${api}/api/v1/trusted_publishing/tokens`, { method: "DELETE", headers: { authorization: `Bearer ${value}` } }).catch(() => null);
  }
  checks.push(
    ex.status >= 200 && ex.status < 300 && typeof value === "string"
      ? { check: "cargo-trusted-publisher", status: "ok", message: "crates.io takes this workflow as a trusted publisher; the token it gave was revoked" }
      : { check: "cargo-trusted-publisher", status: "fail", message: `crates.io gave no token for this run (${ex.status}${ex.text ? `: ${short(ex.text)}` : ""})`, fix: "Add this repository and workflow as a trusted publisher in each crate's settings on crates.io." },
  );
  return t;
}
