import { existsSync, readFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { z } from "zod";
import type { LintConfig } from "./lint/config";
import { lintSectionOf } from "./lint/config-shape";
import type { OwnershipMarker } from "./ownership";
import { DEFAULT_SBOM_FORMAT, type SbomFormat } from "./components/verbs/sbom-generator";
import type { Severity } from "./components/verbs/vuln-scan";
import type { VulnPolicy } from "./components/verbs/vuln-gate";
import type { BuildParamsConfig } from "./build-params";
import type { BuildParamProvenance } from "./provenance";
import { findProjectConfig } from "./project-root";
import { evaluateProjectConfig } from "./config-sandbox";
import { lexiconNames, pathLexiconRoot, registerLexiconDeclarations, type LexiconDeclaration } from "./lexicon-module";
import { decideConfigSchema, type DecideConfig } from "./op/decide-config";
import { PublishDeclarationSchema, type PublishDeclaration } from "./lifecycle/publish-declaration";
import { SigningConfigSchema } from "./lifecycle/signing-config";

// The environment and ownership helpers that read a config already loaded
// live in ./config-environments.ts, which loads nothing, so a bundle that
// needs only them stays clear of the loader below (#4356 follow-up).
export {
  environmentEndpoint,
  environmentExecutor,
  environmentName,
  EXECUTOR_CI_SYSTEMS,
  EXECUTOR_FORGES,
  environmentNames,
  isEnvironmentPattern,
  isOwnershipParamRef,
  matchesDeclaredEnvironment,
  matchesEnvironmentPattern,
  resolveOwnershipStack,
  type EnvironmentDeclaration,
  type EnvironmentExecutor,
  type OwnershipEnv,
} from "./config-environments";
import { forgeCiProblem } from "./ci-system";
import { EXECUTOR_CI_SYSTEMS, EXECUTOR_FORGES, isOwnershipParamRef, resolveOwnershipStack, type EnvironmentDeclaration, type OwnershipEnv } from "./config-environments";

/** An s3 index store's settings (#4519, ./lifecycle/snapshot-store-s3.ts). */
const S3StoreSettingsShape = {
  bucket: z.string().min(1),
  prefix: z.string().optional(),
  region: z.string().min(1).optional(),
  endpoint: z.string().url().optional(),
  forcePathStyle: z.boolean().optional(),
  credentials: z.object({
    accessKeyId: z.string().min(1),
    secretAccessKey: z.string().min(1),
    sessionToken: z.string().min(1).optional(),
  }).strict().optional(),
};

/**
 * Zod schema for ChantConfig validation.
 */
// #5152: a toolchain the release workflow sets up, by name or with its version.
const RELEASE_TOOLCHAIN_NAMES = ["node", "go", "python", "rust", "java"] as const;
// #5156: a file release.version stamps: a path whose name gives its format, or a format, field or pattern.
const ReleaseVersionFileSchema = z.union([
  z.string().min(1),
  z.object({ path: z.string().min(1), format: z.enum(["cargo", "cargo-lock", "pyproject", "helm", "mcp-server", "krew", "artifacthub"]).optional(), appVersion: z.boolean().optional(), crates: z.array(z.string().min(1)).min(1).optional() }).strict(),
  z.object({ path: z.string().min(1), field: z.string().min(1), prefix: z.string().optional() }).strict(),
  z.object({ path: z.string().min(1), pattern: z.string().min(1), prefix: z.string().optional() }).strict(),
]);
const ReleaseToolchainSchema = z.union([z.enum(RELEASE_TOOLCHAIN_NAMES), z.object({ name: z.enum(RELEASE_TOOLCHAIN_NAMES), version: z.string().min(1) }).strict()]);

const EnvironmentEntrySchema = z.union([
  z.string().min(1),
  z.object({
    name: z.string().min(1),
    endpoint: z.string().min(1).optional(),
    canary: z.boolean().optional(),
    executor: z.object({
      forge: z.enum(EXECUTOR_FORGES),
      // #5170: the CI system that runs the workflow, when it is not the forge's own.
      ci: z.enum(EXECUTOR_CI_SYSTEMS).optional(),
      workflow: z.string().min(1),
    }).strict().superRefine((e, ctx) => {
      const problem = e.ci === undefined ? undefined : forgeCiProblem(e.forge, e.ci);
      if (problem) ctx.addIssue({ code: "custom", message: problem, path: ["ci"] });
    }).optional(),
  }),
]);

const LexiconEntrySchema = z.union([
  z.string().min(1),
  z.object({
    name: z.string().min(1),
    module: z.string().min(1),
    root: z.string().min(1).optional(),
  }).strict(),
]);

/** A registry a release image's bases are pulled from that needs a login (#5457). */
const ReleaseImagePullSchema = z
  .object({ registry: z.string().min(1), usernameEnv: z.string().min(1), passwordEnv: z.string().min(1) })
  .strict();

export const ChantConfigSchema = z.object({
  lexicons: z.array(LexiconEntrySchema).optional(),
  capabilities: z.array(z.string().min(1)).optional(),
  environments: z.array(EnvironmentEntrySchema).optional(),
  sourceDir: z.string().min(1).optional(),
  lint: z.record(z.string(), z.unknown()).optional(),
  ownership: z.object({
    stack: z.string().min(1).optional(),
    env: z.union([z.string().min(1), z.object({ param: z.string().min(1) })]).optional(),
    enabled: z.boolean().optional(),
  }).optional(),
  build: z.object({
    fold: z.boolean().optional(),
  }).optional(),
  // Strict like `run`: a misspelt `lint` would leave the gate on with nothing said.
  graph: z.object({
    lint: z.enum(["gate", "report"]).optional(),
    reader: z.object({
      module: z.string().min(1),
      config: z.record(z.string(), z.unknown()).optional(),
    }).strict().optional(),
  }).strict().optional(),
  buildParams: z.record(
    z.string(),
    z.object({
      type: z.enum(["string", "number", "boolean"]),
      default: z.union([z.string(), z.number(), z.boolean()]).optional(),
      enum: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
      env: z.string().min(1).optional(),
      required: z.boolean().optional(),
      description: z.string().optional(),
    }),
  ).optional(),
  release: z.object({
    autoRecord: z.boolean().optional(),
    publish: z.array(PublishDeclarationSchema).optional(),
    images: z
      .array(
        z.union([
          // #4876: `platforms`, what the command builds, for the release workflow's QEMU setup.
          z.object({ name: z.string().min(1), build: z.string().min(1), archive: z.string().min(1), platforms: z.array(z.string().min(1)).min(1).optional(), pull: z.array(ReleaseImagePullSchema).min(1).optional() }).strict(),
          // #4819: chant builds the Dockerfile as the reproducible OCI archive itself.
          z
            .object({
              name: z.string().min(1),
              dockerfile: z.string().min(1),
              context: z.string().min(1).optional(),
              platforms: z.array(z.string().min(1)).min(1).optional(),
              archive: z.string().min(1).optional(),
              prepare: z.string().min(1).optional(),
              // #4908: build arguments beside the two chant passes.
              args: z.record(z.string(), z.string()).optional(),
              // #5269: OCI labels on the image.
              labels: z.record(z.string(), z.string()).optional(),
              // #5457: registries the bases are pulled from that need a login.
              pull: z.array(ReleaseImagePullSchema).min(1).optional(),
            })
            .strict(),
        ]),
      )
      .optional(),
    // #5151: files the cut builds once and records, handed to the publish job.
    artifacts: z
      .array(
        z.union([
          z
            .object({
              name: z.string().min(1),
              // #5183: no build command records the files something else built, such as a release.workflow.builds job.
              build: z.string().min(1).optional(),
              builtBy: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional(),
              outputs: z.array(z.string().min(1)).min(1).optional(),
              platforms: z.array(z.string().min(1)).min(1).optional(),
              archive: z
                .union([
                  z.literal(true),
                  z
                    .object({
                      name: z.string().min(1).optional(),
                      dir: z.string().min(1).optional(),
                      files: z.array(z.string().min(1)).optional(),
                      format: z.enum(["tar.gz", "zip"]).optional(),
                    })
                    .strict(),
                ])
                .optional(),
            })
            .strict(),
          z
            .object({
              name: z.string().min(1),
              goreleaser: z
                .object({ config: z.string().min(1).optional(), dist: z.string().min(1).optional(), types: z.array(z.string().min(1)).min(1).optional() })
                .strict(),
            })
            .strict(),
          z.object({ name: z.string().min(1), checksums: z.string().min(1), of: z.array(z.string().min(1)).min(1).optional() }).strict(),
          // #5233: a Helm chart chant packs, and Linux packages nfpm builds.
          z
            .object({
              name: z.string().min(1),
              helm: z.object({ chart: z.string().min(1), dir: z.string().min(1).optional(), appVersion: z.boolean().optional() }).strict(),
            })
            .strict(),
          z
            .object({
              name: z.string().min(1),
              nfpm: z
                .object({
                  config: z.string().min(1).optional(),
                  packagers: z.array(z.enum(["deb", "rpm", "apk", "archlinux", "ipk"])).min(1).optional(),
                  platforms: z.array(z.string().min(1)).min(1).optional(),
                  dir: z.string().min(1).optional(),
                  fileName: z.string().min(1).optional(),
                })
                .strict(),
            })
            .strict(),
        ]),
      )
      .optional(),
    lane: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "a ci.green lane name: lowercase letters, digits and dashes").optional(),
    // #5149: what says a commit may be released.
    green: z.enum(["chant", "forge-checks", "none"]).optional(),
    // #5261: shell lines a single release's cut runs once the label is stamped and before anything is recorded or tagged.
    check: z.array(z.string().min(1)).optional(),
    // #5157: commands a publish runs after every target has staged and before any reveals.
    verify: z.array(z.union([z.string().min(1), z.object({ name: z.string().min(1).optional(), run: z.string().min(1) }).strict()])).optional(),
    // #5165: workspace members a train publish reveals before this one, beside what the targets' names say.
    dependsOn: z.array(z.string().min(1)).optional(),
    // #5134: tag prefixes of releases cut before members had ledgers, read as a last release by `chant release changed`.
    legacyTags: z.array(z.string().min(1)).optional(),
    // #5191: what a breaking change does to a 0.x version when the label comes from commits.
    breakingOnZero: z.enum(["minor", "major"]).optional(),
    // #5271: paths outside a train member, relative to it, whose changes release it too.
    sources: z.array(z.string().min(1)).min(1).optional(),
    // #5150: the tag a cut makes, as a template, and the floating tag a publish moves.
    tag: z.union([z.string().min(1), z.object({ name: z.string().min(1), floating: z.string().min(1).optional() }).strict()]).optional(),
    // #5164: Sigstore signatures and SLSA provenance at publish; on under the supply-chain group unless false. #5458: keyless or a key.
    signing: SigningConfigSchema.optional(),
    // #5446: the vulnerability scan before the stage; on under the supply-chain group unless false.
    scan: z.union([z.boolean(), z.object({ db: z.string().min(1).optional(), imageScanner: z.literal("wiz").optional(), dbMaxAgeHours: z.number().positive().optional(), schedule: z.string().regex(/^\S+(?: \S+){4}$/, "a cron expression of five fields, such as \"0 5 * * 1\"").optional() }).strict()]).optional(),
    // #4840: the label stamped into these packages' package.json at the cut and the publish.
    version: z.object({
      packages: z.array(z.string().min(1)).min(1).optional(),
      lockfile: z.union([z.string().min(1), z.literal(false)]).optional(),
      // #5155: what happens to the ranges of workspace dependencies.
      ranges: z.enum(["keep", "exact", "caret", "train"]).optional(),
      // #5156: other manifests the label goes into, by format, field or pattern.
      files: z.array(ReleaseVersionFileSchema).min(1).optional(),
    }).strict().refine((v) => v.packages !== undefined || v.files !== undefined, { message: "release.version names packages, files, or both" }).optional(),
    // #5154: a workspace root's members release as a train: the environment it is recorded for, and how it is cut and built.
    train: z.object({
      env: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "an environment name: letters, digits, dots, dashes and underscores"),
      first: z.enum(["each", "together"]).optional(),
      check: z.array(z.string().min(1)).optional(),
      buildDependencies: z.union([z.string().min(1), z.literal(false)]).optional(),
    }).strict().optional(),
    workflow: z.object({
      trigger: z.enum(["tag", "dispatch"]).optional(),
      gate: z.enum(["last-green", "head"]).optional(),
      install: z.union([z.string().min(1), z.literal(false)]).optional(),
      build: z.union([z.string().min(1), z.literal(false)]).optional(),
      chant: z.string().min(1).optional(),
      runner: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).optional(),
      // #5152: the toolchains the jobs set up, and per-platform build jobs before the cut.
      toolchains: z.union([z.array(ReleaseToolchainSchema), z.literal(false)]).optional(),
      builds: z.array(z.object({
        name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "a job name: lowercase letters, digits and dashes"),
        runner: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
        build: z.string().min(1),
        outputs: z.array(z.string().min(1)).min(1),
        install: z.union([z.string().min(1), z.literal(false)]).optional(),
        toolchains: z.union([z.array(ReleaseToolchainSchema), z.literal(false)]).optional(),
        env: z.record(z.string(), z.string()).optional(),
      }).strict()).optional(),
      after: z.array(z.string().min(1)).optional(),
      permissions: z.record(z.string(), z.enum(["read", "write"])).optional(),
      env: z.record(z.string(), z.string()).optional(),
      setup: z.array(z.union([
        z.object({ uses: z.string().min(1), with: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(), env: z.record(z.string(), z.string()).optional() }).strict(),
        z.object({ run: z.string().min(1), env: z.record(z.string(), z.string()).optional() }).strict(),
      ])).optional(),
      file: z.string().regex(/^[^/][^\0]*$/, "a path from the repository root").refine((f) => !f.split("/").includes(".."), "a path inside the repository").optional(),
      // #5161: chant release doctor before the cut (dispatch, default on) or the publish (tag, opt in).
      doctor: z.boolean().optional(),
    }).strict().optional(),
  }).optional(),
  // Strict: a misspelt key here would leave Ops on the local runtime with
  // nothing said (#2523).
  run: z.object({
    on: z.string().min(1).optional(),
  }).strict().optional(),
  sbom: z.object({
    format: z.enum(["spdx", "cyclonedx"]).optional(),
    enabled: z.boolean().optional(),
  }).optional(),
  signing: z.object({
    keyless: z.boolean().optional(),
    oidcIssuer: z.string().min(1).optional(),
    identity: z.string().min(1).optional(),
    identityIsRegexp: z.boolean().optional(),
    key: z.string().min(1).optional(),
  }).optional(),
  vulnPolicy: z.object({
    failSeverity: z.enum(["critical", "high", "medium", "low", "negligible", "unknown"]).optional(),
    fixableOnly: z.boolean().optional(),
    warnSeverity: z.enum(["critical", "high", "medium", "low", "negligible", "unknown"]).optional(),
    failOnLicense: z.boolean().optional(),
    failOnUnknownSeverity: z.boolean().optional(),
    failOnKev: z.boolean().optional(),
    failEpssAtOrAbove: z.number().min(0).max(1).optional(),
    warnEpssAtOrAbove: z.number().min(0).max(1).optional(),
    exploitabilityFixableOnly: z.boolean().optional(),
    license: z.object({
      allow: z.array(z.string()).optional(),
      deny: z.array(z.string()).optional(),
    }).optional(),
    scanner: z.enum(["grype", "trivy"]).optional(),
    vexSources: z.array(z.string()).optional(),
  }).optional(),
  knowledge: z.object({
    dir: z.string().min(1).optional(),
  }).optional(),
  codegen: z.object({
    outDir: z.string().min(1).optional(),
  }).strict().optional(),
  decide: decideConfigSchema.optional(),
  exclude: z.array(z.string().min(1)).optional(),
  include: z.array(z.string().min(1)).optional(),
  rootOnly: z.boolean().optional(),
  // Strict: a misspelt key would send snapshots somewhere nobody looks (#4519).
  snapshots: z.discriminatedUnion("store", [
    z.object({ store: z.literal("git-ref"), ref: z.string().regex(/^refs\/chant\//).optional(), readOrphanBranch: z.boolean().optional() }).strict(),
    z.object({ store: z.literal("orphan-branch") }).strict(),
    z.object({ store: z.literal("local"), dir: z.string().min(1).optional() }).strict(),
    z.object({ store: z.literal("s3"), ...S3StoreSettingsShape }).strict(),
    z.object({ store: z.literal("none") }).strict(),
  ]).optional(),
  observationBaseline: z.object({
    store: z.enum(["file", "git-ref", "s3", "none"]),
    dir: z.string().min(1).optional(),
    ref: z.string().regex(/^refs\/chant\//).optional(),
    s3: z.object(S3StoreSettingsShape).strict().optional(),
  }).strict().optional(),
}).passthrough();

/**
 * Top-level chant project configuration.
 *
 * Loaded from `chant.config.ts` (preferred) or `chant.config.json`.
 */
export interface ChantConfig {
  /**
   * Lexicons to load. A bare name (`"aws"`) loads the package
   * `@intentius/chant-lexicon-aws`. `{ name, module }` (#2520) loads a
   * project-local lexicon from a module path, resolved against the directory
   * holding this config; see `./lexicon-module.ts`. An optional `root`
   * (chant#2590) names the directory holding the lexicon's other files.
   *
   * Once loaded, this holds names only: the loader replaces each
   * `{ name, module }` entry with its name and records the path in
   * {@link ChantConfig.lexiconModules}.
   */
  lexicons?: LexiconDeclaration[];

  /**
   * Set by the config loader, never written by hand: each path-declared
   * lexicon's name mapped to its absolute module path. Absent when every
   * `lexicons` entry is a bare name.
   */
  lexiconModules?: Record<string, string>;

  /**
   * Capability plugin package names to load in addition to the built-in
   * starter set (e.g. ["acme"] loads `@intentius/chant-capability-acme`),
   * mirroring `lexicons` — see {@link CapabilityPlugin} in
   * `./components/capability-plugin.ts` and `buildCapabilityRegistry` in
   * `./components/capability-plugin-loader.ts` (#559, epic #551). The
   * built-in starter verb set (`./components/starter-plugin.ts`) is always
   * loaded regardless of this field.
   */
  capabilities?: string[];

  /**
   * Declared environments (e.g. `["staging", "prod"]`). An entry is either a
   * bare name (unchanged since always) or `{ name, endpoint }` (#1166) when
   * that environment's `--live` reads should target a specific endpoint —
   * a local emulator like Floci (`{ name: "floci", endpoint:
   * "http://localhost:4566" }`) chief among them. See {@link
   * environmentEndpoint} and `./live-endpoint.ts`'s `applyLiveEndpoint`, which
   * injects the declared endpoint into the ambient env var each observing
   * lexicon's CLI shell-out reads (e.g. `AWS_ENDPOINT_URL`) — unless that var
   * is already set, in which case the ambient value always wins.
   */
  environments?: EnvironmentDeclaration[];

  /**
   * Directory (relative to the project root) that holds the chant infrastructure
   * source. Lifecycle commands (`snapshot`/`diff`/`plan`) build from here instead
   * of the project root, so a mixed-layout project — chant `src/` alongside app
   * code that has import side effects — can scope the build to just the infra.
   * Defaults to "." (the project root). The `--src` flag overrides it.
   *
   * #4794: every command that picks a source directory (`chant build`, the
   * release compile, `chant lifecycle`, `graph`, `search`, `components`, the
   * lexicon commands) reads it through {@link resolveSourceDir}. A root build,
   * one with no `sourceDir`, leaves a top-level `scripts/` directory out
   * ({@link ROOT_SOURCE_EXCLUDES}) unless `include` brings it back.
   */
  sourceDir?: string;

  /**
   * Multi-stack projects: the independently-deployed CloudFormation stacks this
   * project comprises, each built from its own source directory. When set,
   * lifecycle commands (`snapshot`/`diff`) iterate every stack — building each
   * `src` scoped (so its logical ids match what that stack actually deploys) and
   * observing it against its own live stack `name` — instead of assuming one
   * stack per environment. Leave unset for a single-stack project (the default:
   * one build from `sourceDir`/root, observed as the stack named after the
   * environment). See {@link resolveStackTargets}.
   */
  stacks?: Array<{
    /** The deployed CloudFormation stack name (what `cfn-deploy` targets). */
    name: string;
    /** Source directory to build for this stack, relative to the project root. */
    src: string;
    /** AWS region this stack is deployed in (multi-region estates). When set,
     * observation/enrichment target this region instead of the ambient one. */
    region?: string;
  }>;

  /** Lint configuration (rules, extends, overrides, plugins) */
  lint?: LintConfig;

  /**
   * How `chant graph` treats lint errors (INTENTIUS/behold#919).
   *
   * `"gate"` (the default) refuses to emit the entity graph for source that
   * fails `chant lint`: the graph stands for source chant will build.
   * `"report"` emits it anyway and carries every lint finding on the IR's
   * `meta.lint`, for a project that only reads source it did not author. The
   * reader project `chant workspace graph` writes for a terraform or choudoufu
   * member sets it, and so does behold's scratch project for a bare Terraform
   * folder: an error-severity finding there describes the estate, and the
   * person needs the picture to look at it. A chant older than the key
   * ignores it and gates as before.
   */
  graph?: {
    lint?: "gate" | "report";
    /**
     * A graph reader module (#4413): when set, `chant graph --format ir` loads
     * `module` (an absolute path to an ES module whose default export is
     * `(input: { dir, config }) => GraphIR`) and prints what it returns,
     * instead of discovering lexicon entities. The reader project
     * `chant workspace graph` writes for a kind whose `graph.reader` names a
     * module sets it. A chant older than the key ignores it.
     */
    reader?: {
      module: string;
      config?: Record<string, unknown>;
    };
  };

  /**
   * Telemetry attribution (#2558, D22): lexicons that declare workloads stamp
   * resource attributes (`chant.workspace`, `chant.member`, `chant.decl`,
   * `service.name`, `deployment.environment.name`) as `OTEL_*` environment
   * variables. Inside a workspace this is on; `attribution: false` turns it
   * off. Outside a workspace it is off, and `attribution: true` turns it on
   * with the attributes that need no workspace. See `./telemetry-attribution.ts`.
   */
  telemetry?: {
    attribution?: boolean;
  };

  /**
   * Opt-in cloud-side ownership marking. When `stack` is set (and `enabled`
   * is not false), the serializer stamps a chant ownership marker carrying
   * this stack/env identity onto every supported resource. See {@link
   * resolveOwnershipMarker}.
   */
  ownership?: {
    /** Stack identity stamped onto resources (required to enable stamping). */
    stack?: string;
    /**
     * Optional environment identity. Either a literal, or a reference to one
     * of this project's declared `buildParams` (`{ param: "env" }`), in which
     * case the marker takes whatever value that parameter resolves to for the
     * build — the same value `params.env` reads in source (#1396). A
     * reference is the only way to make the marker follow `--param env=prod`:
     * the config is evaluated before build parameters exist, so a literal
     * computed from `process.env` here and a parameter mapped to the same
     * variable are two sources of truth that nothing keeps in step.
     */
    env?: OwnershipEnv;
    /** Set false to disable stamping even when `stack` is present. */
    enabled?: boolean;
  };

  /**
   * `chant build` behavior toggles (#1022, epic #1019).
   */
  build?: {
    /**
     * Fold source modules statically instead of importing/running them,
     * falling back to run per-file for anything the folder can't represent.
     * DEFAULT `true` since chant #1134 — set `false` to make this project
     * run every module (the pre-#1134 behavior). The `--fold`/`--no-fold`
     * CLI flags override this per-invocation in either direction. See
     * {@link resolveFoldEnabled}.
     */
    fold?: boolean;

    /**
     * chant #1045 Phase 2 — opt-in: run-fallback source files (or, when
     * `fold` above isn't set, every file) execute together, isolated, in one
     * sandboxed child process instead of in-process. Default `false`. The
     * `--sandbox` CLI flag overrides this per-invocation (a flag of `true`
     * always wins; the flag cannot force sandboxing *off* when this is
     * `true`). See {@link resolveSandboxEnabled}.
     */
    sandbox?: boolean;
  };

  /**
   * Build-time parameters (#1064) — values supplied to `chant build` (a
   * `--param name=value` flag, a `--params-file` JSON file, or a declared
   * `env` var mapping) and bound to `params.<name>` (`@intentius/chant/params`)
   * for source to reference, instead of reading `process.env` at module
   * scope. Distinct from the deploy-time `Parameter` class
   * (`lexicons/aws/src/parameter.ts`, a CloudFormation `Parameters:` entry
   * that resolves at stack deploy) — a build-time parameter resolves before
   * the template is even synthesized, so it can change which resources are
   * produced at all (e.g. a tier selecting `light` vs `production`). See
   * {@link resolveBuildParams} in `./build-params.ts`.
   */
  buildParams?: BuildParamsConfig;

  /**
   * Release-ledger recording behavior (#597, epic #551). Auto-emitting a
   * release record on a successful `chant run --components <name> --env
   * <env>` deploy is ON by default — this is opt-**out**, not opt-in, per
   * #597's "populate the ledger by construction." See {@link
   * resolveAutoReleaseDisabled}.
   */
  release?: {
    /** Set false to disable auto-emitting a release record after a successful component deploy project-wide. The `--no-release-record` CLI flag overrides this per-invocation. */
    autoRecord?: boolean;
    /**
     * Where `chant release publish` publishes a cut release (#4047): npm
     * packages, an image in an OCI registry, release assets on a forge. Run in
     * the order given. See ./lifecycle/publish-declaration.ts.
     */
    publish?: PublishDeclaration[];
    /**
     * Images the cut builds before the release's build command (#4657): each
     * `build` writes the OCI archive at `archive`, and the cut records its
     * digest and hands every digest to the build through `CHANT_RELEASE_DIGESTS`,
     * so a package can pin the images it ships with. An `oci` target pushes
     * the archive. An entry may name a `dockerfile` (with `context`,
     * `platforms`, `archive`, `prepare` and `args`) in place of `build`, and
     * chant runs the reproducible build itself (#4819, #4908). See
     * ./lifecycle/release-images.ts.
     */
    images?: import("./lifecycle/release-images").ReleaseImageDeclaration[];
    /**
     * Files the cut builds once (#5151): a command's outputs, per platform
     * and packed into archives when asked, what goreleaser writes in snapshot
     * mode, checksums files, and (#5183) files a build job on another runner
     * wrote before the cut. The release records each file's digest, and
     * a publish target refuses a file that differs. See
     * ./lifecycle/release-artifacts.ts.
     */
    artifacts?: import("./lifecycle/release-artifacts").ReleaseArtifactDeclaration[];
    /**
     * The green lane `chant release cut` and `chant release candidates` check
     * when `--lane` is not given (#4692): one `ci.green.lanes` declares in
     * chant.workspace.json. The commit must then carry `ci/green-<lane>/<sha>`
     * rather than `ci/green/<sha>`.
     */
    lane?: string;
    /**
     * What says a commit may be released (#5149): `chant`, a `ci/green/<sha>`
     * tag as `chant ci` writes it; `forge-checks`, the commit's checks on the
     * forge passed; `none`, nothing, with a warning, refused under the
     * `supply-chain` and `verified-releases` security groups and a release
     * gate. Default `chant` when chant.workspace.json declares `ci.green` or
     * the repository holds `ci/green/` tags, else `forge-checks`. See ./lifecycle/release-green.ts.
     */
    green?: import("./lifecycle/release-green").ReleaseGreenSource;
    /**
     * Shell lines `chant release cut` runs (#5261), with or without `--yes`,
     * once the label is stamped and the release's builds have run, and before
     * any environment is compiled or anything recorded or tagged, with
     * `CHANT_RELEASE_LABEL` and `CHANT_RELEASE_COMMIT` set. One that fails
     * refuses the cut with `release-check-failed`. A train's checks are
     * `release.train.check`.
     */
    check?: string[];
    /**
     * Commands `chant release publish` and `chant workspace train publish`
     * run after every target has staged and before any reveals (#5157), with
     * the staged references in the environment (`CHANT_STAGED`,
     * `CHANT_STAGED_NPM`, `CHANT_STAGED_IMAGES`, ...). One that fails stops
     * the publish with nothing visible. See ./lifecycle/publish-verify.ts.
     */
    verify?: import("./lifecycle/publish-verify").ReleaseVerifyDeclaration[];
    /**
     * Workspace members whose releases `chant workspace train publish` puts
     * in an earlier layer than this one's (#5165), for a dependency the
     * targets' manifests don't show, such as an image that bundles another
     * member's package. Each is a member's name in chant.workspace.json. See
     * ./workspace/train-publish.ts.
     */
    dependsOn?: string[];
    /**
     * Tag prefixes of releases cut before members had ledgers (#5134), such as
     * `release/npm/` and `chant-v`. `chant release changed` and `chant release
     * next` read the newest `<prefix><version>` tag as a member's last release
     * when its ledger has no cut (#5200). Read from the member's own config and
     * from its workspace root's.
     */
    legacyTags?: string[];
    /**
     * What a breaking commit does to a 0.x version when `chant release next`
     * (and `release changed`) take the bump from commits (#5191): `minor`
     * (the default) bumps minor, and a feature then bumps patch; `major`
     * makes it 1.0.0. An intent file or a typed level of `major` gives 1.0.0
     * either way.
     */
    breakingOnZero?: "minor" | "major";
    /**
     * Paths beside the member's own directory whose changes release it
     * (#5271), relative to the member: a member at `release/web-image` that
     * builds the root's Dockerfile names `["../.."]`. `chant release changed`
     * takes a member whose own directory or any of these paths changed since
     * its last release. A path may leave the member with `..`, inside the
     * repository.
     */
    sources?: string[];
    /**
     * The tag `chant release cut` makes (#5150), as a template: `v{version}`,
     * `cli-v{version}`, `{member}/v{version}` or `{path}/v{version}`. The
     * object form adds `floating`, such as `v{major}`, a tag `chant release
     * publish` moves to the release once every target has revealed. Unset,
     * the tag is `release/<label>`, or `release/<member>/<label>` in a
     * workspace member. See ./lifecycle/release-tag.ts.
     */
    tag?: import("./lifecycle/release-tag").ReleaseTagConfig;
    /**
     * The package directories whose `package.json` the release stamps with
     * its label (#4840), so the version needs no commit: the cut stamps them
     * before it builds the images and runs the build and puts them back, and
     * the publish job stamps them with `chant release stamp <label>` before
     * its build. The lockfile's entries for them follow (`lockfile`, default
     * `package-lock.json` when there is one). `ranges` (#5155) sets each
     * workspace dependency's range to the label the release or a train gives
     * that package. `files` (#5156) names other manifests the label goes
     * into: Cargo.toml, pyproject.toml, Chart.yaml, server.json, krew and
     * Artifact Hub manifests, a field, or a pattern. See
     * ./lifecycle/release-version.ts.
     */
    version?: import("./lifecycle/release-version").ReleaseVersionConfig;
    /**
     * Sigstore signing at publish (#5164): `true`, or `{ identity, issuer }`
     * to name the certificate identity (a regular expression) and OIDC issuer
     * `chant release verify --sigstore` expects, signs images and forge assets
     * keylessly with the CI job's OIDC token and adds SLSA provenance. On by
     * default under the `supply-chain` group; `false` turns it off there.
     * `{ key, publicKey }` signs with a cosign key instead (#5458). See
     * ./lifecycle/signing-config.ts and ./lifecycle/publish-signing.ts.
     */
    signing?: import("./lifecycle/signing-config").SigningConfig;
    /**
     * The vulnerability scan before the stage (#5446): `true`, or `{ db }` to
     * read the scanner's database from that directory without updating it.
     * `{ imageScanner: "wiz" }` scans each image with the Wiz CLI in place of
     * grype (#5451). Every image a target pushes, scanned through an SBOM of its layers, and
     * every SBOM the publish attaches goes through the gate `vulnPolicy`
     * configures, and a blocking finding stops the publish before anything is
     * pushed. `chant release cut` runs the same scan before it records or
     * tags the release (./lifecycle/release-cut-scan.ts). On by default under the `supply-chain` group; `false` turns it
     * off there. `{ dbMaxAgeHours }` refuses a publish whose scanner database
     * was built longer ago than that (`publish-scan-db-stale`, #5464); under a
     * security profile the shorter of it and the profile's hours applies. See
     * ./lifecycle/publish-scan.ts.
     */
    scan?: import("./lifecycle/publish-scan").ReleaseScanConfig;
    /**
     * The members of this workspace root release as a train (#5154): `chant
     * workspace train cut <env>` picks the members `chant release changed`
     * lists, labels each past every version it already has, cuts them,
     * records the train and pushes the tags; `chant workspace train prepare`
     * and `train publish` publish it. With `release.workflow`, `chant release
     * workflow` renders the whole train. See ./workspace/train-cut.ts.
     */
    train?: import("./workspace/train-cut").ReleaseTrainConfig;
    /**
     * The release pipeline `chant release workflow` writes (#4656): a
     * dispatched release with gate, cut, publish and post-release jobs, the
     * install and build commands, and the steps after the publish. See
     * {@link import("./workspace/release-workflow").ReleasePipelineConfig}.
     */
    workflow?: import("./workspace/release-workflow").ReleasePipelineConfig;
  };

  /** Defaults for `chant run` and its subcommands (#2523). */
  run?: {
    /**
     * The runtime that hosts this project's Op runs when `--on` is not
     * given: a configured lexicon that declares an `opRuntime`, or `"local"`.
     * `--on` overrides it, and `--on local` selects the built-in runtime.
     */
    on?: string;
  };

  /**
   * Project-wide SBOM generation defaults (#606, epic #551 follow-up to
   * #564/#568). Consumed by the `generate-sbom` capability
   * (./components/verbs/sbom.ts) via {@link resolveSbomFormat} — a
   * component's own `build.sbom.format` (see `BuildSpec` in
   * ./components/component.ts) always wins over this project default when
   * set, mirroring how `ownership`/`release` are project-wide defaults a
   * more specific caller can override.
   */
  sbom?: {
    /** Default SBOM format for every `generate-sbom` step that doesn't specify its own. Defaults to `DEFAULT_SBOM_FORMAT` ("spdx", see ./components/verbs/sbom-generator.ts) when unset — BuildKit natively emits SPDX attestations for images. */
    format?: SbomFormat;
    /** Set false to opt this project out of SBOM generation entirely — components composing a `generate-sbom` step still run it explicitly, but this is the project-wide switch a component author can point to when deciding whether to include the step at all. Purely advisory: `generate-sbom` has no implicit/automatic invocation to suppress (a component's composition always decides), so this flag has no effect unless a component's own authoring code reads it. */
    enabled?: boolean;
  };

  /**
   * Project-wide signing/verification defaults (#622, epic #551 follow-up to
   * #614's reproducibility/provenance material). Consumed by
   * `./components/verbs/sign.ts`'s `sign`/`attest-provenance` capabilities and
   * `./components/verbs/verify.ts`'s `verify` gate via {@link
   * resolveSigningDefaults}. **Keyless is the default** — `keyless: false`
   * plus `key` is the opt-in override for a team with an existing KMS/file
   * key policy (see `./components/verbs/sign.ts`'s module doc for why keyless
   * is never something a beginner has to turn on). `oidcIssuer`/`identity`
   * are the one identity-setup step #622 asks projects to document: the
   * expected signer for `verify`'s identity policy (e.g. GitHub Actions'
   * OIDC issuer + a workflow ref).
   */
  signing?: {
    /** Set false only alongside `key` to opt into key-based signing instead of the keyless default. Omit (or leave `true`) for the default keyless flow. */
    keyless?: boolean;
    /** Expected OIDC issuer for keyless signing/verification (e.g. `"https://token.actions.githubusercontent.com"` for GitHub Actions). Required for `verify`'s identity policy; optional for `sign`/`attest-provenance`, which can rely on cosign's own ambient OIDC detection in CI. */
    oidcIssuer?: string;
    /** Expected signer identity (e.g. a workflow ref URI) `verify` checks the certificate against. Required for `verify`'s identity policy. */
    identity?: string;
    /** Treat `identity` as a regexp rather than a literal match — see `IdentityPolicy.identityIsRegexp` in `./components/verbs/verify.ts`. */
    identityIsRegexp?: boolean;
    /** Opt-in key-based override (a path, or `kms://`/`awskms://`/... reference) for `sign`/`attest-provenance`/`verify` alike. Presence alone does not disable keyless — pair with `keyless: false` for clarity, though a capability call that explicitly sets its own `key`/`policy.key` always wins over this project default either way. */
    key?: string;
  };

  /**
   * Project-wide vulnerability/license policy-gate defaults (#626, epic #551
   * supply-chain follow-up to the SBOM stack). Consumed by
   * `./components/verbs/vuln-gate.ts`'s `vuln-gate` capability via {@link
   * resolveVulnPolicy}. **Beginner-safe defaults** (see `DEFAULT_VULN_POLICY`
   * in `./components/verbs/vuln-gate.ts`): block only `critical` + `fixable` +
   * not-VEX-suppressed findings, warn on `high`, license report-only. Every
   * field here overrides one of those defaults.
   */
  vulnPolicy?: {
    /** Minimum severity that FAILS the gate. Default `"critical"`. */
    failSeverity?: Severity;
    /** Only fixable findings at/above `failSeverity` block. Default `true`. */
    fixableOnly?: boolean;
    /** Minimum severity reported as a warning. Default `"high"`. */
    warnSeverity?: Severity;
    /** Block on a license violation (else report-only). Default `false`. */
    failOnLicense?: boolean;
    /** Block on an `unknown`-severity finding (always warned regardless). Default `false`. */
    failOnUnknownSeverity?: boolean;
    /** Block any finding in the CISA KEV catalog, regardless of severity. Default `false`. */
    failOnKev?: boolean;
    /** Block when EPSS is at or above this (0.0–1.0). Omit to ignore EPSS. */
    failEpssAtOrAbove?: number;
    /** Warn (not block) at or above this EPSS. Omit to ignore. */
    warnEpssAtOrAbove?: number;
    /** Apply `fixableOnly` to exploitability blocks too. Default `true`. */
    exploitabilityFixableOnly?: boolean;
    /** License allow/deny lists evaluated against the SBOM's declared licenses. */
    license?: { allow?: string[]; deny?: string[] };
    /** Which real scanner a `ProcessRunner`-backed `vuln-gate`/`scan-vulnerabilities` shells out to. Default `"grype"`. Read where the capability/scanner is constructed. */
    scanner?: "grype" | "trivy";
    /** Default VEX document paths (OpenVEX/CycloneDX) applied to every gate. Read where the gate step is composed. */
    vexSources?: string[];
  };

  /**
   * OKF knowledge bundle location (#1864, design #1059, epic #1057) — the
   * *input* side of `chant explain --format okf` (#1058): a project may
   * author knowledge as an OKF v0.2 bundle (a directory of markdown files
   * with YAML frontmatter) that `./okf-read.ts`'s `loadOkfBundle` reads and
   * binds to discovered entities via each concept's `binds` frontmatter key.
   * Convention-first: `knowledge/` beside `chant.config.ts` is used when this
   * is unset. Set `dir` only when that name is already taken by something
   * else in the project. See {@link resolveKnowledgeDir}.
   */
  knowledge?: {
    /** Bundle directory, relative to the project root. Defaults to `"knowledge"`. */
    dir?: string;
  };

  /**
   * Project-local code generation (`chant generate`): where lexicons write
   * the typed code they generate from sources this config declares, such as
   * the k8s lexicon's `k8s.crds` and helm's `helm.charts`. Each lexicon
   * writes to its own subdirectory, `<outDir>/<lexicon>/`. The output is
   * meant to be committed, and `chant build` fails when it no longer matches
   * the declared sources.
   */
  codegen?: {
    /** Output directory, relative to the project root. Defaults to `"src/generated"`. */
    outDir?: string;
  };

  /**
   * The backends the `decide` Op activity calls (#2828): backend name, as a
   * decision point's model decider names it, to `{ url, key?, timeoutMs? }`.
   * A key is `{ env }` or a brokered capability, never a literal (SYS001). A
   * `decide` step's own `backends` take the place of these. See
   * `./op/decide-config.ts`.
   */
  decide?: DecideConfig;

  /**
   * Globs, relative to the directory holding this config, naming files that
   * source discovery must skip (#2519): `build`, `lint`, `list`, `explain`
   * and every other command that walks the project for declarations never
   * import or lint a matching file. A pattern matches a file when it matches
   * the file's path or the path of any directory above it, so `"ops"` and
   * `"ops/**"` both skip everything under `ops/`. Matched with picomatch,
   * dot files included. Op discovery and component discovery honour it too
   * (#2527). See `./discovery/walk.ts`.
   */
  exclude?: string[];

  /**
   * Globs that re-admit files {@link exclude} would skip, and, since #2527,
   * files the discovery walk skips by default: dot-directories, `dist`,
   * git-ignored paths and child projects. `include` always wins over
   * `exclude`, and it never narrows discovery on its own: a file nothing
   * skips is discovered whether or not it matches an `include`. It never
   * re-admits `node_modules`, `.git`, test files, workspace members, or
   * files carrying the generated or skip marker.
   */
  include?: string[];

  /**
   * Lets `chant build` and `chant lint` run on this project when it is the
   * root of a declared workspace (#2537, #2524 D0). Without it, or the
   * `--root-only` flag, both commands refuse there with `WSP000` and point to
   * `chant workspace build` and `lint`. With it they act on the root project
   * alone. Member directories and example-group matches are left out of
   * discovery either way, as they are for every walk under a declaration
   * (#2527, `workspaceMemberDirs` in `./discovery/walk.ts`). It means nothing
   * in a project with no `chant.workspace.json`.
   */
  rootOnly?: boolean;

  /**
   * Where snapshots and every other index are kept (#4519): `git-ref`
   * (default, `refs/chant/snapshots`, still reading `chant/lifecycle` for
   * snapshots written before), `local` (a directory), `s3` (a bucket under a
   * prefix), `none`, or `orphan-branch` (read-only). `CHANT_SNAPSHOT_STORE`
   * and its companions override it. See `./lifecycle/snapshot-store.ts`.
   */
  snapshots?: import("./lifecycle/snapshot-store").SnapshotStoreConfig;

  /**
   * Where accepted observation deviations are kept (#4519): `file` (default,
   * `.chant/observation-baseline/<env>.json`, committed and reviewed),
   * `git-ref`, `s3` or `none`. See `./lifecycle/observation-baseline.ts`.
   */
  observationBaseline?: import("./lifecycle/observation-baseline").ObservationBaselineStoreConfig;
}

/**
 * Resolved project configuration with metadata about how it was loaded.
 */
/**
 * A configuration as the loader returns it. `lexicons` holds names only: each
 * `{ name, module }` entry has been replaced by its name and its path moved
 * to `lexiconModules` (chant #2520), so a reader of a loaded config never
 * sees the object form.
 */
export type LoadedChantConfig = Omit<ChantConfig, "lexicons"> & { lexicons?: string[] };

export interface ResolvedConfig {
  /** The loaded configuration */
  config: LoadedChantConfig;

  /** Path to the config file that was loaded, or undefined if defaults */
  configPath?: string;
}

/**
 * Default configuration when no config file exists.
 */
export const DEFAULT_CHANT_CONFIG: LoadedChantConfig = {};

/**
 * Load project configuration from a directory.
 *
 * Tries `chant.config.ts` first, then `chant.config.json`. Returns default
 * config if neither exists.
 *
 * chant #1113 — `chant.config.ts` is project-authored code, so *where* it is
 * evaluated is a security question, and the answer is
 * `./config-sandbox.ts`'s: in a sandboxed child when this process was armed by
 * `chant build --sandbox`, in-process (exactly as before) otherwise. Either
 * way the result is the same plain configuration object, and validation
 * ({@link normalizeConfig}) happens here, in the trusted process.
 * `chant.config.json` is data, not code — it is parsed in-process under
 * `--sandbox` too, because there is nothing to execute.
 *
 * `fresh` re-evaluates `chant.config.ts` instead of taking the module the
 * process already loaded, for a release step that must see the file as it is
 * now. Modules the config imports stay cached.
 */
export async function loadChantConfig(dir: string, opts: { fresh?: boolean } = {}): Promise<ResolvedConfig> {
  // Try chant.config.ts first
  const tsPath = join(dir, "chant.config.ts");
  if (existsSync(tsPath)) {
    const config = await evaluateProjectConfig(tsPath, dir, opts.fresh);
    return { config: normalizeConfig(config as Record<string, unknown>, tsPath), configPath: tsPath };
  }

  // Fall back to chant.config.json
  const jsonPath = join(dir, "chant.config.json");
  if (existsSync(jsonPath)) {
    const { readFileSync } = await import("fs");
    const content = readFileSync(jsonPath, "utf-8");
    const parsed = JSON.parse(content);
    // The lint section is read as `chant lint` and `chant audit` read it, whichever shape the file uses (./lint/config-shape.ts).
    const lint = typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? lintSectionOf(parsed, jsonPath) : undefined;
    return { config: normalizeConfig(lint === undefined ? parsed : { ...parsed, lint }, jsonPath), configPath: jsonPath };
  }

  return { config: DEFAULT_CHANT_CONFIG };
}

/**
 * Load project configuration by walking up from `startDir` to the project
 * root (chant #1117), instead of trying only `startDir` itself.
 *
 * `chant build src/<stack>` (and anything else invoked with a subdirectory —
 * `lint.policies`' `evaluateProjectPolicies`, `--components --generate`)
 * builds scoped to that subdirectory, but `chant.config.ts` almost always
 * lives at the project root, one or more levels up. Before this, callers
 * either read `startDir` alone or bolted on a single `dirname()` fallback —
 * fine for a one-level-deep stack, silently blind to anything deeper
 * (a `src/<stack>` layout is exactly one level too deep: `buildParams`' declared
 * `env:` mappings never resolved, so the env vars they named were inert under
 * every `npm run synth:*` for two releases). Uses the same walk `chant
 * lint`/`chant graph` already used ({@link findProjectConfig},
 * shared with `./lint/config.ts`'s `findProjectRoot`) — one config-discovery
 * contract for the whole CLI.
 *
 * chant #1502 — a lint-scoping fragment does not end the walk. The convention
 * of a `src/chant.config.json` holding only `extends`/`rules` (cc-aws-canonical
 * and most of examples/) sits BETWEEN the build directory and the real
 * `chant.config.ts`, and stopping there re-introduced the exact silent
 * fallback this walk exists to prevent: `chant build src` resolved the
 * fragment, found no `ownership`, and built unstamped manifests that every
 * owned-scoped live read then withheld. A fragment is skipped, not merged —
 * lint resolution keeps its own nearest-wins walk untouched, and a JSON
 * config declaring any project-level key still wins where it stands.
 */
export async function loadChantConfigUpward(startDir: string): Promise<ResolvedConfig> {
  const { dir, configPath } = findProjectConfigPastFragments(startDir);
  if (configPath) warnIfFragmentShadowsProjectConfig(configPath);
  return loadChantConfig(dir);
}

/** The walk {@link loadChantConfigUpward} makes, lint-only fragments skipped, without its warning. */
export function findProjectConfigPastFragments(startDir: string): { dir: string; configPath?: string } {
  let { dir, configPath } = findProjectConfig(startDir);
  while (configPath && isLintOnlyFragment(configPath)) {
    const parent = dirname(dir);
    if (parent === dir) break;
    ({ dir, configPath } = findProjectConfig(parent));
  }
  return { dir, configPath };
}

/**
 * The source directory a project's config names, relative to the project
 * root: `sourceDir`, else "." (#4794). The relative half of
 * {@link resolveSourceDir}, for a caller that names a path inside the
 * project (a rollback's `git checkout -- <dir>`).
 */
export function configuredSourceDir(config: { sourceDir?: unknown } | undefined): string {
  return typeof config?.sourceDir === "string" && config.sourceDir !== "" ? config.sourceDir : ".";
}

/**
 * The one source-dir rule (#4794): the directory a command builds a
 * project's declarations from, absolute. `explicit` (a `--src` flag or a path
 * argument) wins, resolved against `projectDir`; else the config's
 * `sourceDir`; else the project root. There is no `src` fallback: a project
 * whose declarations live in `src/` beside other code says so with
 * `sourceDir: "src"`. A root build leaves out {@link ROOT_SOURCE_EXCLUDES}.
 */
export function resolveSourceDir(projectDir: string, config: { sourceDir?: unknown } | undefined, explicit?: string): string {
  return resolve(projectDir, explicit ?? configuredSourceDir(config));
}

/**
 * The top-level directories a root build leaves out (#4794): a project with
 * no `sourceDir`, built from its own root, does not load `scripts/`, where a
 * script that runs on load (prints and exits) would take the build's place,
 * nor `migrations/` (#4921), whose `.sql` files are `ALTER`s of objects
 * declared elsewhere and whose backfill scripts run on load too. Matched
 * against the path relative to the project root, so only the project's own
 * top-level directories are skipped. The config's `include` brings one back.
 * Test and spec files are left out of every build already
 * (`isSourceFileName`).
 */
export const ROOT_SOURCE_EXCLUDES: readonly string[] = ["scripts", "migrations"];

/** A project's discovery globs (#2519) and the directory they are relative to. */
export interface DiscoveryGlobs {
  /** The directory holding the config that declared the globs. */
  root: string;
  exclude: string[];
  include: string[];
}

/**
 * The `exclude`/`include` globs of the project `startDir` belongs to, found by
 * the same upward walk as {@link loadChantConfigUpward}. `undefined` when the
 * project declares neither. `include` re-admits what `exclude` skips, and
 * also what the discovery walk skips by default (#2527), so it means
 * something on its own.
 *
 * A config that fails to load is left to the command's own config load to
 * report, so discovery keeps working where it did before, unless the failure
 * is in `exclude` or `include` themselves: ignoring those would discover the
 * very files the project asked to skip.
 */
export async function resolveDiscoveryGlobs(startDir: string, options: { sourceWalk?: boolean } = {}): Promise<DiscoveryGlobs | undefined> {
  const { dir, configPath } = findProjectConfigPastFragments(startDir);
  if (!configPath) return undefined;
  let config: ChantConfig;
  try {
    ({ config } = await loadChantConfig(dir));
  } catch (err) {
    if (err instanceof InvalidChantConfigError && (err.key === "exclude" || err.key === "include")) throw err;
    return undefined;
  }
  // #4794: a source walk from the root of a project with no sourceDir (a root build) leaves out ROOT_SOURCE_EXCLUDES.
  const rootBuild = options.sourceWalk === true && config.sourceDir === undefined && resolve(startDir) === resolve(dir);
  const exclude = [...(config.exclude ?? []), ...(rootBuild ? ROOT_SOURCE_EXCLUDES : [])];
  const include = config.include ?? [];
  if (exclude.length === 0 && include.length === 0) return undefined;
  return { root: dir, exclude, include };
}

/**
 * The top-level keys of `./lint/config.ts`'s `LintConfigSchema` (plus the
 * `$schema` editor convention). A `chant.config.json` whose keys all come from
 * this set is a lint-scoping fragment, not a project config — see
 * {@link loadChantConfigUpward}. `chant.config.ts` is never a fragment: it is
 * project-authored code, and inspecting it would mean evaluating it.
 */
const LINT_FRAGMENT_KEYS = new Set(["$schema", "extends", "rules", "overrides", "plugins", "policies"]);

/**
 * JSON has no comments, so a project that wants to explain why it disabled a
 * rule reaches for an underscore-prefixed key. chant #1711: both CockroachDB
 * examples carried a `_ruleNotes` object in every stack's fragment, and one
 * unrecognized key was enough to stop the walk — `chant build src/east`
 * resolved the fragment as the project config, found no `buildParams`, no
 * `ownership` and no `lexicons`, and emitted
 * `gke-crdb-east-crdb@undefined.iam.gserviceaccount.com`. Silently.
 *
 * An underscore key is a comment. It does not make a fragment a project config.
 */
const isCommentKey = (k: string): boolean => k.startsWith("_");

export function isLintOnlyFragment(configPath: string): boolean {
  if (!configPath.endsWith("chant.config.json")) return false;
  try {
    const parsed = JSON.parse(readFileSync(configPath, "utf-8")) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return false;
    const keys = Object.keys(parsed).filter((k) => !isCommentKey(k));
    return keys.length > 0 && keys.every((k) => LINT_FRAGMENT_KEYS.has(k));
  } catch {
    // Unreadable/unparseable JSON: let loadChantConfig surface the real error
    // in place rather than silently walking past it.
    return false;
  }
}

/**
 * The `chant.config.json` the walk stopped at declares no project-level key at
 * all — so it is about to be used as the project config while carrying none of
 * the things a project config exists to carry.
 *
 * The comment-key rule above fixes the case that bit (chant #1711), but the
 * hole it came from is general: any key outside {@link LINT_FRAGMENT_KEYS}
 * turns a fragment into the project config, and the consequence is a build
 * that silently loses every parameter, the ownership marker and the lexicon
 * list. This says so, naming the key responsible, instead of leaving it to be
 * discovered in the output.
 */
function warnIfFragmentShadowsProjectConfig(configPath: string): void {
  if (!configPath.endsWith("chant.config.json")) return;
  try {
    const parsed = JSON.parse(readFileSync(configPath, "utf-8")) as Record<string, unknown>;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;
    const keys = Object.keys(parsed).filter((k) => !isCommentKey(k));
    if (keys.some((k) => !LINT_FRAGMENT_KEYS.has(k)) && !keys.some((k) => PROJECT_CONFIG_KEYS.has(k))) {
      const offenders = keys.filter((k) => !LINT_FRAGMENT_KEYS.has(k));
      console.error(
        `warning: ${configPath} is being used as the project config, but declares no project-level ` +
          `key (${[...PROJECT_CONFIG_KEYS].slice(0, 4).join(", ")}, …). ` +
          `${offenders.length === 1 ? "The key" : "The keys"} ${offenders.map((k) => `"${k}"`).join(", ")} ` +
          `stopped the walk to the real one — any config above this file is being ignored. ` +
          `Prefix a comment key with "_", or move the key to the project config. (chant #1711)`,
      );
    }
  } catch {
    // Unreadable/unparseable: loadChantConfig reports it properly.
  }
}

/** Top-level keys that make a config a *project* config rather than a lint fragment. */
const PROJECT_CONFIG_KEYS = new Set(Object.keys(ChantConfigSchema.shape).filter((k) => k !== "lint"));

/**
 * Resolve the `env` half of the ownership marker (#1396). A literal is
 * returned as-is. A `{ param }` reference is looked up in this build's resolved
 * build parameters and must find one: a reference to a parameter that was
 * never declared, or that resolved to no value, throws rather than quietly
 * stamping a marker without an env — an env-less marker is exactly what lets
 * a prod deployment go unseen by `--owned` filtering scoped to prod.
 */
export function resolveOwnershipEnv(
  config: ChantConfig,
  buildParams: readonly BuildParamProvenance[] | undefined,
): string | undefined {
  const env = config.ownership?.env;
  if (!isOwnershipParamRef(env)) return env;
  const name = env.param;
  const declared = config.buildParams?.[name];
  if (!declared) {
    throw new Error(
      `ownership.env references build parameter "${name}", which chant.config.ts's buildParams does not declare`,
    );
  }
  const resolved = buildParams?.find((p) => p.name === name);
  if (!resolved) {
    throw new Error(
      `ownership.env references build parameter "${name}", which resolved to no value for this build — pass --param ${name}=<value>${declared.env ? `, set ${declared.env}` : ""}, or give it a default`,
    );
  }
  return String(resolved.value);
}

/**
 * Resolve the ownership marker to stamp from project config, or undefined when
 * ownership marking is off (no `stack`, or `enabled: false`). `buildParams` is
 * this build's resolved parameters (`resolveBuildParams`'s provenance), which
 * an `ownership.env: { param }` reference resolves against — see {@link
 * resolveOwnershipEnv}; it throws when the reference cannot be satisfied.
 */
export function resolveOwnershipMarker(
  config: ChantConfig,
  buildParams?: readonly BuildParamProvenance[],
): OwnershipMarker | undefined {
  const stack = resolveOwnershipStack(config);
  if (stack === undefined) return undefined;
  return { stack, env: resolveOwnershipEnv(config, buildParams) };
}

/**
 * The divergence #1396 is about, made loud when it cannot be removed: a
 * project whose `ownership.env` is a literal while it also declares a build
 * parameter named `env` has two answers to "which environment is this", and
 * the manifest carries both (the ownership marker from config, the labels
 * from the parameter). Returns a warning naming both values when they differ;
 * undefined when there is nothing to say (no literal, no `env` parameter, or
 * the two agree). The fix is the `{ param: "env" }` reference.
 */
export function ownershipEnvDisagreement(
  config: ChantConfig,
  buildParams: readonly BuildParamProvenance[] | undefined,
): string | undefined {
  const literal = config.ownership?.env;
  if (typeof literal !== "string") return undefined;
  if (resolveOwnershipStack(config) === undefined) return undefined;
  const param = buildParams?.find((p) => p.name === "env");
  if (!param || String(param.value) === literal) return undefined;
  return (
    `ownership.env is "${literal}" but the env build parameter resolved to ${JSON.stringify(param.value)} (${param.source}) — ` +
    `the ownership marker and params.env disagree about which environment this build is for. ` +
    `Use ownership: { env: { param: "env" } } so the marker follows the parameter.`
  );
}

/**
 * Whether auto-emitting a release-ledger record after a successful `chant
 * run --components` deploy should be skipped (#597). Opt-out, not opt-in:
 * recording happens unless the CLI's `--no-release-record` flag was passed
 * (`cliFlag`) or the project config sets `release.autoRecord: false` — the
 * flag always wins for that one invocation, regardless of config.
 */
export function resolveAutoReleaseDisabled(config: ChantConfig, cliFlag?: boolean): boolean {
  if (cliFlag) return true;
  return config.release?.autoRecord === false;
}

/**
 * Whether `chant build` should use the fold path (#1022, epic #1019)
 * instead of running each source module. DEFAULT-ON since chant #1134: fold
 * is the build path unless something turns it off. Precedence, most specific
 * wins: an explicit CLI flag (`--fold` → true, `--no-fold` → false, arriving
 * here as `cliFlag`), then the project config's `build.fold`, then the
 * default of `true`. The epic's evidence base for the flip — coverage,
 * byte-identity, and the sandbox execution boundary — is recorded on #1134
 * and #1090.
 */
export function resolveFoldEnabled(config: ChantConfig, cliFlag?: boolean): boolean {
  if (cliFlag !== undefined) return cliFlag;
  if (config.build?.fold !== undefined) return config.build.fold;
  return true;
}

/**
 * Whether `chant build` should run its run-fallback files (or, without
 * `--fold`, every file) in an isolated sandboxed child process rather than
 * in-process (chant #1045 Phase 2). Opt-in: off unless the CLI's `--sandbox`
 * flag was passed (`cliFlag`) or the project config sets `build.sandbox:
 * true` — the flag always wins for that one invocation, regardless of
 * config. Independent of {@link resolveFoldEnabled}: sandboxing without
 * folding isolates every discovered file; sandboxing with folding isolates
 * only the per-file run-fallback remainder.
 */
export function resolveSandboxEnabled(config: ChantConfig, cliFlag?: boolean): boolean {
  if (cliFlag) return true;
  return config.build?.sandbox === true;
}

/**
 * Resolve which SBOM format a `generate-sbom` step should request (#606),
 * given the project's `chant.config.ts` `sbom.format` and an optional
 * component/step-level override. Precedence, most to least specific:
 * `stepFormat` (the component's own `build.sbom.format` or an explicit
 * `generate-sbom` step input) > `config.sbom.format` (project default) >
 * `DEFAULT_SBOM_FORMAT` ("spdx", ./components/verbs/sbom-generator.ts).
 * Never hardcodes one format as *the* format — this is purely precedence
 * resolution over the two first-class formats SPDX/CycloneDX.
 */
export function resolveSbomFormat(config: ChantConfig, stepFormat?: SbomFormat): SbomFormat {
  return stepFormat ?? config.sbom?.format ?? DEFAULT_SBOM_FORMAT;
}

/**
 * Resolved signing defaults a `sign`/`attest-provenance`/`verify` capability
 * call can spread its own `keyless`/`key`/`policy` input over (#622). Shaped
 * to match `./components/verbs/sign.ts`'s `KeyBasedSigningConfig` (the `key`
 * field) and `./components/verbs/verify.ts`'s `IdentityPolicy` (`expectedIssuer`/
 * `expectedIdentity`/`identityIsRegexp`) so a caller can do
 * `{ ...resolveSigningDefaults(config).identityPolicyDefaults, ...override }`
 * without a config module import inside `./components/verbs/*` (no verb
 * module imports `../../config.ts` directly — same convention `resolveSbomFormat`'s
 * callers already follow: the orchestrator/caller resolves config, capabilities
 * stay config-free).
 */
export interface ResolvedSigningDefaults {
  /** False only when the project opted into the key-based override (`signing.keyless === false`). True (keyless) otherwise — the #622 default. */
  keyless: boolean;
  /** `./components/verbs/sign.ts`'s `KeyBasedSigningConfig`, present only when key-based signing is configured (`signing.key` set). */
  key?: { key: string };
  /** Partial `./components/verbs/verify.ts` `IdentityPolicy` fields resolved from project config — a caller still supplies any per-call override and must ensure `expectedIssuer`/`expectedIdentity` end up set before calling `verify` (config alone does not guarantee both are present). */
  identityPolicyDefaults: {
    expectedIssuer?: string;
    expectedIdentity?: string;
    identityIsRegexp?: boolean;
    key?: string;
  };
}

/**
 * Resolve project-wide signing defaults from `chant.config.ts`'s `signing`
 * section (#622). Keyless unless `signing.keyless === false` — the same
 * "default is the safe choice, override is explicit" precedence
 * `resolveOwnershipMarker`/`resolveAutoReleaseDisabled` already use for their
 * respective opt-outs.
 */
export function resolveSigningDefaults(config: ChantConfig): ResolvedSigningDefaults {
  const s = config.signing;
  const keyless = s?.keyless !== false;
  return {
    keyless,
    ...(!keyless && s?.key ? { key: { key: s.key } } : {}),
    identityPolicyDefaults: {
      expectedIssuer: s?.oidcIssuer,
      expectedIdentity: s?.identity,
      identityIsRegexp: s?.identityIsRegexp,
      key: s?.keyless === false ? s?.key : undefined,
    },
  };
}

/**
 * Resolve the `vuln-gate` policy overrides from `chant.config.ts`'s
 * `vulnPolicy` section (#626). Returns only the fields the project set; the
 * gate merges these over its own `DEFAULT_VULN_POLICY`
 * (`./components/verbs/vuln-gate.ts`), so an empty/absent section yields the
 * beginner-safe defaults. `scanner`/`vexSources` are not policy fields — they
 * configure how the capability is constructed and are read separately.
 */
export function resolveVulnPolicy(config: ChantConfig): Partial<VulnPolicy> {
  const v = config.vulnPolicy;
  if (!v) return {};
  const out: Partial<VulnPolicy> = {};
  if (v.failSeverity) out.failSeverity = v.failSeverity;
  if (v.fixableOnly !== undefined) out.fixableOnly = v.fixableOnly;
  if (v.warnSeverity) out.warnSeverity = v.warnSeverity;
  if (v.failOnLicense !== undefined) out.failOnLicense = v.failOnLicense;
  if (v.failOnUnknownSeverity !== undefined) out.failOnUnknownSeverity = v.failOnUnknownSeverity;
  // `!== undefined`, never truthiness: `failEpssAtOrAbove: 0` (match any scored
  // finding) and an explicit `failOnKev: false` override must both survive.
  if (v.failOnKev !== undefined) out.failOnKev = v.failOnKev;
  if (v.failEpssAtOrAbove !== undefined) out.failEpssAtOrAbove = v.failEpssAtOrAbove;
  if (v.warnEpssAtOrAbove !== undefined) out.warnEpssAtOrAbove = v.warnEpssAtOrAbove;
  if (v.exploitabilityFixableOnly !== undefined) out.exploitabilityFixableOnly = v.exploitabilityFixableOnly;
  if (v.license) out.license = v.license;
  return out;
}

/**
 * Resolve the OKF knowledge bundle directory (#1864, design #1059):
 * `knowledge.dir` relative to `projectPath` when configured, else the
 * `knowledge/` convention beside `chant.config.ts`. Never checks existence —
 * a project with no bundle yet resolves a path all the same, and
 * `okf-read.ts`'s `loadOkfBundle` treats a missing directory as an empty
 * bundle rather than an error.
 */
export function resolveKnowledgeDir(config: ChantConfig, projectPath: string): string {
  return join(projectPath, config.knowledge?.dir ?? "knowledge");
}

/**
 * A config that failed schema validation. `key` is the top-level key of the
 * first problem. `name` stays `"Error"`, so the printed error reads as before.
 */
export class InvalidChantConfigError extends Error {
  constructor(message: string, readonly key?: string) {
    super(message);
  }
}

/**
 * Validate and normalize a raw config object into ChantConfig shape.
 */
function normalizeConfig(raw: Record<string, unknown>, source?: string): LoadedChantConfig {
  if (typeof raw !== "object" || raw === null) {
    return DEFAULT_CHANT_CONFIG;
  }

  const result = ChantConfigSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue.path.length > 0 ? issue.path.join(".") : undefined;
    const loc = source ? ` in ${source}` : "";
    throw new InvalidChantConfigError(
      `Invalid chant config${loc}: ${path ? `${path}: ` : ""}${issue.message}`,
      issue.path.length > 0 ? String(issue.path[0]) : undefined,
    );
  }

  // chant #2520 — a lexicon declared by module path. The path is recorded for
  // the loaders and the entry becomes its name, so every reader of `lexicons`
  // keeps seeing names. A config of plain names is returned untouched.
  const lexicons = (raw as ChantConfig).lexicons;
  const baseDir = source !== undefined ? dirname(source) : process.cwd();
  const sourceDir = (raw as ChantConfig).sourceDir;
  // chant#2590 — a declared `root` must stay inside the project and must not
  // contain its source directory. Refused here rather than narrowed, since
  // the project asked for it by name.
  for (const [i, entry] of (lexicons ?? []).entries()) {
    if (typeof entry === "string" || entry.root === undefined) continue;
    const { problem } = pathLexiconRoot(entry, baseDir, sourceDir);
    if (problem !== undefined) {
      const loc = source ? ` in ${source}` : "";
      throw new InvalidChantConfigError(`Invalid chant config${loc}: lexicons.${i}.root: ${problem}`, "lexicons");
    }
  }
  const recorded = registerLexiconDeclarations(lexicons, baseDir, sourceDir);
  if (Object.keys(recorded).length > 0) {
    return { ...(raw as ChantConfig), lexicons: lexiconNames(lexicons), lexiconModules: recorded };
  }

  return raw as LoadedChantConfig;
}
