/**
 * Unified, detectTemplate-driven discovery (prototype for #391).
 *
 * Today `commands/audit.ts` ships six bespoke discoverers — `discoverManifests`,
 * `discoverGcp`, `discoverCloudFormation`, `discoverArm`, `discoverDocker`,
 * `discoverHelm` — each walking the tree and re-implementing a `looksLike*`
 * content heuristic that mostly duplicates the lexicon plugin's own
 * `detectTemplate(parsed)` (already used by `chant import`).
 *
 * This module collapses that into ONE walk plus a single content-detection
 * pass that delegates to each plugin's `detectTemplate`. A new content-detected
 * lexicon then needs only a `detectTemplate` and a precedence entry — no new
 * walk, no new heuristic.
 *
 * It is deliberately a HYBRID, because some classification can't be expressed
 * by content shape alone:
 *   - CI (github/forgejo/gitlab) stays a PATH fast-path. github and forgejo
 *     workflows are byte-for-byte the same shape (`on:` + `jobs:`), so only the
 *     directory (`.github` vs `.forgejo`) disambiguates them.
 *   - Dockerfiles are matched by FILENAME — they aren't YAML/JSON, so
 *     `detectTemplate` (which only knows Compose's `services:`) can't see them.
 *   - Helm charts are a directory BUNDLE keyed by `Chart.yaml`; the helm checks
 *     read `output.files`, so the whole chart is one AuditInput.
 *   - Terraform is also a directory BUNDLE, keyed by that directory's own
 *     `.tf` filenames, not recursively: a nested directory with its own
 *     `.tf` files (e.g. `modules/foo`) is its own AuditInput, UNLESS another
 *     directory's `.tf` calls it as a local module, in which case it is a
 *     child module of that root and is parsed as part of it (#2217). `.tf`
 *     isn't YAML/JSON either, so `detectTemplate` can't see it.
 *   - A Pulumi project is a bundle of two files: `Pulumi.yaml` and the
 *     `stack-export.json` beside it, which the pulumi checks read together.
 *   - k8s `detectTemplate` matches any `apiVersion`+`kind`, including GCP Config
 *     Connector (`cnrm.cloud.google.com`) resources and fountain
 *     (`fountain.dev/v1`) manifests, so gcp and fountain must be tried first.
 *   - aws/azure checks `JSON.parse` their input, so YAML/templated content is
 *     normalized to a JSON string here.
 *
 * No Node import: `./discover.ts` walks a disk with this, `./browser.ts` a
 * folder a page holds.
 */

import type { DiscoveryGlobs } from "../discovery/globs";
import type { WalkOptions } from "../discovery/walk-tree";
import { basename, join, relative, resolve } from "../posix-path";
import { parseYAML } from "../yaml";
import type { AuditInput, AuditLexicon } from "./audit-files";
import { compileExclude, type AuditExclusion } from "./exclude";
import { isNginxConfigPath } from "./nginx";
import { gitignoreCoversTerraformState, isTerraformStatePath, nestedGitignoreCovering } from "./terraform-state";

/** Lexicons the auditor knows how to detect and run checks for. */
export const AUDIT_LEXICONS = ["github", "gitlab", "forgejo", "k8s", "docker", "aws", "azure", "gcp", "helm", "fountain", "terraform", "pulumi"] as const;

/** Terraform's local working directory: recorded by the walk, never entered (TF023). */
const TERRAFORM_WORK_DIR = ".terraform";
/**
 * How many files the local walk takes before it stops. Every file it reaches
 * counts, candidate or not, so a tree with a large `docs/` or `assets/` can hit
 * it long before a thousand auditable files. `--max-files` raises it (#2528).
 */
export const DEFAULT_MAX_WALK_FILES = 1000;
/** Skip absurdly large files before parsing — mirrors the fetch layer's caps. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** What the walk reads through: Node's disk and git (`./discover.ts`), or a folder a page holds (`./browser.ts`). */
export interface CandidateHost {
  /** `../discovery/walk.ts`'s `walkDiscovery`, or the same walk over another tree. */
  walk(opts: WalkOptions): string[];
  /** The path of the `chant.config.*` the root belongs to, and the directory it governs. */
  projectConfig(root: string): { dir: string; configPath?: string };
  /** A file's text, or undefined when it can't be read or is larger than {@link MAX_FILE_BYTES}. */
  read(path: string): string | undefined;
}

/**
 * The project's `exclude`/`include` globs for the audit walk, read from a
 * `chant.config.json` only. The audit reads repositories it has no reason to
 * trust, so it never runs a `chant.config.ts` to find them.
 */
function auditGlobs(host: CandidateHost, root: string): DiscoveryGlobs | undefined {
  const { dir, configPath } = host.projectConfig(root);
  if (!configPath?.endsWith(".json")) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(host.read(configPath) ?? "");
  } catch {
    return undefined;
  }
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);
  const exclude = list((raw as Record<string, unknown>)?.exclude);
  const include = list((raw as Record<string, unknown>)?.include);
  return exclude.length === 0 && include.length === 0 ? undefined : { root: dir, exclude, include };
}

/**
 * Collect file paths under a root through the one discovery walk
 * (`../discovery/walk.ts`, #2527), sorted per directory.
 *
 * The audit's own departures from the other walkers: `.github` and `.forgejo`
 * are entered, since they hold the CI files it audits; `.terraform/` is
 * recorded but never entered, since it is machine-generated, routinely
 * hundreds of megabytes of provider binaries, and its presence is itself the
 * finding (TF023); and Terraform state paths are left to TF023's own
 * `.gitignore` reading rather than dropped for being git-ignored.
 *
 * Stops at `state.max` paths. Once full it keeps looking only until it meets
 * one more path it would have taken, which is what sets `truncated`: a tree of
 * exactly `max` files, or one whose remaining entries are all skipped
 * directories, was not truncated.
 */
function walkFiles(
  host: CandidateHost,
  root: string,
  state: { max: number; truncated: boolean },
  excludeDirs?: readonly string[],
  commandExclude?: { globs: readonly string[]; count: number },
): string[] {
  const commandExcluded = commandExclude ? compileExclude(root, commandExclude.globs) : undefined;
  return host.walk({
    commandExcluded,
    onCommandExcluded: commandExclude ? () => void commandExclude.count++ : undefined,
    walker: "audit",
    root,
    excludeDirs,
    globs: auditGlobs(host, root),
    sorted: true,
    limit: state,
    takeSkippedDir: (name) => name === TERRAFORM_WORK_DIR,
    keepIgnored: (full) => isTerraformStatePath(relative(root, full)),
    accept: () => true,
  });
}

function isYaml(name: string): boolean {
  return name.endsWith(".yml") || name.endsWith(".yaml");
}

/**
 * A build file docker or a tool around it reads: `Dockerfile` and
 * `Containerfile` (podman, buildah), either followed by `.`, `-` or `_` and a
 * suffix (`Dockerfile.dev`, `Dockerfile-test`, `Dockerfile_prod`), or as a
 * suffix itself (`app.Dockerfile`, the buildx convention). The lowercase
 * `dockerfile` and `containerfile` are accepted too: BuildKit falls back to
 * them.
 */
const DOCKERFILE_NAME = /^(dockerfile|containerfile)([._-].+)?$|\.(dockerfile|containerfile)$/i;

function isDockerfileName(name: string): boolean {
  return DOCKERFILE_NAME.test(name);
}

function isTerraformFileName(name: string): boolean {
  // `terragrunt.hcl` and `root.hcl` ride in the terraform bundle (#3417): the
  // terraform lexicon reads them into Terragrunt entities, apart from modules.
  // `.tf.json`, `.tofu` and `.tofu.json` are configuration too (chant#4457);
  // which of them a root reads is the lexicon's call, by its binary.
  return /\.(tf|tofu)(\.json)?$/i.test(name) || name === "terragrunt.hcl" || name === "root.hcl";
}

/**
 * Filenames the secrets scan (#443) wants that no lexicon otherwise reads —
 * dotenv files and key/cert material. Included in `isCandidatePath` so both
 * the local walk and the remote fetch pick them up; `classifyFiles` doesn't
 * claim them for any lexicon, they just ride along for `scanForSecrets`.
 */
function isSecretBearingName(name: string): boolean {
  if (/^\.env(\..+)?$/i.test(name)) return true;
  return /\.(pem|key|crt|cer|pfx|p12)$/i.test(name);
}

/**
 * `wrangler.toml` (#446) — Cloudflare Workers' declarative deploy config.
 * Native TOML, so it rides along the same way secret-bearing filenames do:
 * `wrangler.ts` reads it directly (no lexicon plugin, no authoring surface),
 * so it only needs to be a candidate path, not a `detectTemplate` entry.
 */
function isWranglerConfigName(name: string): boolean {
  return name === "wrangler.toml";
}

/** Split a possibly multi-document YAML string into per-doc parsed objects. */
function parseDocs(content: string): Record<string, unknown>[] {
  const docs: Record<string, unknown>[] = [];
  for (const raw of content.split(/\n---\n/)) {
    const t = raw.trim();
    if (!t) continue;
    try {
      const obj = parseYAML(t);
      if (obj && typeof obj === "object") docs.push(obj);
    } catch {
      // a non-parseable doc just doesn't contribute a candidate
    }
  }
  return docs;
}

/** Parse JSON or YAML content into a single object, or undefined. */
function parseStructured(content: string): Record<string, unknown> | undefined {
  try {
    const j = JSON.parse(content);
    if (j && typeof j === "object") return j as Record<string, unknown>;
  } catch {
    // not JSON — try YAML
  }
  try {
    const y = parseYAML(content);
    if (y && typeof y === "object") return y;
  } catch {
    // not YAML either
  }
  return undefined;
}

/**
 * A content detector for one lexicon. `detect` delegates to the plugin's
 * `detectTemplate`; the surrounding fields encode the bits `detectTemplate`
 * can't: which files to even consider, in what precedence, and how to normalize
 * the content the lexicon's checks ultimately read.
 */
interface ContentDetector {
  lexicon: AuditLexicon;
  /** Cheap filename gate before reading/parsing. */
  accepts(name: string): boolean;
  /**
   * Decide whether this file belongs to the lexicon, by delegating to the
   * plugin's detectTemplate. Returns the (possibly normalized) content to feed
   * the checks, or null if it doesn't match.
   */
  detect(plugin: DetectPlugin, name: string, content: string): string | null;
}

/** Run a plugin's detectTemplate over each parsed doc; true if any matches. */
function anyDoc(plugin: DetectPlugin, content: string): boolean {
  return parseDocs(content).some((doc) => plugin.detectTemplate?.(doc) ?? false);
}

/**
 * Precedence-ordered content detectors. Order matters: gcp before k8s (Config
 * Connector resources are also valid k8s manifests).
 */
const CONTENT_DETECTORS: ContentDetector[] = [
  {
    // GCP Config Connector — must win over k8s for cnrm.cloud.google.com docs.
    lexicon: "gcp",
    accepts: isYaml,
    detect: (plugin, _name, content) => (anyDoc(plugin, content) ? content : null),
  },
  {
    // fountain (`apiVersion: fountain.dev/v1`) — must win over k8s, whose
    // detectTemplate matches any apiVersion+kind document (#1566).
    lexicon: "fountain",
    accepts: isYaml,
    detect: (plugin, _name, content) => (anyDoc(plugin, content) ? content : null),
  },
  {
    lexicon: "k8s",
    accepts: isYaml,
    detect: (plugin, _name, content) => (anyDoc(plugin, content) ? content : null),
  },
  {
    // CloudFormation — JSON, YAML, or `.template`; normalized to a JSON string
    // because the aws checks JSON.parse their input.
    lexicon: "aws",
    accepts: (name) => /\.(json|ya?ml|template)$/i.test(name),
    detect: (plugin, _name, content) => {
      const parsed = parseStructured(content);
      return parsed && plugin.detectTemplate?.(parsed) ? JSON.stringify(parsed) : null;
    },
  },
  {
    // Azure ARM — JSON only; azure's detectTemplate takes the raw string.
    lexicon: "azure",
    accepts: (name) => /\.json$/i.test(name),
    detect: (plugin, _name, content) => {
      if (!plugin.detectTemplate?.(content)) return null;
      const parsed = parseStructured(content);
      return parsed ? JSON.stringify(parsed) : null;
    },
  },
  {
    // Docker Compose (services:). Dockerfiles are handled separately by name.
    lexicon: "docker",
    accepts: isYaml,
    detect: (plugin, _name, content) => {
      const parsed = parseStructured(content);
      return parsed && plugin.detectTemplate?.(parsed) ? content : null;
    },
  },
];

/** A repo file (relative POSIX path + content) — the unit both local and remote feed the classifier. */
export interface RepoFile {
  path: string;
  content: string;
}

/**
 * The minimal shape `classifyFiles` needs from a lexicon: its name and (for
 * content-detected lexicons) its `detectTemplate`. Narrower than `LexiconPlugin`
 * so an edge caller can build detectors from static `@…/detect` imports without
 * loading the full plugin (which drags the TypeScript compiler — see #426).
 */
export interface DetectPlugin {
  name: string;
  detectTemplate?: (data: unknown) => boolean;
  /** The lexicon's lint presets, when it has any; `chant audit` checks `lint.presets` names against them. */
  lintPresets?(): Record<string, string[]>;
}

/**
 * Which CI lexicon a path belongs to (by location — content can't disambiguate
 * github vs forgejo). Exported for the fetch module: known-path lexicons stay a
 * direct path match even in search-first (large-repo) discovery (#520).
 */
export function ciLexiconForPath(path: string): AuditLexicon | undefined {
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) return "github";
  if (/^\.forgejo\/workflows\/[^/]+\.ya?ml$/.test(path)) return "forgejo";
  if (path === ".gitlab-ci.yml") return "gitlab";
  return undefined;
}

/**
 * Whether a path is worth reading/fetching at all. Bounds the local walk and,
 * crucially, the remote fetch (so we never pull a whole repo's contents).
 *
 * nginx configs (#1979) ride along the way `wrangler.toml` does: the NGX
 * scanner (`./nginx.ts`) reads them directly, no lexicon plugin — but a
 * scanner can only see what this filter admits, so its own path detector is
 * part of the candidate set. (Found the hard way: the checks shipped wired
 * into the CLI while no `.conf` ever survived collection, so they were
 * unreachable on both the local and hosted paths.) Content confirmation —
 * a `conf.d/` file that isn't nginx — happens at parse time in the scanner,
 * never here.
 */
export function isCandidatePath(path: string): boolean {
  const name = basename(path);
  if (ciLexiconForPath(path)) return true;
  if (isDockerfileName(name)) return true;
  if (name === "Chart.yaml") return true;
  if (isSecretBearingName(name)) return true;
  if (isWranglerConfigName(name)) return true;
  if (isNginxConfigPath(path)) return true;
  return /\.(ya?ml|json|template)$/i.test(name);
}

/**
 * What a candidate file looks like it wants, judged cheaply by core alone
 * (path, filename, a few content markers) with no lexicon plugin involved.
 * Names the lexicon that would have claimed a file when that lexicon isn't
 * installed (#1623). Deliberately coarse: precision comes from the plugin's
 * `detectTemplate`, which is exactly what's missing in that case. `terraform`
 * is a lexicon like any other here: a `.tf` file hints at it by name, the
 * same way `Chart.yaml` hints at helm.
 */
export type LexiconHint = AuditLexicon;

export function hintLexiconForFile(path: string, content: string): LexiconHint | undefined {
  const name = basename(path);
  const ci = ciLexiconForPath(path);
  if (ci) return ci;
  if (isDockerfileName(name)) return "docker";
  if (name === "Chart.yaml") return "helm";
  if (isTerraformFileName(name)) return "terraform";
  if (isPulumiProjectFile(name)) return "pulumi";
  const head = content.slice(0, 64 * 1024);
  if (/cnrm\.cloud\.google\.com/.test(head)) return "gcp";
  if (/fountain\.dev\/v1/.test(head)) return "fountain";
  if (/AWSTemplateFormatVersion|["']?Type["']?\s*:\s*["']AWS::/.test(head)) return "aws";
  if (/deploymentTemplate\.json/.test(head)) return "azure";
  if (isYaml(name)) {
    if (/^apiVersion:/m.test(head) && /^kind:/m.test(head)) return "k8s";
    if (/^services:/m.test(head)) return "docker";
  }
  return undefined;
}

/** A candidate file that looked like it belonged to a lexicon the audit did not have. */
export interface UnclaimedFile {
  path: string;
  lexicon: LexiconHint;
}

/**
 * Files no loaded lexicon claimed, paired with the lexicon core guesses they
 * wanted. Only files whose guessed lexicon is absent are reported; a file an
 * installed lexicon declined is that plugin's call, not a coverage gap.
 */
export function unclaimedFiles(files: RepoFile[], inputs: AuditInput[], plugins: DetectPlugin[]): UnclaimedFile[] {
  const loaded = new Set<string>(plugins.map((p) => p.name));
  const claimed = new Set<string>();
  for (const i of inputs) {
    if (i.files) for (const rel of Object.keys(i.files)) claimed.add(i.path === "." ? rel : `${i.path}/${rel}`);
    else claimed.add(i.path);
  }
  const out: UnclaimedFile[] = [];
  for (const f of files) {
    if (claimed.has(f.path)) continue;
    const lexicon = hintLexiconForFile(f.path, f.content);
    if (!lexicon || loaded.has(lexicon)) continue;
    out.push({ path: f.path, lexicon });
  }
  return out;
}

/** Collect Helm charts as bundles from an in-memory file set; returns inputs + chart path-prefixes. */
function classifyHelm(files: RepoFile[], plugin: DetectPlugin | undefined): { inputs: AuditInput[]; prefixes: string[] } {
  const inputs: AuditInput[] = [];
  const prefixes: string[] = [];
  if (!plugin) return { inputs, prefixes };
  const charts = files.filter((f) => f.path === "Chart.yaml" || f.path.endsWith("/Chart.yaml"));
  for (const chartFile of charts) {
    const dir = chartFile.path === "Chart.yaml" ? "" : chartFile.path.slice(0, -"/Chart.yaml".length);
    const prefix = dir === "" ? "" : `${dir}/`;
    const bundle: Record<string, string> = {};
    for (const f of files) {
      if (prefix !== "" && !f.path.startsWith(prefix)) continue;
      bundle[prefix === "" ? f.path : f.path.slice(prefix.length)] = f.content;
    }
    const chart = bundle["Chart.yaml"];
    if (chart === undefined) continue;
    const parsed = parseStructured(chart);
    if (!parsed || !plugin.detectTemplate?.(parsed)) continue;
    inputs.push({ path: dir || ".", content: chart, lexicon: "helm", files: bundle });
    prefixes.push(prefix);
  }
  return { inputs, prefixes };
}

/**
 * A `source` attribute naming a local path, the only module source Terraform
 * reads from the repository itself. A registry or git source ("hashicorp/aws",
 * "git::https://...") never starts with `./` or `../`, and `source` inside
 * `required_providers` is a registry address, so the prefix is what tells the
 * two apart without an HCL parser here. `classifyTerraform` uses this to tell
 * a root module from a directory that is somebody's child module; the lexicon
 * plugin parses the calls properly once it has the root.
 */
const LOCAL_MODULE_SOURCE = /(?:^|[\s{,])source\s*=\s*"(\.{1,2}\/[^"]*)"/g;

/**
 * Resolve `rel` against the repo-relative directory `dir`. Returns undefined
 * when the path climbs above the audited root, which is a directory this walk
 * never read and so can never be one of its inputs.
 */
function resolveRepoDir(dir: string, rel: string): string | undefined {
  const parts = dir === "" ? [] : dir.split("/");
  for (const segment of rel.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (parts.length === 0) return undefined;
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join("/");
}

/**
 * The directories that are somebody's local child module: a `.tf` file in
 * another directory of this walk calls them with a relative `source`.
 *
 * They are dropped as audit inputs of their own, because the root that calls
 * them parses them as child scopes (the terraform plugin's `auditEntities`
 * descends from `AuditInput.dir`, #2217). Auditing them twice would report
 * every finding in them twice, once per scope, and auditing them as roots is
 * what made `chant audit` disagree with `chant build` about which rules apply
 * to a child module at all.
 *
 * A directory a cycle reaches but no root does is kept: `a` calling `b`
 * calling `a` is a configuration Terraform refuses, and dropping both would
 * leave the files audited by nothing.
 */
function calledAsLocalModule(byDir: Map<string, Record<string, string>>): Set<string> {
  const callees = new Map<string, Set<string>>();
  const called = new Set<string>();
  for (const [dir, bundle] of byDir) {
    const targets = new Set<string>();
    for (const [name, source] of Object.entries(bundle)) {
      // A Terragrunt unit's `terraform { source = "../modules/x" }` is not a
      // `module` call: the directory it names stays a root of its own (#3417).
      if (name === "terragrunt.hcl" || name === "root.hcl") continue;
      for (const match of source.matchAll(LOCAL_MODULE_SOURCE)) {
        const target = resolveRepoDir(dir, match[1]);
        if (target === undefined || target === dir || !byDir.has(target)) continue;
        targets.add(target);
        called.add(target);
      }
    }
    callees.set(dir, targets);
  }

  const queue = [...byDir.keys()].filter((dir) => !called.has(dir));
  const reached = new Set<string>(queue);
  while (queue.length > 0) {
    for (const target of callees.get(queue.shift()!) ?? []) {
      if (reached.has(target)) continue;
      reached.add(target);
      queue.push(target);
    }
  }
  return new Set([...called].filter((dir) => reached.has(dir)));
}

/**
 * Collect Terraform root modules as directory bundles from an in-memory file
 * set, modeled on `classifyHelm`. Unlike a Helm chart (its whole subtree is
 * one bundle), a Terraform root module references only its own sibling
 * files, so grouping is by each `.tf` file's immediate directory, not
 * recursive.
 *
 * A directory another one calls as a local module is not a root module and
 * gets no input of its own (#2217): the root that calls it parses it as a
 * child scope, which is what Terraform does and what `chant build` already
 * did. That descent reads the child's directory from disk, so it only happens
 * when `baseDir` says a local walk found these files; an in-memory file set
 * with no directory behind it keeps every `.tf` directory as its own input,
 * as before.
 *
 * Returns inputs plus the exact `.tf` paths claimed, so the loose-file pass in
 * `classifyFiles` can skip them — a child module's files are claimed too, by
 * the root that will parse them.
 */
function classifyTerraform(
  files: RepoFile[],
  plugin: DetectPlugin | undefined,
  baseDir?: string,
): { inputs: AuditInput[]; claimed: Set<string> } {
  const inputs: AuditInput[] = [];
  const claimed = new Set<string>();
  if (!plugin) return { inputs, claimed };
  const byDir = new Map<string, Record<string, string>>();
  for (const f of files) {
    if (!isTerraformFileName(basename(f.path))) continue;
    const slash = f.path.lastIndexOf("/");
    const dir = slash === -1 ? "" : f.path.slice(0, slash);
    const name = slash === -1 ? f.path : f.path.slice(slash + 1);
    const bundle = byDir.get(dir) ?? {};
    bundle[name] = f.content;
    byDir.set(dir, bundle);
    claimed.add(f.path);
  }
  const childModules = baseDir === undefined ? new Set<string>() : calledAsLocalModule(byDir);
  for (const [dir, bundle] of byDir) {
    if (childModules.has(dir)) continue;
    // `content` is the whole root module, every `.tf` in filename order with a
    // `# file:` line comment (legal HCL) marking each boundary, so a lexicon's
    // `auditEntities(content)` sees the module Terraform itself would load,
    // not one arbitrary file of it. `files` keeps the per-file split, and
    // `dir` is where the local modules it calls are read from.
    const content = Object.keys(bundle)
      .sort()
      .map((name) => `# file: ${name}\n${bundle[name]}`)
      .join("\n");
    inputs.push({
      path: dir === "" ? "." : dir,
      content,
      lexicon: "terraform",
      files: bundle,
      ...(baseDir === undefined ? {} : { dir: resolve(baseDir, dir), baseDir }),
    });
  }
  return { inputs, claimed };
}

/** The export a Pulumi project checks in beside `Pulumi.yaml`: what the pulumi lexicon's checks read. */
const PULUMI_EXPORT_NAME = "stack-export.json";

/** The two files of a Pulumi project the audit reads, which a listing finds by name alone. */
export function isPulumiAuditPath(path: string): boolean {
  const name = basename(path);
  return isPulumiProjectFile(name) || name === PULUMI_EXPORT_NAME;
}

/** `Pulumi.yaml` or `Pulumi.yml`: the file that makes a directory a Pulumi project. A stack's `Pulumi.<stack>.yaml` is not one. */
function isPulumiProjectFile(name: string): boolean {
  return name === "Pulumi.yaml" || name === "Pulumi.yml";
}

/**
 * Collect Pulumi projects from an in-memory file set: one input per directory
 * with a `Pulumi.yaml`, holding it and the `stack-export.json` beside it. A
 * project with no export is an input too, since the finding is that there is
 * nothing to check (PUL001).
 */
function classifyPulumi(files: RepoFile[], plugin: DetectPlugin | undefined, baseDir?: string): { inputs: AuditInput[]; claimed: Set<string> } {
  const inputs: AuditInput[] = [];
  const claimed = new Set<string>();
  if (!plugin) return { inputs, claimed };
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  const projects = new Set<string>();
  for (const f of files) {
    if (!isPulumiProjectFile(basename(f.path))) continue;
    claimed.add(f.path);
    const slash = f.path.lastIndexOf("/");
    const dir = slash === -1 ? "" : f.path.slice(0, slash);
    if (projects.has(dir)) continue;
    projects.add(dir);
    const exportPath = dir === "" ? PULUMI_EXPORT_NAME : `${dir}/${PULUMI_EXPORT_NAME}`;
    const exported = byPath.get(exportPath);
    if (exported !== undefined) claimed.add(exportPath);
    inputs.push({
      path: dir === "" ? "." : dir,
      content: f.content,
      lexicon: "pulumi",
      files: { "Pulumi.yaml": f.content, ...(exported !== undefined ? { [PULUMI_EXPORT_NAME]: exported } : {}) },
      ...(baseDir === undefined ? {} : { dir: resolve(baseDir, dir), baseDir }),
    });
  }
  return { inputs, claimed };
}

/** Where a set of classified files came from, when they came from a local walk (#2217). */
export interface ClassifyOptions {
  /**
   * Absolute path of the directory that was walked. Travels onto the inputs
   * whose `path` names a directory, so a lexicon's `auditEntities` can read
   * the files that directory references (terraform's local module calls).
   * Omit for an in-memory or fetched file set: there is no directory to read.
   */
  baseDir?: string;
}

/**
 * Classify an in-memory set of repo files into per-lexicon audit inputs. Pure
 * (no fs, no network) so the local walk and the remote tree-fetch share exactly
 * one detection path. Each file maps to at most one lexicon: CI by path,
 * Dockerfiles by name, Helm charts, Terraform root modules and Pulumi projects as directory
 * bundles, everything else by the precedence-ordered content detectors
 * (delegating to each plugin's `detectTemplate`). Lexicons whose plugin isn't
 * provided are skipped.
 */
export function classifyFiles(files: RepoFile[], plugins: DetectPlugin[], opts: ClassifyOptions = {}): AuditInput[] {
  const byName = new Map(plugins.map((p) => [p.name, p]));
  const baseDir = opts.baseDir === undefined ? undefined : resolve(opts.baseDir);

  // Helm claims whole chart directories first; chart-internal files are excluded
  // from the loose-file pass so templates aren't double-audited.
  const helm = classifyHelm(files, byName.get("helm"));
  const underChart = (p: string): boolean => helm.prefixes.some((pre) => (pre === "" ? true : p.startsWith(pre)));

  const terraform = classifyTerraform(files, byName.get("terraform"), baseDir);

  const pulumi = classifyPulumi(files, byName.get("pulumi"), baseDir);

  const inputs: AuditInput[] = [...helm.inputs, ...terraform.inputs, ...pulumi.inputs];
  for (const { path, content } of files) {
    if (underChart(path)) continue;
    if (terraform.claimed.has(path) || pulumi.claimed.has(path)) continue;
    const name = basename(path);

    const ci = ciLexiconForPath(path);
    if (ci) {
      if (byName.has(ci)) inputs.push({ path, content, lexicon: ci });
      continue;
    }
    if (isDockerfileName(name)) {
      if (byName.has("docker")) inputs.push({ path, content, lexicon: "docker" });
      continue;
    }
    for (const det of CONTENT_DETECTORS) {
      const plugin = byName.get(det.lexicon);
      if (!plugin || !det.accepts(name)) continue;
      const normalized = det.detect(plugin, name, content);
      if (normalized !== null) {
        inputs.push({ path, content: normalized, lexicon: det.lexicon });
        break; // first detector in precedence wins — one lexicon per file
      }
    }
  }
  return inputs;
}

/** Options for the local walk. */
export interface CandidateWalkOptions {
  /** Files the walk takes before it stops, counting every file. Defaults to {@link DEFAULT_MAX_WALK_FILES}. */
  maxFiles?: number;
  /**
   * Directories the walk leaves out, absolute: the workspace members and
   * example-group matches below the root, from `workspaceMemberDirs`. The
   * caller resolves them, since that is async and this walk is not.
   */
  excludeDirs?: readonly string[];
  /**
   * `chant audit --exclude` globs, relative to the root. Files they match are
   * never read, by any audit, and are counted in {@link CandidateWalk.excluded}.
   */
  exclude?: readonly string[];
}

/** What the local walk read, plus what it knows about its own limits. */
export interface CandidateWalk {
  files: RepoFile[];
  /** The limit the walk ran with. */
  maxFiles: number;
  /** True when the walk stopped at `maxFiles` with files left unread. */
  truncated: boolean;
  /** Present when `exclude` was given: the globs and how many files they left out. */
  excluded?: AuditExclusion;
}

/**
 * The candidate files under `root` read into memory, paths relative to it, and
 * whether the walk stopped at its limit with files left unread, which the audit report states (#2528).
 */
export function walkCandidatesWith(host: CandidateHost, root: string, opts: CandidateWalkOptions = {}): CandidateWalk {
  const state = { max: opts.maxFiles ?? DEFAULT_MAX_WALK_FILES, truncated: false };
  const commandExclude = opts.exclude ? { globs: opts.exclude, count: 0 } : undefined;
  const all = walkFiles(host, root, state, opts.excludeDirs, commandExclude);
  // TF023 reads paths, not content: a `.tfstate` can be tens of megabytes of
  // machine-generated JSON, and the finding is that it is in the repository at
  // all. The `.gitignore` files are what separate "committed" from "merely on
  // disk" here. A Terraform working tree almost always has an ignored
  // `.terraform/` in it, and reporting that would make TF023 fire on every
  // local audit. Every `.gitignore` from the scan root down to the file's own
  // directory is read (#2528), so auditing from the root and from a
  // subdirectory agree. A fetched repository has no such ambiguity (its file
  // list is the tracked files) and is not filtered.
  const gitignore = host.read(join(root, ".gitignore")) ?? "";
  const nestedBodies = new Map<string, string | undefined>();
  const nestedGitignoreAt = (dir: string): string | undefined => {
    if (!nestedBodies.has(dir)) nestedBodies.set(dir, host.read(join(root, dir, ".gitignore")));
    return nestedBodies.get(dir);
  };
  const files: RepoFile[] = [];
  for (const full of all) {
    const path = relative(root, full);
    if (isTerraformStatePath(path)) {
      const ignored =
        gitignoreCoversTerraformState(gitignore, path) || nestedGitignoreCovering(path, nestedGitignoreAt) !== undefined;
      if (!ignored) files.push({ path, content: "" });
      continue;
    }
    // `.tf` is read locally so `classifyTerraform` can bundle real content.
    // It stays out of `isCandidatePath` so remote fetches still never pull HCL.
    if (isTerraformFileName(basename(path))) {
      const content = host.read(full);
      if (content !== undefined) files.push({ path, content });
      continue;
    }
    if (!isCandidatePath(path)) continue;
    // An export too large to read is still there: its text stays empty, and PUL001 says it was not read.
    const content = host.read(full) ?? (basename(path) === PULUMI_EXPORT_NAME ? "" : undefined);
    if (content !== undefined) files.push({ path, content });
  }
  return {
    files,
    maxFiles: state.max,
    truncated: state.truncated,
    ...(commandExclude ? { excluded: { patterns: [...commandExclude.globs], count: commandExclude.count } } : {}),
  };
}
