import type { InstanceObservation } from "./instance-nodes";
import type { CiRunner } from "./ci-jobs";
import type { OpAgentSpec } from "./ci-agent";
import type { OpCommitSpec } from "./ci-commit";
import type { CloudTradeSpec } from "./ci-identity";
import type { EngineFacts } from "./engine-facts";
import type { CapabilityPack } from "./capabilities/view";
import type { Serializer } from "./serializer";
import type { Declarable } from "./declarable";
import type { LintRule } from "./lint/rule";
import type { RuleSpec } from "./lint/declarative";
import type { CrossRootCheck, PostSynthCheck } from "./lint/post-synth";
import type { TemplateParser, TemplateIR, ParseContext, ParserOptions, ParserOptionSpec, ImportDiagnostic } from "./import/parser";
import type { TypeScriptGenerator } from "./import/generator";
import type { EmbeddedContentImporter } from "./import/embedded";
import type { AgentConfigImporter } from "./agents/importer";
import type { ArtifactIntegrity } from "./lexicon-integrity";
import type { GatedWavePipelineOptions } from "./components/gated-wave-pipeline";
import type { PrLoopPipelineOptions } from "./components/pr-pipeline";
import type { OpWaveJob, OpWavesSpec } from "./op/op-waves";
import type { ChangeSetDocument } from "./change-set";
import type { OkfFile } from "./okf";
import type { CompletionContext, CompletionItem, HoverContext, HoverInfo, CodeActionContext, CodeAction } from "./lsp/types";
import type { McpToolContribution, McpResourceContribution } from "./mcp/types";
import type { DriverComponent } from "./components/driver";
import type { EmulatorDeclaration } from "./op/emulator-lifecycle";
import type { OpRuntimeProvider } from "./op/runtime";
import type { OpSchedule } from "./op/types";
import type { ActivityContract } from "./op/activity-contract";
import type { OwnershipChannel, OwnershipMarker } from "./ownership";
import type { LexiconConfigSchema } from "./lexicon-config";
import type { RuleMeta } from "./audit/catalog";
import type { ReferenceCatalog } from "./graph-refs";
import type { ListedTypeMapping } from "./lifecycle/type-listing";
import type { IndexIdentity } from "./lifecycle/identity-match";
import type { IndexImportCodegen } from "./lifecycle/index-import";
import type { IREdge, LexiconGraphEdges, LexiconUnreadSource, LexiconWorkspaceLinks, LexiconWorkspaceOutputs } from "./graph-ir";
import type { DescribeResourcesResult, UnobservedReason } from "./observation";
import type { ReadDriftOptions, ReadDriftResult } from "./drift-record";
import type { DescribeIdentityOptions, DescribeIdentityResult } from "./identity";
import type { DeepNormalizationHooks, DeepObservationResult } from "./deep-observation";
import type { BehaviourResult, PredictBehaviourOptions } from "./behaviour";
import type { BehaviourKinds } from "./behaviour-kinds";
import type { ProjectCodegen } from "./project-codegen";
import type { SymbolResolver } from "./workspace/symbols";
import type { DisruptionQuery, DisruptionVerdict } from "./lifecycle/disruption";
import type { OwnerChainVerdict } from "./owner-chain";
import type { CommandGroup } from "./cli/command-group";
import type { Archetype } from "./components/component";

// Re-exported so a lexicon that hosts Op runs (#2121) can type its
// `opRuntime` from the same entry it imports the plugin contract from.
export type {
  OpRuntimeProvider,
  OpRunHandle,
  OpRunRecord,
  OpRunStartOptions,
  OpGateResolveOptions,
  OpRunState,
  OpRunStatus,
} from "./op/runtime";

export type {
  ProjectCodegen,
  ProjectCodegenContext,
  ProjectCodegenGenerateContext,
  ProjectCodegenOutput,
} from "./project-codegen";

// Re-exported so a lexicon can author its command group (#1078) from the
// same `@intentius/chant/lexicon` entry it imports the plugin contract from.
export type { CommandGroup, CommandGroupCommand, CommandGroupContext } from "./cli/command-group";

// Re-exported so lexicons can author a reference catalog (#778) from the same
// `@intentius/chant/lexicon` entry they import the plugin contract from.
export type { ReferenceCatalog, IdentityRule, RefRule } from "./graph-refs";

// An observation can report relationships (#1271/#1273), so a lexicon needs the
// edge type from the same entry it imports the plugin contract from.
export type { IREdge } from "./graph-ir";
export type { OpAgentSpec } from "./ci-agent";
export type { OpCommitSpec } from "./ci-commit";

// The observation contract (#1089), re-exported from the same entry so a
// lexicon's `describeResources` can report NOT-OBSERVED without a second
// import path. Runtime helpers live in `@intentius/chant/observation`.
export type {
  DescribeResourcesResult,
  ObservationResult,
  NormalizedObservation,
  UnobservedEntity,
  UnobservedReason,
} from "./observation";

// The runtime-health contract (#4177), re-exported so a lexicon's
// `observeHealth` types itself from the same entry.
export type {
  HealthEntry,
  HealthReadOptions,
  HealthReadResult,
  HealthState,
  HealthTarget,
  HealthTargetsResult,
} from "./health";

// The identity contract (#1982), re-exported from the same entry so a
// lexicon's `describeIdentity` types itself without a second import path.
// Runtime helpers live in `@intentius/chant/identity`.
export type {
  DescribeIdentityOptions,
  DescribeIdentityResult,
  ResolvedIdentity,
  UnresolvedIdentity,
  IdentityRow,
  IdentityStatus,
} from "./identity";

// Disruption classification (#1665), re-exported from the same entry so a
// lexicon's `classifyDisruption` types itself without a second import path.
// Runtime helpers live in `@intentius/chant/lifecycle/disruption`.
export type {
  Disruption,
  DisruptionQuery,
  DisruptionVerdict,
  DisruptionClassifier,
} from "./lifecycle/disruption";

// The deep observation contract (#1014), re-exported for the same reason: a
// lexicon authoring `observeResourcesDeep` + its pruning/ordering hooks types
// them from the same entry. Runtime helpers live in
// `@intentius/chant/deep-observation`.
export type {
  DeepObservationResult,
  DeepResourceObservation,
  NormalizedDeepObservation,
  DeepNormalizationHooks,
  DeepNode,
  DeepArrayElement,
  DeepSide,
} from "./deep-observation";

/**
 * Manifest for a packaged lexicon — metadata embedded in the tarball.
 *
 * chant #1067 decided each optional field below explicitly rather than
 * leaving them all equally unchecked:
 *
 * - `chantVersion` — now validated for presence/shape by `chant dev
 *   check-lexicon` (a lexicon's `dist/manifest.json` must declare one).
 *   NOT validated for compatibility against the core version actually
 *   running — that needs a live check at plugin-load time (a different
 *   surface: `loadPlugin`/`loadPlugins` in `./cli/plugins.ts`), which stays
 *   a deliberate non-goal here.
 * - `namespace` — deliberately NOT validated for cross-lexicon uniqueness in
 *   #1067. `chant dev check-lexicon <dir>` only ever inspects one lexicon at
 *   a time, so it structurally can't catch a collision between two
 *   *different* lexicons. The natural home is `checkConflicts` (./cli/
 *   conflict-check.ts), which already detects cross-lexicon rule-id/skill/
 *   MCP-tool/MCP-resource collisions when multiple plugins load together —
 *   but `namespace` isn't on the runtime `LexiconPlugin` surface at all
 *   (manifest-only, baked in at package time), so extending that check would
 *   mean adding a new field to `LexiconPlugin` itself. Deferred rather than
 *   done under time pressure alongside a concurrent, unrelated change to
 *   this same interface (chant #1064).
 * - `pseudoParameters` — deliberately NOT validated against what the
 *   lexicon actually exports in #1067, unlike `intrinsics` (see
 *   `IntrinsicDef.isTag` below and `./cli/commands/check-lexicon-
 *   intrinsics.ts`). The same static-analysis approach would apply — check
 *   each declared pseudo-parameter's short name against the real exported
 *   namespace object's properties (`AWS.StackName`, `Azure.ResourceGroupName`,
 *   ...) — but unlike `intrinsics()`, `pseudoParameters(): string[]` is a
 *   flat list of dotted strings with no structural link back to a specific
 *   export/property declaration, making the same trick more involved to
 *   generalize correctly. Relevant to #1063 (folding cross-file references
 *   into lexicon pseudo-parameter namespaces): once that lands, a wrong or
 *   missing pseudo-parameter property would silently break folding exactly
 *   the way #1039 did for intrinsics, which would be the moment this
 *   deferral needs revisiting.
 */
export interface LexiconManifest {
  name: string;
  version: string;
  chantVersion?: string;
  namespace?: string;
  intrinsics?: IntrinsicDef[];
  pseudoParameters?: Record<string, string>;
}

/**
 * Metadata about when and how a package was generated.
 */
export interface PackageMetadata {
  generatedAt: string;
  chantVersion: string;
  generatorVersion: string;
  sourceSchemaCount: number;
}

/**
 * Container for all artifacts in a lexicon bundle.
 */
export interface BundleSpec {
  manifest: LexiconManifest;
  registry: string;
  typesDTS: string;
  rules: Map<string, string>;
  skills: Map<string, string>;
  /** OKF knowledge bundle over the registry and rules (#1060), written to dist/okf/. */
  okf?: OkfFile[];
  integrity?: ArtifactIntegrity;
  metadata?: PackageMetadata;
}

/**
 * Trigger that determines when a skill should be suggested.
 */
export interface SkillTrigger {
  type: "command" | "file-pattern" | "context";
  value: string;
}

/**
 * Parameter definition for a skill.
 */
export interface SkillParameter {
  name: string;
  description: string;
  type: string;
  required?: boolean;
  default?: string;
}

/**
 * Example showing how a skill is used.
 */
export interface SkillExample {
  title: string;
  description?: string;
  input?: string;
  output?: string;
}

/**
 * Definition of a skill provided by a lexicon plugin.
 * Content is full markdown with optional YAML frontmatter.
 */
export interface SkillDefinition {
  readonly name: string;
  readonly description: string;
  readonly content: string;
  readonly triggers?: SkillTrigger[];
  readonly parameters?: SkillParameter[];
  readonly examples?: SkillExample[];
  readonly preConditions?: string[];
  readonly postConditions?: string[];
}

/**
 * Definition of a lexicon-specific intrinsic function
 */
export interface IntrinsicDef {
  readonly name: string;
  readonly description?: string;
  readonly outputKey?: string;
  /**
   * Whether this intrinsic is authored as a JS tagged template (`` Sub`...` ``)
   * rather than a plain function call (`Ref(...)`). Required — chant #1067 —
   * because an omitted value silently defaulted to "not a tag" with no
   * signal that the registration had never been decided. That produced #1039
   * in both directions at once: aws's `Sub` (a genuine tagged template, the
   * most-used intrinsic in the ecosystem) shipped with no `isTag` at all and
   * silently never folded, while gitlab's `reference()` (a plain call)
   * shipped with `isTag: true`. Both were wrong, and both shipped, because
   * nothing forced the declaration or checked it against how the intrinsic is
   * actually authored. `chant dev check-lexicon` now validates every
   * registration here against its real declaration (tagged-template
   * signature vs plain call) and against the package's own exports — see
   * `../cli/commands/check-lexicon-intrinsics.ts`.
   */
  readonly isTag: boolean;
  /**
   * chant #1044 — opt this intrinsic's PLAIN-CALL form into folding
   * (`Ref(bucket)`, `Concat(a, b)` reduce to their intrinsic node instead of
   * falling the whole file back to the run path).
   *
   * Optional, and OFF unless a lexicon writes `true`. That default is the
   * point: `fold()` has no general `CallExpression` case by construction
   * (epic #1019), and this field is the only thing that admits one. It is a
   * closed, lexicon-declared allowlist, decided one intrinsic at a time —
   * never inferred from `isTag`, from the name, or from the call's shape. An
   * intrinsic with no `foldsAsCall` behaves exactly as it did before #1044.
   *
   * Only set it when calling the intrinsic is a pure function of its
   * arguments that builds a deterministic data envelope — the whole
   * correctness argument is that invoking it while folding is
   * indistinguishable from invoking it during a real run of the file. An
   * intrinsic that reads the environment, mutates state, or depends on
   * anything but its arguments does not qualify, and neither does a tagged
   * template (see {@link isTag}: the two forms are mutually exclusive, and
   * `chant dev check-lexicon` rejects `isTag: true` + `foldsAsCall: true`).
   *
   * Registration is by name. It is not permission to invoke whatever that
   * name happens to be bound to: `fold()` reduces the call to a symbolic
   * envelope executing nothing, and `../discovery/fold-import.ts` resolves
   * the name through the folding FILE'S OWN imports before invoking the real
   * function — so the function that runs while folding is the same one the
   * run path would have called, from the module the source itself named.
   */
  readonly foldsAsCall?: boolean;
  /**
   * chant #1966 — opt this intrinsic's PLAIN-CALL form into EAGER folding:
   * unlike {@link foldsAsCall}, which defers to a `{__intrinsic}` envelope
   * revived later, `fold()` (../fold/fold.ts) calls the real function
   * immediately, with the folded arguments, and its real return value IS the
   * folded value.
   *
   * Exists for a lexicon helper whose result is commonly embedded directly in
   * a template literal (`` `${matrix("os")}` ``, github's
   * `matrix`/`inputs`/…) — an envelope is still a plain `{__intrinsic, args}`
   * object when the enclosing template folds, so `String()` coercion at fold
   * time would stringify it as `"[object Object]"` instead of the real value.
   * Eager evaluation produces the real, already-live result instead.
   *
   * Same admission bar as {@link foldsAsCall} (a pure function of its
   * arguments — no I/O, no mutable state, no dependency on anything but its
   * arguments) and mutually exclusive with both {@link isTag} and
   * `foldsAsCall`: a plain call folds exactly one way.
   * `../discovery/fold-import.ts`'s `resolveActiveLexiconExport` checks this
   * to admit the function export into `externals` at all — a lexicon
   * package's function export is excluded there otherwise.
   */
  readonly foldsEagerly?: boolean;
}

/**
 * Whether `chant build --fold` can ever fold a use of this intrinsic
 * (chant #1062, epic #1019) — in EITHER authored form.
 *
 * Two disjoint ways to qualify, one per form:
 *
 *   - a registered tagged-template intrinsic (`Sub\`...\``) folds because
 *     `foldTaggedTemplate` recognizes its tag and recurses into the interior
 *     ({@link intrinsicTagFolds});
 *   - a registered plain-call intrinsic (`Ref(...)`, `Concat(...)`) folds
 *     only when its lexicon opted it in with `foldsAsCall`
 *     ({@link intrinsicCallFolds}, chant #1044). Before #1044 no plain call
 *     folded at all, whatever it was named or registered as.
 *
 * This function is the single predicate the generated per-lexicon intrinsics
 * page (`../codegen/docs-sections.ts`'s "Folds?" column) calls — never a
 * restated copy that could silently drift from the code. `fold()` itself
 * calls the two form-specific predicates below rather than this one, because
 * it always knows which form it is looking at, and a tag must not fold as a
 * call (or vice versa) merely because the other form was opted in.
 *
 * Takes a structural `{ isTag?, foldsAsCall? }` rather than
 * `Pick<IntrinsicDef, ...>` deliberately: `IntrinsicDef.isTag` is required
 * for new registrations (chant #1067), but these predicates also read off
 * untrusted, possibly-older parsed JSON (`ManifestJSON` in
 * `./codegen/docs-types.ts`, on disk as a published lexicon's
 * `dist/manifest.json`) that may predate either field. `undefined` there
 * means what it always did — not a tag, not opted in.
 */
export function intrinsicFolds(def: { isTag?: boolean; foldsAsCall?: boolean; foldsEagerly?: boolean }): boolean {
  return intrinsicTagFolds(def) || intrinsicCallFolds(def) || intrinsicCallFoldsEagerly(def);
}

/** True when this intrinsic's TAGGED-TEMPLATE form folds (`Sub\`...\``) — see {@link intrinsicFolds}. */
export function intrinsicTagFolds(def: { isTag?: boolean }): boolean {
  return def.isTag === true;
}

/**
 * True when this intrinsic's PLAIN-CALL form folds (`Ref(...)`) — i.e. the
 * lexicon opted it in via {@link IntrinsicDef.foldsAsCall} (chant #1044).
 *
 * `isTag: true` disqualifies regardless: a tagged template is invoked as
 * `` Name`...` ``, so a call to it isn't the registered authoring form at
 * all. Keeping that here rather than trusting registrations means a lexicon
 * that declares both flags cannot quietly widen `fold()`'s call case — and
 * `chant dev check-lexicon` fails the registration outright.
 */
export function intrinsicCallFolds(def: { isTag?: boolean; foldsAsCall?: boolean }): boolean {
  return def.isTag !== true && def.foldsAsCall === true;
}

/**
 * True when this intrinsic's PLAIN-CALL form folds EAGERLY (chant #1966) —
 * i.e. the lexicon opted it in via {@link IntrinsicDef.foldsEagerly}.
 * `isTag: true` disqualifies, same as {@link intrinsicCallFolds}.
 */
export function intrinsicCallFoldsEagerly(def: { isTag?: boolean; foldsEagerly?: boolean }): boolean {
  return def.isTag !== true && def.foldsEagerly === true;
}

/**
 * Options passed to a MigrationSource by `chant migrate`.
 */
export interface MigrateOptions {
  /**
   * Output format. `yaml` and `ts` are the gitlab pair's; `sql` writes plain
   * DDL for a pair whose target is a database (#4399).
   */
  emit?: "yaml" | "ts" | "sql";
  /** Recognise composite patterns when emitting. */
  useComposites?: boolean;
  /** Source file path (for provenance display only). */
  sourceFile?: string;
  /** Escalate needs-review diagnostics to errors. */
  strict?: boolean;
  /** Run security-aware migration analysis (classify property fates + run
   * target security checks). Enabled by `chant migrate --validate`. */
  security?: boolean;
}

/**
 * Result of `MigrationSource.transform()`.
 *
 * Provenance is a generic side channel: each record is `{ sourceKey, rule,
 * category, note?, ... }`. Diagnostics are SARIF-compatible records derived
 * from provenance (concrete shape lives in `packages/core/src/lint/rule.ts`).
 */
export interface MigrationResult {
  /** Rendered output (YAML by default, TS when emit: "ts"). */
  output: string;
  /** Per-key provenance records (typed loosely at the core level). */
  provenance: Array<Record<string, unknown>>;
  /** SARIF-shaped diagnostics. */
  diagnostics: Array<Record<string, unknown>>;
  /** Markdown "Security posture" section, when security analysis ran (#306). */
  securityPosture?: string;
  /**
   * Outputs of the source member that the rendered output reads, by the names
   * a workspace link takes (#4399). In a workspace, `chant migrate` writes
   * them as `links` of the member the output lands in, so a source that drops
   * or renames one fails `chant workspace check`.
   */
  links?: string[];
  /**
   * The checks that need the target's own server, run for `--validate`
   * instead of the external linter (#4399). Returns the diagnostics found,
   * `error` severity for a refusal. Throws when the server cannot start, which
   * `chant migrate` reports as a validation that did not run.
   */
  validate?(): Promise<Array<Record<string, unknown>>>;
}

/**
 * Edge that translates one lexicon's source format into this lexicon's IR
 * and output. Exposed via `LexiconPlugin.migrationSource(from)`.
 */
export interface MigrationSource {
  /** Lightweight detector: does this content look like the expected source? */
  detect(content: string): boolean;
  /**
   * The source may be a directory, which `transform` reads itself from
   * `opts.sourceFile` (a workspace member, #4399). `chant migrate` then skips
   * `detect` and passes empty content.
   */
  directory?: boolean;
  /** Run the translation. */
  transform(content: string, opts: MigrateOptions): Promise<MigrationResult>;
}

/**
 * Structured init template output from a lexicon plugin.
 */
export interface InitTemplateSet {
  /** Source files written to src/ */
  src: Record<string, string>;
  /** Application scaffold files written to project root */
  root?: Record<string, string>;
  /** Scripts merged into generated package.json */
  scripts?: Record<string, string>;
}

/**
 * Plugin interface for lexicon packages.
 *
 * Required lifecycle methods enforce consistency: every lexicon must support
 * generate, validate, coverage, and package operations.
 */
/**
 * Where a lexicon pins an upstream schema/spec version, and where to look for a
 * newer one — the lexicon's own declaration for the self-upgrade tooling
 * (`chant dev pinned-upgrade`), so core never hard-codes per-lexicon upstream
 * repos or version-constant locations. See ./codegen/pinned-upgrade.ts.
 */
export interface UpstreamPin {
  /**
   * Short name for this pin (`clickhouse`, `postgres-17`), used to pick one
   * pin of a plugin that declares several (`chant dev pinned-upgrade <dir>
   * <label>`). Optional on a lone `upstreamPin`, where it defaults to the
   * lexicon's name; required on every entry of `upstreamPins`.
   */
  readonly label?: string;
  /** Source file (relative to the lexicon package root) holding the pinned version constant. */
  readonly file: string;
  /** Regex whose first capture group is the current pinned version in `file`. */
  readonly pattern: RegExp;
  /** Rebuild a line that matched `pattern`, substituting the new version. */
  replace(newVersion: string, line: string): string;
  /**
   * Set when the version line is not the whole pin: other constants (an image
   * digest, a checksum) move with it and `replace` cannot compute them. The
   * upgrade tooling then reports the newer version and this text, and edits
   * nothing. Say what to move and how.
   */
  readonly alsoMoves?: string;
  /**
   * An npm package in the lexicon's `package.json` whose version is this pin.
   * The upgrade moves that dependency to the new version in the same commit
   * and refreshes the lock file, so the installed package cannot lag the
   * constant. The pin then holds a bare npm version, so give `upstream` a
   * `tagVersion` that drops the tag's `v`.
   */
  readonly npmPackage?: string;
  /** Where to query for the latest stable upstream tag. */
  readonly upstream: {
    readonly owner: string;
    readonly repo: string;
    /**
     * `releases` = published releases; `tags` = every git tag; `commits` =
     * the head of `branch`, for an upstream that publishes neither (the pin
     * then holds a commit sha, and any other head is an upgrade).
     */
    readonly kind: "releases" | "tags" | "commits";
    /** With `kind: "commits"`: the branch whose head is the upstream. Default `main`. */
    readonly branch?: string;
    /** Only consider tags ending with this suffix (e.g. "-ee" for GitLab). */
    readonly tagSuffix?: string;
    /**
     * Map a raw tag to the version string the pin stores, or null to skip the
     * tag. For upstreams whose tags are not versions: postgres/postgres tags
     * are `REL_18_6`, `REL_18_BETA1`, `REL9_6_24`, so
     * `(t) => /^REL_(\d+)_(\d+)$/.exec(t)?.slice(1).join(".") ?? null` gives
     * `18.6` and drops betas, release candidates and the old spelling.
     *
     * When set, the tool reads every page of the tag list (not just the first
     * 50), because such lists are not ordered by version, and the version this
     * returns is what `replace` receives and what the report shows. The pinned
     * constant may hold either the mapped version or the raw tag.
     */
    readonly tagVersion?: (tag: string) => string | null;
    /**
     * Only consider versions whose first numeric segment equals the pinned
     * version's, so a pin on `17.9` reports `17.11` and never `18.6`. For
     * lexicons that pin one snapshot per major line. Default false.
     */
    readonly trackMajor?: boolean;
  };
}

/** One CI job in a generated pipeline (generate mode) — a thin trigger for one component in one wave. */
export interface ComponentPipelineJob {
  /** CI job name (safe as a YAML key). */
  jobName: string;
  /** The component this job triggers. */
  component: string;
  /** The stage/wave this job runs in. */
  stage: string;
  /** Direct dependency job names this job waits on (mirrors the component's `dependsOn`). */
  needs: string[];
}

/**
 * What a Forgejo workflow's run group is keyed on (#4771): `commit`, one
 * group per event and commit, so a merge's run is never cancelled by another
 * commit's; `pull-request`, one group per run except that a pull request's
 * runs share one and cancel each other.
 */
export type RunGroupKey = "commit" | "pull-request";
export const RUN_GROUP_KEYS: readonly RunGroupKey[] = ["commit", "pull-request"];

/** Generic knobs for generate mode, applied once across every generated job (never per component). */
export interface ComponentPipelineOptions {
  /**
   * The project's own CI file (#5329), which `chant run --generate gitlab`
   * reads when a spec sets an alert agent: the relay's trigger pipeline runs
   * every job of it that a trigger pipeline reaches, and the generator warns
   * about each one with no guard. `text` absent: the file could not be read.
   */
  projectCi?: { path: string; text?: string };
  /**
   * A workflow-level run group (#4771), written on Forgejo only. Forgejo
   * gives a workflow with no workflow-level `concurrency:` a group per ref,
   * workflow and event, and cancels the run in progress when a push starts
   * another. GitHub cancels nothing without a group and GitLab's jobs are not
   * `interruptible`, so their files are unchanged. Unset, no group.
   */
  runGroup?: RunGroupKey;
  /** Target environment threaded into the trigger command. */
  env?: string;
  /** The trigger command per component, argv with `{name}` substituted. */
  runCommand?: string[];
  /** Extra script lines appended to every job. */
  extraScript?: string[];
  /** Script lines run before the trigger command in every job. */
  beforeScript?: string[];
  /** Container image every job runs in. */
  image?: string;
  /** Top-level CI `variables:` block. */
  variables?: Record<string, string>;
  /**
   * The stage every generated Op job runs in, and (on GitLab) the default
   * base of the generated file's own name (#2293). GitLab-only: a GitHub or
   * Forgejo Op workflow is one file per Op with no shared stage, so this does
   * nothing there. Default `"ops"` — every trigger kind (cron, merge-request,
   * push) a project mixes into one Op pipeline lands under the same stage,
   * unlike the pre-#2293 constant `"scheduled-ops"`, which named only the
   * cron-only pipeline the generator used to emit. See `opsFileName` for the
   * file name, which follows this unless overridden separately.
   */
  opsStage?: string;
  /**
   * The generated Op pipeline file's name — GitLab only (#2293). Defaults to
   * `` `${opsStage}.gitlab-ci.yml` `` (`ops.gitlab-ci.yml` with no `opsStage`
   * override), so setting `opsStage` alone renames both the stage GitLab's UI
   * groups jobs under and the file a consumer's `include:` line names. Set
   * this too when the file should land under some other name than its stage.
   */
  opsFileName?: string;
  /**
   * GitLab: the CI/CD variables that hold AI provider keys, such as a
   * product's review and agent keys (`./ci-model-keys.ts`). GitLab hands a
   * project's variables to every job, so each generated Op or wave job that
   * runs a merge request's code unsets them first. A job that runs a model
   * keeps that model's key. GitHub and Forgejo hand a secret to the step
   * that names it, and their files are unchanged. The pull request loop
   * takes its own (`prLoop.modelKeys`).
   */
  modelKeys?: readonly string[];
  /**
   * An environment to promote to after the deploy (#2575). The component
   * generators add one job that needs every component job and runs
   * `chant components promote --from <env> --to <promoteTo>`. Each component
   * job also uploads the files its build steps wrote (see
   * `promoteArchivePaths` in `components/promote.ts`), and the promote job
   * downloads them, since a promote publishes from the archive on disk.
   * Unset, the pipeline has no promote job and is unchanged.
   */
  promoteTo?: string;
  /**
   * The promote job's command as argv, when `promoteTo` is set. Default
   * `["chant", "components", "promote", "--from", <env>, "--to", <promoteTo>]`.
   */
  promoteCommand?: string[];
  /**
   * Gated waves (#3049): one job per wave instead of one per component. Job
   * `wave-<k>` runs `chant components fan-out --wave-gate <gate> --wave <k>`
   * and hands the attempt record to the next job. See
   * `components/gated-wave-pipeline.ts`. Unset, the pipeline is unchanged.
   * Beside `prLoop` (#4003) it gives the pull request's apply a gate per
   * wave instead: one apply job per wave (`prLoopWithWaves`).
   */
  gatedWaves?: GatedWavePipelineOptions;
  /**
   * The pull-request loop (#3183): a plan job on each pull request and an
   * apply job on each push to the target branch, bound to the digest a
   * reviewer approved, instead of one job per component. See
   * `components/pr-pipeline.ts`. Unset, the pipeline is unchanged.
   */
  prLoop?: PrLoopPipelineOptions;
  /**
   * The workspace member this pipeline belongs to (#2542, #2524 D19). Core
   * sets it when the project sits in a member of a `chant.workspace.json`;
   * a caller never needs to. Unset, every generator's output is unchanged.
   * Set, the pipeline keeps the triggers it has without a member, and the
   * ones that can take a path filter (an Op's `push` and `pull_request`, and
   * GitLab's job rules) are limited to the member's files and the pipeline
   * file. Its jobs run in the member's directory, and its names carry the
   * member's name so two members' pipelines never collide.
   *
   * A pull-request pipeline (`prLoop`, #3465) takes no path filter: a change
   * outside the member can reach it (a module it calls in another member),
   * so its plan runs on every pull request and selects from the whole
   * change. Its commands pass `--member`, which gives the member its own
   * gate op, note and statuses on the pull request.
   */
  member?: PipelineMember;
  /**
   * The repository's `owner/name` on its forge (#5189). The prow generator
   * keys the presubmits and postsubmits by it, as Prow's job config does,
   * and `chant build --components --generate prow` reads it from `--repo`
   * or the checkout's origin remote. The forge generators read the
   * repository from the job and ignore it.
   */
  forgeRepo?: string;
  /** Where the Prow jobs run and the Secrets they read (#5189). The prow generator alone reads it. */
  prow?: ProwPipelineSettings;
  /** The agent pool and the service connections of the Azure Pipelines jobs (#5350). The azure-devops generator alone reads it. */
  azureDevOps?: AzureDevOpsPipelineSettings;
}

/**
 * The Azure Pipelines side of a generated pipeline (#5350). A job runs in
 * `pool` unless a runner names another, and a job that trades for a cloud
 * identity requests its OIDC token for the cloud's service connection.
 */
export interface AzureDevOpsPipelineSettings {
  /** The agent pool every job runs in when no runner names one: a pool's `name` with its `demands`, or a Microsoft-hosted `vmImage`. Default `vmImage: ubuntu-latest`. */
  pool?: { name: string; demands?: string[] } | { vmImage: string };
  /**
   * The service connection a job requests its OIDC token for, per cloud it
   * trades for: the connection's id, a GUID. The token is issued for that
   * connection, so the cloud's trust names its subject. A job that trades
   * for a cloud with no connection here is refused.
   */
  serviceConnections?: Partial<Record<"aws" | "gcp" | "azure" | "pulumi", string>>;
}

/**
 * The Prow side of a generated job config (#5189). Presubmits run a pull
 * request's code, so they run on `untrustedCluster` with no Secret and no
 * service account. Postsubmits and periodics run merged code on
 * `trustedCluster`, read the GitHub token from `tokenSecret`, and take their
 * cloud identity from a service account the cluster binds to one.
 */
export interface ProwPipelineSettings {
  /** The build cluster presubmits run on. Default `untrusted`. It must not be `trustedCluster`. */
  untrustedCluster?: string;
  /** The build cluster postsubmits and periodics run on. Default `trusted`. */
  trustedCluster?: string;
  /** The Secret and key the GitHub token is read from. Default `chant-github-token`, key `token`. */
  tokenSecret?: { name: string; key: string };
  /** The Secret and key `CHANT_RUNNER_KEY` is read from when it exists. Default `chant-runner-key`, key `key`. */
  runnerKeySecret?: { name: string; key: string };
  /** The service accounts of the jobs that plan after merge (`plan`) and that apply or deploy (`apply`). Absent: the namespace's default, with no token mounted. */
  serviceAccounts?: { plan?: string; apply?: string };
}

/** Where a workspace member sits, for a generated pipeline (#2542). */
export interface PipelineMember {
  /** The member's name in the declaration. */
  name: string;
  /**
   * The member's directory relative to the repository root, with `/`
   * separators, or `"."` for a member at the root.
   */
  dir: string;
  /**
   * Directories (repository-relative) that belong to other members or to
   * example groups. Only a member at `"."` uses them: its path filter is the
   * whole repository minus these.
   */
  exclude?: string[];
  /** The generated component pipeline's path, repository-relative. Added to the path filter. */
  file?: string;
  /**
   * The directory (repository-relative) the generated Op pipeline files land
   * in. Each file's own path is added to its path filter.
   */
  fileDir?: string;
}

/** `path` (relative to the member's directory) made relative to the repository root. Absolute paths pass through. */
export function memberRepoPath(member: PipelineMember, path: string): string {
  if (path.startsWith("/") || member.dir === "." || member.dir === "") return path;
  const rest = path.replace(/^\.\/+/, "").replace(/\/+$/, "");
  return rest === "" || rest === "." ? member.dir : `${member.dir}/${rest}`;
}

/**
 * The path filter for a member's `push` or `pull_request` trigger in GitHub
 * Actions syntax (also Forgejo's): the member's directory and the pipeline
 * file. A member at
 * `"."` gets every path, minus the other members' directories.
 */
export function memberPathFilter(member: PipelineMember, file: string | undefined = member.file): string[] {
  const paths =
    member.dir === "." || member.dir === ""
      ? ["**", ...(member.exclude ?? []).map((d) => `!${d}/**`)]
      : [`${member.dir}/**`];
  if (file && !paths.includes(file)) paths.push(file);
  return paths;
}

/**
 * The `rules: changes:` list for a member's GitLab jobs, or undefined for a
 * member at `"."`: GitLab's `changes` has no exclusions, so the root member's
 * jobs run on every change.
 */
export function memberGitlabChanges(member: PipelineMember, file: string | undefined = member.file): string[] | undefined {
  if (member.dir === "." || member.dir === "") return undefined;
  return [`${member.dir}/**/*`, ...(file ? [file] : [])];
}

/** A shell word for `cd` into the member's directory. */
export function memberShellDir(member: PipelineMember): string {
  return /^[A-Za-z0-9._\/-]+$/.test(member.dir) ? member.dir : `'${member.dir.replace(/'/g, `'\\''`)}'`;
}

/** The synthesized CI pipeline for a component graph (generate mode). */
export interface ComponentPipelineResult {
  /** The synthesized CI YAML (e.g. `.gitlab-ci.yml` content). */
  yaml: string;
  /** Wave-ordered stage names (matches the driver's graph waves 1:1). */
  stages: string[];
  /** Every generated job, in emit order. */
  jobs: ComponentPipelineJob[];
  /**
   * The environment this pipeline deploys — `options.env` with the
   * generator's default applied (#2046). Generators set it so a consumer
   * (the graph IR's `pipeline` projection, behold) can join a pipeline to
   * its environment without lexing a job's `run:`/`script:` line, where the
   * value otherwise survives only as a shell argument.
   */
  env?: string;
}

/**
 * Finding-mode a scheduled Op surfaces on drift — the vocabulary the core
 * composites (`WorkflowAuditOp`/`PipelineAuditOp`/`ReconcileOp`) already
 * declare on the Op itself (#927). The mode is baked
 * into the Op's own activity args at build time and is never re-passed on the
 * generated CI invocation; here it decides only what token/permission wiring
 * the generated job needs to act on a finding — elevated write access for
 * `issue`/`comment`/`pull-request`/`merge-request`, none for `report`.
 *
 * `comment` posts the finding on the pull request — or, on GitLab, the merge
 * request (#2256) — that triggered the run, so unlike every other mode it
 * constrains the trigger: the github and gitlab generators both refuse it by
 * name on anything but `pull_request`. The forgejo generator refuses it
 * outright, having no forge client to post the equivalent comment with.
 */
export type OpFindingMode = "report" | "issue" | "comment" | "pull-request" | "merge-request";

/**
 * The CI-native trigger driving a scheduled Op's generated workflow. `cron`
 * is the historical shape — the CI-only way to give an Op a cadence.
 * `pull_request` and `push` are generic beyond cron: a
 * Terraform CI shape needs `plan` on `pull_request` (posted as a PR comment)
 * and `apply` on `push` to the default branch, each its own Op with its own
 * trigger (#2081, #2084).
 */
export type OpTrigger =
  | { kind: "cron"; schedule: string }
  | { kind: "pull_request"; branches?: string[] }
  | {
      kind: "push";
      branches?: string[];
      /**
       * Which pushes run the Op (#4169), for an Op a `ci.green` phase names
       * with `build` and the tick reads from chant runs. `every`: each
       * commit, in a run of its own that no later push cancels. `newest`:
       * one run at a time, the newest push waiting and the ones between
       * dropped, plus a run at each `ci/build/<sha>` tag the tick or `ci run
       * --at` pushes. Absent: one run at a time per Op, as before.
       */
      build?: "every" | "newest";
    };

/**
 * One step a generated Op job runs between the checkout and the
 * `beforeScript` lines (#2242). Two shapes, matching what a GitHub Actions
 * step can be: a marketplace action (`uses`, with its `with:` inputs and
 * `env:`), or a shell line (`run`). The `uses` shape is the reason this
 * exists at all: `beforeScript` covers everything a shell line can install,
 * but an action like `aws-actions/configure-aws-credentials` is not a shell
 * line, and OIDC has no shell equivalent.
 *
 * A CI provider with no action concept degrades by name rather than
 * silently: the gitlab generator refuses a `uses` entry at build time and
 * emits a `run` entry as an ordinary script line. The additive `permissions`
 * map degrades the same way there, with one exception: `id-token: write`
 * becomes GitLab's own `id_tokens:` declaration (#2256).
 */
export type OpSetupStep = OpSetupUsesStep | OpSetupRunStep;

/** A marketplace-action setup step (`uses:` with its inputs). */
export interface OpSetupUsesStep {
  /**
   * `owner/repo[/subpath]@ref`. The ref is required and must not be the
   * action repository's own default branch — see the github generator's
   * `assertSetupSteps`, which refuses both at build time.
   */
  uses: string;
  /** The step's name on GitHub and Forgejo, such as "Log in to AWS" (#4932). GitLab script lines have none. Absent: the forge names it from the action. */
  name?: string;
  /** The action's inputs, emitted as the step's `with:` mapping. */
  with?: Record<string, string | number | boolean>;
  /** Environment for this step alone, emitted as the step's `env:` mapping. */
  env?: Record<string, string>;
}

/** A shell setup step, the same shape a `beforeScript` line emits as. */
export interface OpSetupRunStep {
  /** The shell line, emitted as the step's `run:`. */
  run: string;
  /** The step's name on GitHub and Forgejo, such as "Log in to AWS" (#4932). GitLab script lines have none. Absent: the forge shows the line. */
  name?: string;
  /** Environment for this step alone, emitted as the step's `env:` mapping. */
  env?: Record<string, string>;
}

/**
 * The deployment environment a generated Op job runs in (#2257) — a forge
 * object rather than a chant one. On GitHub Actions an environment carries
 * its own protection rules (required reviewers, a wait timer, a branch
 * restriction) and its own secrets and variables, so naming one on a job is
 * how a generated apply is put behind a human before the job starts. GitLab
 * has the same key with the same two fields and its own protected-environment
 * approvals behind it. Forgejo Actions has no environments at all, so its
 * dialect drops the key and says so in the generated file's header.
 *
 * This is not a chant gate and does not replace one. The environment reviewer
 * stops the job before any step runs; chant's own gate (#2119) stops the apply
 * inside a run that already started, on a fact recorded on the
 * `chant/lifecycle` branch, and is cleared by `chant approve`. A project may
 * have either, both, or neither per environment.
 */
export interface OpEnvironment {
  /**
   * The environment's name, exactly as the forge spells it. Nothing creates
   * it: an environment is repository configuration, and a job naming one that
   * does not exist yet gets an unprotected environment created on first run
   * rather than an error, which is precisely why the name is not guessed here.
   */
  name: string;
  /**
   * The URL shown against the resulting deployment. Absolute, or an
   * expression the forge resolves (`${{ ... }}`) — a relative path renders as
   * a dead link on the deployments page rather than failing anywhere.
   */
  url?: string;
}

/** One scheduled Op to generate CI for — the cron-triggered counterpart to a component (generate mode). */
export interface ScheduledOpSpec {
  /** Op name (`*.op.ts`'s `Op({ name })`) — what `chant run <name>` targets. */
  name: string;
  /**
   * Cron expression driving the CI-native trigger. Superseded by `trigger`; kept for
   * backward compatibility, so an omitted `trigger` with `schedule` present
   * still means `{ kind: "cron", schedule }` (see {@link resolveOpTrigger}).
   */
  schedule?: string;
  /**
   * The CI-native trigger driving this Op's generated workflow (#2084).
   * Omit this and set only `schedule` for the pre-existing cron behavior;
   * set explicitly for `pull_request`/`push`, or to spell cron the same way.
   */
  trigger?: OpTrigger;
  /**
   * The declaring Op's own cadence (#2120) — `OpConfig.schedule`, filled in
   * by `generateOpsPipeline` from the discovered Op so a scheduled Op needs
   * no second cron declaration on the CI side. The lowest-precedence source
   * of a trigger: an explicit `trigger` first, then an explicit `schedule` on
   * this spec, then this (see {@link resolveOpTrigger}).
   */
  opSchedule?: OpSchedule;
  /** This Op's finding-mode, for permission/token wiring only (see {@link OpFindingMode}). Default: "report" — no elevated permissions. */
  findingMode?: OpFindingMode;
  /**
   * Steps this Op's generated job runs between the checkout and the
   * `beforeScript` lines (#2242), in the order given. Per-Op rather than a
   * `ComponentPipelineOptions` knob because the setup an Op needs is a
   * property of that Op: a plan job assumes a read-only role, an apply job
   * assumes the one that can write.
   */
  setup?: OpSetupStep[];
  /**
   * Scopes added to the ones this Op's finding-mode already grants (#2242).
   * Strictly additive: the generator refuses a scope the mode's own set
   * already names, at any value, so this can neither downgrade nor restate
   * least privilege, and it refuses `write-all`/`read-all` outright. The
   * motivating value is `{ "id-token": "write" }`, which no finding-mode
   * grants and OIDC cannot work without.
   */
  permissions?: Record<string, "read" | "write">;
  /**
   * The forge deployment environment this Op's generated job runs in
   * (#2257). Per Op, beside `setup` and `permissions`, and for the same
   * reason: which environment a job deploys to is a property of that job — a
   * pull-request plan touches none, and only the push apply belongs behind
   * the reviewer. See {@link OpEnvironment} for how it composes with chant's
   * own gate.
   */
  environment?: OpEnvironment;
  /**
   * Variables and secrets for this Op's generated job alone (#2290). Same
   * shape as {@link ComponentPipelineOptions.variables} — chant draws no
   * type-level line between a plain value and a credential, both are strings
   * a generator drops into the job's environment — but scoped to one Op's job
   * rather than the whole generated file, for the reason `setup` and
   * `permissions` are per-Op already: what a job may hold is a property of
   * that job. A `live-check` plan job that makes no cloud call declares none
   * of this and inherits none of it.
   *
   * **The rule where both are set** (#2290): `ComponentPipelineOptions.variables`
   * (forge-wide) keeps landing on the workflow/file-level `env:`
   * (github/forgejo) or top-level `variables:` (gitlab) exactly as it always
   * has — every caller that declares nothing here sees byte-identical output.
   * This field lands one level down, on the job itself — github/forgejo emit
   * it as the job's own `env:` mapping, gitlab merges it into the job's own
   * `variables:` — and a key present in both wins at the job, the same
   * last-one-wins precedence GitHub Actions and GitLab CI already give
   * step/job env over workflow env. Declaring a credential here rather than
   * in the forge-wide options is therefore how a caller keeps it off every
   * *other* Op's job: nothing about the forge-wide options changes shape,
   * only which of a project's own Ops asks for the credential at all.
   *
   * Supported everywhere a per-Op `env:`/`variables:` block is expressible:
   * github and forgejo both emit job-level `env:`; gitlab merges these into
   * the job's own `variables:` block (already used there for the gated
   * apply's `CHANT_GATE_SUMMARY`, so the merge is native rather than bolted
   * on). No generator refuses this option — unlike `setup`'s `uses:` shape or
   * an additive `permissions` scope, every forge chant targets has some
   * per-job environment mapping to put a value in.
   */
  variables?: Record<string, string>;
  /**
   * The Op runs a `reviewAgent` step in `handoff` mode (#4326): generate the
   * review as two jobs. The first runs `chant run <name>` with no forge write
   * token (the checkout's fetches get the job's token and nothing after
   * them does) and hands the review on as job outputs. The second checks
   * nothing out, takes the review as data and posts it as one note with the
   * write token (`postReviewNote`). On GitLab (#4544) the first job keeps the
   * review as an artifact of the merge request pipeline, and the second runs
   * in a pipeline of the default branch, started by a schedule with
   * `CHANT_REVIEW_NOTES` set to `1`, which holds the protected token and posts
   * every open merge request's review (`postOpenReviewNotes`). The trigger
   * must be `pull_request` and the finding-mode `report`, since the first job
   * posts nothing.
   *
   * An object names the model's key and puts the model in a job of its own,
   * `<job>-model`, between the two. The first job then runs the change's code
   * without the key and hands on the prompt. The model's job checks nothing
   * out and holds `keyEnv` in the step that runs `command` alone. `command`
   * and `timeout` (minutes) take the place of the step's own.
   */
  reviewAgent?: boolean | { keyEnv: string; command?: string; timeout?: number };
  /**
   * Where this Op's generated jobs run (#4616): a runner label, a list of
   * labels, or on GitHub a runner group, as an Op wave's `runner` (#3914).
   * `runs-on` on GitHub and Forgejo, `tags` on GitLab; a runner group on
   * GitLab or Forgejo is refused. Default: the forge's default runner.
   */
  runner?: CiRunner;
  /**
   * The agent jobs (#4616, ../ci-agent.ts). `on: "comment"`: this spec is the
   * agent's own workflow, answering `/<product> agent <ask>` on a pull
   * request, and `trigger` is not read. `on: "drift"`: the agent and push
   * jobs follow this Op's job and run when its run exits with chant's
   * `drift` code, opening or updating a pull request from the agent's
   * branch. The model's job holds no write token; the push job does.
   */
  agent?: OpAgentSpec;
  /**
   * The commit jobs (#4722, ../ci-commit.ts): the product's fixed command run
   * on a pull request's head, its change pushed to the pull request's branch.
   * `on: "comment"`: this spec is the commit job's own workflow, answering
   * `/<product> <word>`, and `trigger` is not read. `on: "check"`: the jobs
   * follow this Op's job on a pull request and run when its run exits with
   * one of `findings`. The command's job holds no forge token; the push job
   * holds `tokenEnv`.
   */
  commit?: OpCommitSpec;
  /**
   * The job's cloud identities (#4631), as an op wave's `cloud` (#4332,
   * #4549): the three generators trade the job's OIDC token for them in a
   * step before the checkout, and every later step drops the variables a
   * token is requested with. The job alone gets `id-token: write`; the
   * finding-mode's permissions stay as they are. Build one with
   * `cloudIdentityWave` from `@intentius/chant/ci-identity`.
   */
  cloud?: CloudTradeSpec;
  /**
   * An update the Op's run starts on drift (#4631): a job of its own after
   * the Op's job, started only when the run exits with chant's drift code,
   * which trades for `update.cloud` and runs `update.command`. The drift
   * check never holds the update's identity, and the update never runs the
   * check. A cron or pull_request trigger only.
   */
  update?: ScheduledOpUpdate;
  /**
   * What a cron run that exits with chant's `drift` code does to its
   * pipeline. `reported`: the finding is kept where the finding-mode keeps
   * it, the job says so and the pipeline does not fail, with every other
   * code failing it as before. `failed`: the code fails the pipeline.
   * Default: `reported` for a CI product, `failed` for chant's own Ops.
   */
  driftExit?: "reported" | "failed";
  /**
   * Files the Op's job keeps after its run (#4622), such as a drift report
   * for a repository with no bucket to put it in. Kept whether the run
   * passed, failed or found drift. GitHub and Forgejo upload each entry as
   * its own artifact; GitLab keeps one archive per job, so the entries' paths
   * join the job's `artifacts:` under the entry's name when there is one.
   * Not on a `reviewAgent` split or a comment agent's workflow.
   */
  artifacts?: ScheduledOpArtifact[];
  /** GitLab only (#4753): what a GitLab Op job declares beyond chant's own. Ignored by the other generators. */
  gitlab?: ScheduledOpGitlab;
}

/** A scheduled Op job's GitLab-only settings (#4753). */
export interface ScheduledOpGitlab {
  /** Named `id_tokens:` with their audiences, beside chant's own (`CHANT_ID_TOKEN`, a cloud trade's); a name chant uses is refused. */
  idTokens?: Record<string, { aud: string | string[] }>;
  /** The job's `cache:` entry, or entries, as GitLab takes them. */
  cache?: Record<string, unknown> | Array<Record<string, unknown>>;
  /**
   * For a cron trigger: the `rules: if:` that picks the pipeline schedule,
   * in place of `$CI_PIPELINE_SOURCE == "schedule" && $CHANT_SCHEDULED_OP == "<name>"`,
   * such as a product's rule that runs on every schedule but its own named ones.
   */
  scheduleRule?: string;
}

/** A named set of files a scheduled Op's job keeps after its run (#4622). */
export interface ScheduledOpArtifact {
  /** The artifact's name, unique among the Op's artifacts. */
  name: string;
  /** Files or directories, relative to the job's directory (the member's, in a workspace). */
  paths: string[];
  /** How many days the forge keeps it. Default: the forge's own. */
  retentionDays?: number;
}

/**
 * Check a scheduled Op's `artifacts` (#4622) and return them, or `[]` when it
 * has none. Throws naming the Op on an empty or repeated name, an empty
 * `paths`, an absolute path or one that leaves the job's directory, or a
 * retention that is not a positive whole number of days.
 */
export function scheduledOpArtifacts(spec: Pick<ScheduledOpSpec, "name" | "artifacts">): ScheduledOpArtifact[] {
  const list = spec.artifacts ?? [];
  const seen = new Set<string>();
  for (const a of list) {
    const where = `Scheduled Op "${spec.name}" artifact "${a.name}"`;
    if (!a.name || !/^[A-Za-z0-9._-]+$/.test(a.name)) throw new Error(`Scheduled Op "${spec.name}": an artifact's name is letters, digits, ".", "_" and "-", and "${a.name}" is not.`);
    if (seen.has(a.name)) throw new Error(`Scheduled Op "${spec.name}" names the artifact "${a.name}" twice.`);
    seen.add(a.name);
    if (a.paths.length === 0) throw new Error(`${where} lists no paths.`);
    for (const p of a.paths) {
      if (p === "" || p.startsWith("/") || p.split("/").includes("..")) throw new Error(`${where}: "${p}" is not a path inside the job's directory.`);
    }
    if (a.retentionDays !== undefined && (!Number.isInteger(a.retentionDays) || a.retentionDays < 1)) {
      throw new Error(`${where}: retentionDays is a whole number of days, 1 or more.`);
    }
  }
  return list;
}

/** A scheduled Op's update on drift (#4631). */
export interface ScheduledOpUpdate {
  /** The shell line the update job runs, such as `npx --no-install plywood up`. */
  command: string;
  /** The identity only the update job holds. Absent: the update runs with no cloud identity of its own. */
  cloud?: CloudTradeSpec;
  /**
   * Scopes the update job adds to `contents: read`, as
   * {@link ScheduledOpSpec.permissions}. `contents: "write"` raises the
   * update job's own contents scope (2026-10-28 ruling), so the update can
   * record on `chant/lifecycle`; the Op's own job keeps its scopes. GitHub
   * and Forgejo only: GitLab has no per-job token scopes.
   */
  permissions?: Record<string, "read" | "write">;
  /** The forge environment the update job runs in. */
  environment?: OpEnvironment;
  /** Variables for the update job alone. */
  variables?: Record<string, string>;
}

/**
 * Resolve a `ScheduledOpSpec`'s effective trigger, most specific first:
 * `trigger` when given; else the backward-compatible `{ kind: "cron",
 * schedule }` built from this spec's own `schedule` — every pre-#2084 caller
 * (`WorkflowAuditOp`, `PipelineAuditOp`, `ReconcileOp`, …, and their tests)
 * sets only that and keeps meaning cron unchanged; else the declaring Op's
 * own `schedule.cron` (#2120), so an Op that already carries its cadence
 * needs no second cron declaration on the CI side. Throws when none of the
 * three is present — a `ScheduledOpSpec` needs exactly one trigger.
 */
export function resolveOpTrigger(spec: ScheduledOpSpec): OpTrigger {
  if (spec.trigger) return spec.trigger;
  if (spec.schedule) return { kind: "cron", schedule: spec.schedule };
  if (spec.opSchedule) return { kind: "cron", schedule: spec.opSchedule.cron };
  throw new Error(
    `Scheduled Op "${spec.name}" has neither \`trigger\` nor \`schedule\`, and the Op itself declares no \`schedule\` — one is required.`,
  );
}

/** One CI job generated for a scheduled Op. */
export interface OpPipelineJob {
  /** CI job name (safe as a YAML key). */
  jobName: string;
  /** The Op this job runs. */
  op: string;
  /** The trigger driving this job's generated workflow (#2084) — lets a consumer tell cron/`pull_request`/`push` jobs apart. */
  trigger: OpTrigger;
  /** The finding-mode wired for this job. */
  findingMode: OpFindingMode;
}

/**
 * One generated CI file for a scheduled Op. Unlike a component pipeline —
 * one combined document for the whole graph — a cron trigger is
 * workflow-scoped in every CI provider chant targets (GitHub Actions'
 * `on.schedule`, a GitLab pipeline schedule bound to one `.gitlab-ci.yml`), so
 * each scheduled Op gets its own file.
 */
export interface OpPipelineFile {
  /** Suggested file name (e.g. `<op-name>.yml`), relative to the provider's workflow directory. */
  name: string;
  /** The synthesized CI YAML for this Op. */
  yaml: string;
}

/** The synthesized CI pipeline for a set of scheduled Ops (generate mode's Op counterpart, #927). */
export interface OpPipelineResult {
  /** One file per scheduled Op. */
  files: OpPipelineFile[];
  /** Every generated job, in emit order — one per Op. */
  jobs: OpPipelineJob[];
  /** What the generator says before the files are written (#5329), such as a job an alert's pipeline would start. */
  warnings?: string[];
}

/**
 * Options for an Op waves pipeline (#3679): the generic knobs of
 * {@link ComponentPipelineOptions} that apply to every wave job, and the path
 * of the spec file the jobs read.
 */
export interface OpWavesPipelineOptions
  extends Pick<ComponentPipelineOptions, "image" | "beforeScript" | "extraScript" | "variables" | "opsStage" | "opsFileName" | "modelKeys" | "runGroup" | "azureDevOps"> {
  /** The spec's path from the repository root. Every job runs `chant run wave --spec <specFile>`. */
  specFile: string;
  /**
   * The command every job runs in place of `chant` (#4607): a product's
   * `words.bin`, such as `npx --no-install plywood`. `chant run --generate`
   * fills it from the active product words, so a product's bin that runs
   * the generator in process gets its own bin in the jobs. Absent: `chant`.
   */
  bin?: string;
  /**
   * The product's words (#4617), for the control dispatch a spec's
   * `control` adds: its event type and messages. `chant run --generate`
   * fills it from the active product words. Absent: chant's.
   */
  words?: import("./ci-product-words").CiProductWordsInput | import("./ci-product-words").CiProductWords;
  /**
   * Each wave job's timeout in minutes (ruling for ci-products 2026-10-28,
   * "Ledger lock"). The jobs carry it (`timeout-minutes`, GitLab's
   * `timeout`), and `CHANT_LOCK_WAIT` five minutes under it, so a run on
   * the `target` or `repo` grain waiting for its row on the ledger gives up
   * by name before the forge stops the job. Default
   * `OP_WAVE_JOB_TIMEOUT_MINUTES` (180).
   */
  jobTimeoutMinutes?: number;
  /**
   * What a product adds to each wave's jobs, keyed by wave name (#4791): a
   * login before the job's command and a report after it, with the files
   * the report writes. A product passes them here instead of parsing the
   * generated file and editing it. A name that is not one of the spec's
   * waves is refused. Absent: the jobs render as without it.
   */
  waveJobs?: Record<string, OpWaveJobInputs>;
  /**
   * The config and secret sets per environment (#5348,
   * `@intentius/chant/components/environment-sets`): each wave's jobs take
   * the set of its environment, the spec's `labels.Env` or else the wave's
   * name (`opWavesWithEnvironmentSets`, ./op/op-waves-environment-sets.ts).
   * The config, the set's record and the forge secrets join the wave's
   * `variables`; the store secrets are read in the command's step, after
   * the wave's trade and `waveJobs` login. An environment the sets do not
   * name is refused. Before merge a set holding secrets is refused. Absent:
   * the jobs render as without it.
   */
  environmentSets?: import("./components/environment-sets").EnvironmentSets;
  /**
   * What a product adds to the plans job, `record-plans` (#4791), which a
   * `pr-review` or `pull-request` wave adds: the steps before it plans
   * (a login, a check that the job cannot write), its variables and its
   * OIDC tokens. Absent: the job renders as without it.
   */
  recordPlans?: OpWavesRecordPlansInputs;
  /**
   * The failed-apply agent's facts (#5357): each wave job's command step of
   * a pipeline that is not split gets `CHANT_AGENT_FACTS=apply-failed` and
   * the relay key from `relayKeyEnv`'s secret (GitHub, Forgejo) or
   * variable (GitLab), default `CHANT_RELAY_KEY`, so a failed wave records
   * its facts for the agent beside its triage
   * (`opWavesAgentFactsEnv`, ./ci-agent-triggers.ts). Absent: no fact is
   * recorded. `triggers` (#5339) names the facts, `["apply-failed"]` by
   * default; `verify-failed` adds the wave jobs' failing soak checks, and a
   * pipeline's promote jobs record their failed verifies and soaks with it.
   */
  agentFacts?: import("./ci-agent-triggers").AgentFactsOption;
  /**
   * The pipeline's runner identity (#4870): the secret (GitHub, Forgejo) or
   * CI/CD variable (GitLab) holding the runner key `.chant/trust.json`
   * lists. Each deciding wave job's `chant run wave` step gets it as
   * `CHANT_RUNNER_KEY` and signs `plan:<wave>` and `policy:<wave>` once the
   * wave is planned. Absent: the jobs render as without it.
   */
  evidence?: import("./ci-evidence-jobs").PipelineEvidence;
  /**
   * A spec the job renders at run time (#4982,
   * `@intentius/chant/op/op-waves-render-spec`): every wave, deciding and
   * share job and the policy step runs `chant run wave --render-spec`, with
   * `CHANT_WAVES_SPEC_COMMAND` set to `command`, which prints the spec at
   * the commit in `CHANT_WAVES_SPEC_AT`. The spec handed to the generator
   * is the pipeline's shape (its waves, shares, job groups, `cloud`,
   * runners, environments and `holds.policy`); the rendered one sets the
   * rules. Absent: the jobs read the committed spec as before. With
   * `runsAtHead: true` (#5046) the jobs also carry
   * `CHANT_WAVES_SPEC_RUNS=head`: the job's own spec, its runs, is rendered
   * at the applied commit with `CHANT_WAVES_SPEC_BASE` set to the base, and
   * the rules still come from the render at base.
   */
  renderSpec?: import("./op/op-waves-render-spec").OpWavesRenderSpec;
  /**
   * The before-merge mode (#4984, `@intentius/chant/op/before-merge`): the
   * workflow also runs for an open pull request's head that the comment job
   * (GitHub, Forgejo) or the note poll (GitLab) decided and recorded on
   * `chant/lifecycle`. GitHub and Forgejo dispatch it on the default branch
   * with the inputs `pr`, `head` and `digest`; GitLab starts a pipeline of
   * the default branch with `CHANT_BEFORE_MERGE_PR`, `_HEAD` and `_DIGEST`.
   * Each wave job's guard admits that head alone, the job checks it out
   * after the default branch's checkout, and its command reads the gates
   * and the spec at the default branch's commit. After the last wave the
   * `before-merge-done` job merges the pull request (`merge: "auto"`) and
   * releases its locks, or says it is ready. Absent: the jobs run on a push
   * alone, as before.
   *
   * #4987: with it, every wave (on a push too) is four jobs
   * (`@intentius/chant/op/op-waves-split`): a plan job and an applying job
   * that run the change's code with no write token and no credentials in
   * the checkout, keeping the wave's runners, trades and environment, and a
   * gate job and a record job at the default branch's code that write
   * `chant/lifecycle`. The evidence job signs the plan job's checks. A
   * `rest` wave is refused. #4992: a `step` spec splits (the gate job
   * leases its rows, the record job lets go of them), a hold on another
   * gate is recorded by the gate or record job, Forgejo's plan and applying
   * jobs hand their files on as job outputs, and the wave's environment is
   * on the applying job alone (`planEnvironment` for the plan job).
   */
  beforeMerge?: import("./op/before-merge").OpWavesBeforeMerge;
  /**
   * The apply statuses (#4987, `@intentius/chant/op/apply-status`): after
   * each wave a job `apply-status-<n>` at the default branch's commit reads
   * the outcome files and posts `context` on the commit the waves applied
   * (the push's, or a before-merge run's decided head): pending after each
   * wave, success after the last, failed when a run failed. It runs none of
   * the change's code. On GitLab it posts with `CHANT_FORGE_TOKEN` (the job
   * token cannot post a status). Absent: no job posts one.
   */
  applyStatus?: import("./op/apply-status").OpWavesApplyStatus;
  /**
   * The stale marking (#4987, #4628): the command and values of the job
   * `stale-notes`, which runs beside wave 1 on a push (never in a
   * before-merge run) and marks stale each open pull request's plan note
   * posted against another commit of the branch. A product plan's
   * pipeline gives it from `productPipelineJobs`, one `--member` per plan
   * target. On GitLab it posts with `CHANT_FORGE_TOKEN`.
   */
  staleNotes?: { command: string; env: Record<string, string> };
  /**
   * A product's job names (#5022, `@intentius/chant/op/op-waves-names`): a
   * function that gives each job the generator writes (a wave's job, its
   * deciding, share and job group jobs, a split wave's plan, gate, apply
   * and record jobs, the policy and evidence jobs, the apply status, stale,
   * before-merge done and control jobs) the product's name, or undefined
   * for chant's. Every `needs:`, `if:`, `{job}` and `--from-job` follows
   * it. A name the forge cannot take, and two jobs that share one, are
   * refused. Absent: chant's names.
   */
  jobNames?: import("./op/op-waves-names").OpWavesJobNames;
  /** GitLab (#5022): a product's stage names, as {@link jobNames}. Two stages may share one, such as terragucci's `apply`. Absent: chant's. */
  stageNames?: import("./op/op-waves-names").OpWavesStageNames;
  /** GitHub and Forgejo (#5022): the outcome, decision, saved plan and check claims artifacts' names, and the pattern a wave job downloads the earlier outcomes with. Absent: chant's. */
  artifactNames?: import("./op/op-waves-names").OpWavesArtifactNames;
  /**
   * GitHub and Forgejo (#5022): the workflow file the jobs go in, such as
   * `terragucci.yml`: the generator's file, and the one a rest wave's
   * record job dispatches. GitLab takes `opsFileName`. Absent: `<spec>.yml`.
   */
  workflowFile?: string;
  /**
   * GitHub and Forgejo (#5034): the file the spec's `resume` workflow goes
   * in, such as terragucci's `terragucci-resume.yml`. GitLab refuses it
   * (its resume job is in the pipeline; `jobNames` names it with the role
   * `resume`). Absent: `<spec>-resume.yml`.
   */
  resumeWorkflowFile?: string;
  /**
   * The jobs go in a product's own workflow or pipeline beside its other
   * jobs (#5022). GitHub and Forgejo: an expression (without `${{ }}`)
   * for the push the waves run on, such as `github.ref ==
   * format('refs/heads/{0}', github.event.repository.default_branch)`;
   * each job runs only on such a push, or a before-merge or follow-on
   * dispatch of its own inputs, and carries its permissions itself. GitLab:
   * a condition joined with `&&` to every rule of every job. Absent: the
   * jobs are the workflow's own, as before.
   */
  runIf?: string;
  /**
   * GitHub and Forgejo (#5022): the names of the `workflow_dispatch`
   * inputs `pr`, `head`, `digest` (before merge) and `wave`, `commit` (a
   * rest wave's follow-on), so they never meet the product's own, such as
   * a re-plan's `pr`. The comment job dispatches them by the same names
   * (`wavesBeforeMerge.dispatchInputs`). Absent: chant's.
   */
  dispatchInputs?: Partial<Record<import("./op/op-waves-names").OpWavesDispatchInput, string>>;
  /**
   * The product's own jobs the first wave's jobs need (#5032), such as
   * terragucci's `check`, so a push that fails the product's check applies
   * nothing. They go in `needs:` of wave 1's job (its deciding job for a
   * wide wave, and before merge its plan job). GitHub and Forgejo: each has
   * to pass, or, in a dispatched run, not have run. GitLab: each, optional,
   * has to pass (wave 1's policy job needs them too). The jobs must be in
   * the same workflow or pipeline, so this goes with `runIf`. Absent: none.
   */
  firstWaveNeeds?: string[];
  /**
   * GitHub and Forgejo (#5044): the job's token in the command step of the
   * jobs that run only the default branch's code (a push's wave, deciding,
   * share and job group jobs; a split wave's gate and record jobs), as
   * `GITHUB_TOKEN`, so the spec's `respond` posts a refused wave's diff and
   * a failed apply's triage, and a product's hooks can read the forge. The
   * jobs ask for `permissions` beside chant's own, such as terragucci's
   * `pull-requests: write` and, with its review agent, `actions: read`.
   * A split wave's plan and applying jobs run the change's code and never
   * get it. GitLab refuses it: its jobs read `CHANT_FORGE_TOKEN`. Absent:
   * no wave job holds a token, as before.
   */
  commandToken?: import("./op/op-waves-names").OpWavesCommandToken;
  /**
   * GitLab (#5045): the `cache:` of each job that runs the wave's command
   * (the wave's own, deciding, share and job group jobs, the policy job, and
   * a split wave's plan and applying jobs), one entry or a list as GitLab
   * takes them, such as terragucci's Terragrunt sources and providers cache.
   * The gate and record jobs plan and apply nothing, so they take none.
   * GitHub and Forgejo refuse it: a wave's `setup` step does this there.
   * Absent: no cache, as before.
   */
  cache?: Record<string, unknown> | Array<Record<string, unknown>>;
  /**
   * The control job's group (#5053), so the control repo gets one send per
   * commit when a push's run and a resume's run both reach it: GitHub and
   * Forgejo `concurrency: { group, cancel-in-progress: false }`, GitLab
   * `resource_group`. `{commit}` in it stands for the commit the job tells
   * the control repo about (`${{ github.sha }}`, or a follow-on run's commit
   * input; GitLab `$CI_COMMIT_SHA` or `CHANT_WAVES_COMMIT`), such as
   * terragucci's `terragucci-control-${{ github.repository }}-{commit}`.
   * Needs `control` on the spec. Absent: no group, as before.
   */
  controlGroup?: string;
  /**
   * GitLab (#5053): the resume job's `resource_group`, such as terragucci's
   * `terragucci-resume`, so two resume pipelines that overlap do not both
   * retry the same waiting job. GitHub and Forgejo refuse it: their resume
   * workflow has its own group, `<spec>-resume`. Needs `resume` on the
   * spec. Absent: no resource group, as before.
   */
  resumeGroup?: string;
  /**
   * GitLab: the variable and value that start the note poll's schedule, the
   * product's `noteCommandsJob.schedule`. That schedule starts no resume
   * job, so a token among its variables reaches the poll job alone.
   * `productPipelineJobs` gives it in `waves.pipeline`. Default
   * `CHANT_NOTE_COMMANDS` and `1`.
   */
  noteSchedule?: { variable: string; value: string };
}

/** A run step a product adds to a generated job (#4791): its name, and its shell lines in order. */
export interface OpWaveRunStep {
  name: string;
  run: string[];
}

/** What a product adds to each job of one wave (#4791, {@link OpWavesPipelineOptions.waveJobs}). */
export interface OpWaveJobInputs {
  /**
   * Steps run just before the job's command, after `beforeScript`, such as
   * a cloud login. GitHub and Forgejo: one step each, its lines joined by
   * newlines. GitLab: their lines in the job's script. With the wave's
   * `cloud`, they run after the token request is unset, as every later step.
   */
  before?: OpWaveRunStep[];
  /**
   * Shell lines run in the command's own step, just before the command
   * (#4984), such as terragucci's Terragrunt prelude: cache exports and
   * the apply roles' variables, which a step of their own would lose on
   * GitHub and Forgejo, where each step is a shell of its own. GitLab: the
   * lines before the command in the job's script.
   */
  prelude?: string[];
  /**
   * With `beforeMerge`: the plan job's own `before` and `prelude`, each in
   * place of the one above. The plan job runs ahead of the gate with the
   * plan identity, so a product whose lines above log in with the apply
   * identity gives the plan identity's lines here.
   */
  plan?: { before?: OpWaveRunStep[]; prelude?: string[] };
  /**
   * A step run after the job whatever its exit, since a wave that waits at
   * its gate exits 3. GitHub and Forgejo: a step with `if: always()` after
   * the job's own steps. GitLab: its lines are the job's `after_script`.
   */
  report?: OpWaveRunStep;
  /**
   * Files the job keeps as an artifact whatever its exit. `{job}` in
   * `name` is the job's name (#5022: the product's, under `jobNames`), so
   * a wide wave's jobs keep one each. GitHub
   * and Forgejo: an upload step named `step` after the report. GitLab: the
   * path joins the job's `artifacts:`, which keep the outcome files too,
   * under `name`.
   *
   * #4994: `path` may be a list, so one artifact keeps every directory the
   * product used to upload in steps of its own (a report and an agent's
   * input). With `beforeMerge`, a Forgejo plan or applying job hands each
   * path on as its job outputs (#4992), and its gate or record job keeps
   * them as this artifact, so the product needs no upload step of its own.
   */
  artifact?: OpWaveJobArtifact;
  /**
   * With `beforeMerge` (#4994): what the wave's gate job adds, which runs the
   * after-gate hooks (a product's report of the decision) at the default
   * branch's code with the token. `report` runs after the job's command
   * whatever its exit, as above; `artifact` keeps what the report and the
   * hooks wrote, `{job}` being the gate job's name. Absent: the gate job
   * renders as before.
   */
  gate?: { report?: OpWaveRunStep; artifact?: OpWaveJobArtifact };
}

/** A product's artifact of a wave job (#4791, {@link OpWaveJobInputs.artifact}). */
export interface OpWaveJobArtifact {
  step: string;
  name: string;
  /** One path, or several (#4994). */
  path: string | string[];
}

/** What a product adds to the plans job, `record-plans` (#4791, {@link OpWavesPipelineOptions.recordPlans}). */
export interface OpWavesRecordPlansInputs {
  /**
   * The cloud identities the job plans with: the plan (preview) identities
   * of the waves' targets, since the job runs the pull request's code. Never
   * the identities the waves apply with. The job trades its OIDC token for
   * them before the checkout. Every line after the trade, `before` included,
   * starts without the variables a token is requested with and without the
   * job's `idTokens`. Absent: the job trades nothing.
   */
  cloud?: import("./ci-identity").CloudTradeSpec;
  /** Steps run just before the job plans, after `beforeScript`, as {@link OpWaveJobInputs.before}. */
  before?: OpWaveRunStep[];
  /** The job's own variables: GitHub and Forgejo `env:`, GitLab `variables:`. */
  variables?: Record<string, string>;
  /**
   * OIDC tokens the job requests, `{ <variable>: <audience> }` as a wave's
   * `idTokens`: GitLab `id_tokens:`; on GitHub and Forgejo the job asks for
   * `id-token: write` and gets each audience as `<NAME>_AUDIENCE`.
   */
  idTokens?: Record<string, string>;
}

/** An Op waves pipeline: one file, and its jobs in order. */
/** What a lexicon renders a pipeline's promote jobs from (#5324, {@link LexiconPlugin.generatePipelinePromote}). */
export interface PipelinePromoteInput {
  /** The pipeline's name: the workflow is `<name>-promote`. */
  pipeline: string;
  /** The stages a promote reaches, in order: every stage after the first, and the first too under `promote.first`. */
  stages: Array<{ name: string; environment?: OpEnvironment } & PipelinePromoteStageInputs>;
  /** The command each job runs in place of `chant`, such as `npx --no-install plywood`. Absent: `chant`. */
  bin?: string;
  /** Where the jobs run. Default the forge's default runner. */
  runner?: import("./ci-jobs").CiRunner;
  /** Each job's timeout in minutes. Default `OP_WAVE_JOB_TIMEOUT_MINUTES` (180). */
  jobTimeoutMinutes?: number;
  /**
   * The scheduled re-run of pending promotions (#5326): with it, each stage
   * gets a `recheck-<stage>` job that runs on the schedule (on GitLab, on a
   * pipeline schedule) and runs `<bin> components promote --to <stage>
   * --pending`. Absent: no scheduled job, and the file is as before.
   */
  recheck?: { schedule: string };
  /**
   * GitLab: the variable and value that start the note poll's schedule, the
   * product's `noteCommandsJob.schedule`. That schedule starts no recheck
   * job, so a token among its variables reaches the poll job alone. A
   * product names each of its scheduled jobs with that variable, so a
   * schedule that sets it to anything starts no recheck job either. Default
   * `CHANT_NOTE_COMMANDS` and `1`.
   */
  noteSchedule?: { variable: string; value: string };
  /**
   * GitLab: the variable and value of the one schedule that starts the
   * recheck jobs, such as `{ variable: "TERRAGUCCI_SCHEDULE", value:
   * "recheck" }`. Absent: any schedule that names no other job starts them.
   */
  recheckSchedule?: { variable: string; value: string };
  /**
   * One shell line each promote and recheck job runs on the release's commit
   * before the stage's waves (`--after-checkout`), for a project whose roots
   * are synthesised, such as `npm ci && npx cdktf synth`. Absent: none, and
   * the file is as before.
   */
  afterCheckout?: string;
  /** The shell `afterCheckout` runs in (`--after-checkout-shell`): `bash` runs it with `-eo pipefail`. Absent: `sh -e`. */
  afterCheckoutShell?: "sh" | "bash";
  /**
   * The verify-failed agent's facts (#5339): each promote and recheck job's
   * command step gets `CHANT_AGENT_FACTS=verify-failed` and the relay key
   * from `relayKeyEnv`'s secret (GitHub, Forgejo) or variable (GitLab),
   * default `CHANT_RELAY_KEY`, so a failed verify step or a soak check that
   * starts failing records a fact for the agent. Absent: the file is as
   * before.
   */
  agentFacts?: { relayKeyEnv?: string };
  /**
   * The container image every promote, recheck and agent job runs in, as
   * {@link OpWavesPipelineOptions.image} gives it to the wave jobs (#5425).
   * Absent: the forge's default image, and the file is as before.
   */
  image?: string;
  /**
   * Install lines every job runs before its command, as
   * {@link OpWavesPipelineOptions.beforeScript} gives them to the wave jobs
   * (#5425). Absent: none, and the file is as before.
   */
  beforeScript?: string[];
  /**
   * The control repo, told once the first stage applied (#5677): under
   * `promote.first` the first stage applies in its promote job, so the
   * `control-dispatch` job a merge's waves would have follows that job and
   * its recheck. It sends the waves' outcome and the commit the release was
   * cut from, and sends nothing for a promote that ran no wave. Absent: no
   * such job, and the file is as before.
   */
  control?: PipelinePromoteControl;
}

/** The control dispatch after a promote ({@link PipelinePromoteInput.control}). */
export interface PipelinePromoteControl {
  /** The stage whose promote it follows. */
  stage: string;
  /** The pipeline's `control`. */
  settings: import("./op/op-waves").OpWavesControl;
  /** The name of the stage's op waves spec, and the file the promote writes it to. */
  waves: string;
  specFile: string;
  /** The product's words, for the dispatch event's name and the step's messages. */
  words?: import("./ci-product-words").CiProductWordsInput;
}

/**
 * What one stage's promote job adds (#5348), as the pipeline's generator
 * gives it from the stage's config and secret set and its cloud identity.
 */
export interface PipelinePromoteStageInputs {
  /** Where the stage's promote and recheck jobs run. Default: {@link PipelinePromoteInput.runner}. */
  runner?: import("./ci-jobs").CiRunner;
  /** The job's variables, as the forge reads them: the set's config, its record and its forge secrets. */
  variables?: Record<string, string>;
  /** Shell lines run in the promote's step before the command, after the trade: the read of the set's store secrets. */
  setup?: string[];
  /** The stage's cloud identity, traded for before the checkout (`ci.identity`'s apply identity for the stage). */
  cloud?: import("./ci-identity").CloudTradeSpec;
  /**
   * The OIDC tokens the promote's command requests itself (#5427), as `{
   * <variable>: <audience> }`, an op wave's `idTokens`: a step that mints a
   * database password from the job's identity with no `cloud` trade (the
   * sql lexicon's `rds-iam`, `cloud-sql-iam`, `entra`). GitLab declares
   * them as the job's `id_tokens:`. GitHub gives the job `id-token: write`
   * and the promote's step the audience as `<variable>_AUDIENCE`, with the
   * token request variables kept; Forgejo renders the same job, and its
   * runner ignores `permissions:`. Absent: the job asks for no token unless
   * `cloud` trades one.
   */
  idTokens?: Record<string, string>;
  /**
   * The stage's agent steps (#5358): the variables holding their model keys.
   * Given, the promote gets a job before it that holds a read token only and
   * runs `pipeline agent run`, and the promote job records the answers with
   * `pipeline agent record` before it promotes.
   */
  agentSteps?: { keyEnvs: string[] };
  /**
   * What the promote reads from the forge (#5677), as GitHub's permission
   * scopes: `pull-requests` for a wave's `pr-review` approval, the change's
   * author and `approvals.preview`; `issues` for a soak's drift check. Given,
   * the promote's step gets the job's token as `GITHUB_TOKEN`, and on GitHub
   * the job asks to read these beside its `contents: write`. A GitLab job
   * reads the `CHANT_FORGE_TOKEN` CI/CD variable. Absent: no token.
   */
  forgeReads?: Array<"pull-requests" | "issues" | "actions">;
  /** What the stage's jobs that settle a gate read the pull request's review with, for the questions under `holds.risk`. Beside `forgeReads`' `pull-requests`. */
  reviewRead?: import("./ci-review-read").ReviewRead;
  /**
   * The stage's op waves, given when one of them applies on an op runtime
   * (`runtime`). The stage's promote and recheck jobs then decide only
   * (`--decide`, with `cloud` the stage's plan identity), and the wave jobs
   * and the finish job of `./pipeline/promote-chain.ts` follow them. Absent:
   * the promote job applies the stage, and the file is as before.
   */
  waves?: {
    /** The stage's spec, each wave with the identity of its own jobs. */
    spec: import("./op/op-waves").OpWavesSpec;
    /** The file each wave job writes it to. */
    specFile: string;
    /** The stage publishes artifacts, which the finish job reads with the plan identity. */
    publishes?: boolean;
  };
}

/** What a lexicon renders the release cut of a `promote.first` pipeline from (#5677, {@link LexiconPlugin.generatePipelineReleaseCut}). */
export interface PipelineReleaseCutInput {
  /** The pipeline's name: the workflow is `<name>-release`. */
  pipeline: string;
  /** The command the job runs, core's `releaseCutHook` for the pipeline. */
  command: readonly string[];
  /** The branches a merge pushes to, as an Op waves spec names them. Default core's default branch. */
  branches?: readonly string[];
  /** The repository's default branch too, by its run-time name. */
  defaultBranch?: boolean;
  /** Where the job runs. Default the forge's default runner. */
  runner?: import("./ci-jobs").CiRunner;
  /** The job's container image. Default the forge's default image. */
  image?: string;
  /** Install lines the job runs before the command. */
  beforeScript?: string[];
}

export interface OpWavesPipelineResult {
  files: OpPipelineFile[];
  jobs: OpWaveJob[];
}

/**
 * Live status of a single deploy unit (a CloudFormation stack, a K8s release, …)
 * addressed by its deployed name — the per-component presence signal
 * `chant components status --live` needs (#57). A component's deploy step carries
 * the exact unit name it targets (e.g. a `cfn-deploy` step's `stack`), which is
 * the identity in a multi-stack component project where `describeResources`
 * (entity-keyed, single-stack-per-env) can't see the component's own stack.
 */
export interface StackStatusObservation {
  /** The deploy-unit name queried (the stack name). */
  stack: string;
  /** False when the unit does not exist yet — the pre-first-apply state. */
  present: boolean;
  /** Provider-native status string, e.g. CloudFormation "CREATE_COMPLETE". */
  status?: string;
  /** True when `status` is a terminal *success* state (deployed and healthy). */
  healthy?: boolean;
}

/**
 * Context for a lexicon's {@link LexiconPlugin.buildRoots} hook (#1548).
 */
/** What {@link LexiconPlugin.changedUnits} reads (#3183). */
export interface ChangedUnitsContext {
  /** The directory `chant.config.*` lives in. Config paths resolve against it. */
  projectRoot: string;
  /** The resolved project configuration, for the lexicon's own namespace. */
  config: Record<string, unknown>;
  /**
   * Files the change added, modified or deleted, relative to `projectRoot`,
   * with `/` separators. Files outside `projectRoot` are listed too, as
   * `../...`, so a unit that calls code outside the project (another
   * workspace member's module, #3465) can claim them.
   */
  changedFiles: string[];
}

export interface BuildRootContext {
  /**
   * The directory the project configuration was loaded from (where
   * `chant.config.*` lives) — relative root paths resolve against it, NOT
   * against `sourceDir`, because a non-chant-source root (a kustomize
   * overlay tree) usually lives beside the typed source rather than inside
   * it.
   */
  projectRoot: string;
  /** The resolved project configuration, for the lexicon's own namespace. */
  config: Record<string, unknown>;
  /**
   * The discovered entities, read-only (#1828 / SOPS provenance). A
   * contributor that reacts to what the project DECLARED — rather than to
   * what its config listed — reads them here: the committed-encrypted
   * `declareSecret()` hook resolves each declaration's `file` into a sidecar
   * entity, and any future declaration-driven contributor needs the same.
   *
   * Read-only on purpose. The merge that follows is the only thing that adds
   * to the entity set, and it refuses a name collision rather than
   * overwriting; a contributor mutating the map directly would slip past
   * that. Contributors run in order, so a contributor also sees entities
   * earlier contributors added.
   *
   * Optional: a caller that has no entity set (a plugin hook invoked
   * directly, a graph mode that never discovered) omits it, and a hook must
   * treat an absent map as an empty one.
   */
  entities?: ReadonlyMap<string, Declarable>;
  /**
   * The directory this build discovered its source in (the path handed to
   * `build()`, which `--src` or `sourceDir` chose), absolute. A contributor
   * that reads files beside the typed source (the sql lexicon's `.sql`
   * files) reads them here, so it sees the tree discovery saw. Optional: a
   * caller that is not a build (the graph paths) omits it, and a hook then
   * falls back to `sourceDir` in `config`, resolved against `projectRoot`.
   */
  sourceDir?: string;
}

/**
 * What a build-root render contributes to the build: entities keyed like
 * discovered ones, plus non-fatal diagnostics.
 */
export interface BuildRootContribution {
  entities: Map<string, Declarable>;
  warnings?: string[];
}

/**
 * A plugin's `buildRoots` hook, already bound to this invocation's project
 * root and config (`collectBuildRootContributors`, ./cli/plugins.ts). What is
 * NOT bindable that early is the entity set — discovery has not run yet — so
 * the merge supplies it when it calls the closure. A contributor that ignores
 * the argument is still assignable, which is what every pre-#1828 hook does.
 */
export type BuildRootContributor = (
  ctx: Pick<BuildRootContext, "entities" | "sourceDir">,
) => Promise<BuildRootContribution>;

/**
 * Where the content handed to `auditEntities` came from (#2217).
 *
 * The hook's first argument is the text audit discovery classified for a
 * lexicon. For most lexicons that is the whole unit of parsing. For terraform
 * it is not: a root module's `module` blocks name sibling directories, and a
 * rule about what a CHILD module may contain cannot be answered from one
 * directory's text. So the discovery facts a lexicon may need to read further
 * travel with the content.
 *
 * `dir` and `baseDir` are set only when discovery walked a local filesystem.
 * A remote tree fetch leaves both undefined, and a lexicon that finds them
 * undefined parses the content it was given and nothing else.
 */
export interface AuditEntitiesInput {
  /** The input's path as discovery recorded it, relative to the audited root. `"."` for the root itself. */
  path: string;
  /** Absolute path of the directory this input's files were read from. */
  dir?: string;
  /** Absolute path of the audited root: the boundary a lexicon may read within. */
  baseDir?: string;
  /** A bundle's files by path inside it (a Pulumi project's `Pulumi.yaml` and `stack-export.json`), also where no directory can be read. */
  files?: Readonly<Record<string, string>>;
}

/**
 * One parameter of a composite, read from the composite's declared props type
 * (#2662).
 */
export interface CompositeParam {
  /** The prop name as a caller writes it. */
  name: string;
  /** The declared TypeScript type, as source text (long inline types are shortened). */
  type: string;
  /** False when the prop is optional. */
  required: boolean;
  /** The prop's JSDoc summary, when it has one. */
  description?: string;
}

/**
 * A composite this lexicon exports, as static catalog data (#2662).
 *
 * The catalog is what `chant serve mcp` answers "what composites do you have
 * for aws?" from: the `composites` tool, the `chant://composites` resource and
 * `search` results of kind `composite` all read it, and none of them calls a
 * provider. A lexicon writes it once, from source, and a test in the lexicon
 * holds it to the composites the package actually exports.
 */
export interface CompositeEntry {
  /** The exported name a caller imports (an alias gets its own entry). */
  name: string;
  /** The lexicon that exports it. */
  lexicon: string;
  /** One line saying what it builds. */
  description: string;
  /** Resource kinds (the lexicon's class names) its members are, nested composites flattened. */
  bundles: string[];
  /** Its props, from the declared props type. */
  params: CompositeParam[];
  /** The component archetype that ships it, when that is known. */
  archetype?: Archetype;
}

/**
 * The first chant whose Pulumi lexicon's ci-setup installs a release without
 * linking it onto PATH (`link: false`) and exports the fetch-and-check script
 * for image builds (`ciFetchScript`, #4814). It lives here, beside
 * {@link LexiconPlugin.ciSetup}, so it freezes with chant's release; the
 * lexicon re-exports it as `PULUMI_CI_SETUP_FLOOR`.
 */
export const CI_SETUP_UNLINKED_FLOOR = "0.124.78";

/** A stack of a workspace member that reads take part in (#5331): its node is `<member>/<id>`. */
export interface LexiconStackNode {
  member: string;
  id: string;
  kind: string;
  attrs: Record<string, unknown>;
}

/** What `workspaceStackReads` answers (#5331). */
export interface LexiconStackReads {
  /** The lexicon the nodes belong to. */
  lexicon: string;
  stacks: LexiconStackNode[];
  reads: {
    /** The member that reads. */
    reader: string;
    /** The member that applies the stack read. Absent with `external`. */
    upstream?: string;
    /** The stack read when no member applies it, as the engine names it. */
    external?: string;
    /** The output read, where the files show it. */
    output?: string;
  }[];
}

/**
 * The hooks and readers a CI product relies on in the lexicon of its engine
 * (chant#5712). A name is a member of {@link LexiconPlugin}; one starting
 * with `./` is a module the lexicon's package exports, for a reader a product
 * or a page imports on its own. A lexicon behind a CI product says for each,
 * in `productHooks`, that it implements it or why its engine rules it out.
 */
export const PRODUCT_LEXICON_HOOKS = [
  // The pipeline: the engine's install lines, the check stage, what a change touches, the note.
  "ciSetup",
  "checkSteps",
  "changedUnits",
  "prNoteDetail",
  // A pull request's environment.
  "prEnvTemplate",
  "prEnvTeardown",
  // The graph of a member, and the reads between members.
  "buildRoots",
  "graphMeta",
  "referenceCatalog",
  "workspaceStackReads",
  // What is deployed.
  "describeResources",
  "readDrift",
  "classifyDisruption",
  "healthTargets",
  "ownershipChannel",
  "ambientKinds",
  "observeAmbient",
  "teardownOwned",
  "behaviourKinds",
  "predictBehaviour",
  "capabilityPack",
  // Checks and the audit.
  "postSynthChecks",
  "auditCatalog",
  "auditEntities",
  "lintPresets",
  "detectTemplate",
  "commands",
  // Readers of the plan, importable without the plugin.
  "./change-set",
  "./plan-shape",
  "./plan-policy",
  "./cost-hold",
  "./lock-rows",
  "./exit-codes",
  // Where a release applies in each environment (`ReleaseTargetsHook` in ./pipeline/release-targets.ts).
  "./release-targets",
  // Readers for a page.
  "./browser",
  "./lint/browser",
] as const;

/** One of {@link PRODUCT_LEXICON_HOOKS}. */
export type ProductLexiconHook = (typeof PRODUCT_LEXICON_HOOKS)[number];

/** What a lexicon says of one hook: it has it, or the engine concept that rules it out. */
export type ProductHookSupport = "implemented" | { readonly refused: string };

/** What a lexicon says of every hook. */
export type ProductHooks = Readonly<Record<ProductLexiconHook, ProductHookSupport>>;

/**
 * What is wrong with the hooks a lexicon behind a CI product declares: a hook
 * it says nothing of, one it says it has and does not, one it refuses and
 * has, a refusal with no reason, and a name that is no hook. Empty when they
 * are right, and for a lexicon that declares none.
 *
 * `hasModule` answers for the readers (`./plan-policy`): whether the
 * lexicon's package has that module. Without it a reader's declaration is
 * read and its module is not looked for.
 */
export function productHookProblems(plugin: Pick<LexiconPlugin, "name" | "productHooks">, hasModule?: (subpath: string) => boolean): string[] {
  const declared = plugin.productHooks as Readonly<Record<string, unknown>> | undefined;
  if (declared === undefined) return [];
  const problems: string[] = [];
  const say = (hook: string, what: string): void => void problems.push(`${plugin.name}: ${hook} ${what}`);
  for (const hook of PRODUCT_LEXICON_HOOKS) {
    const support = Object.prototype.hasOwnProperty.call(declared, hook) ? declared[hook] : undefined;
    const has = hook.startsWith("./") ? hasModule?.(hook) : (plugin as unknown as Record<string, unknown>)[hook] !== undefined;
    if (support === undefined) {
      say(hook, 'is neither implemented nor refused; say "implemented" or { refused: "<the engine concept that rules it out>" } in productHooks');
    } else if (support === "implemented") {
      if (has === false) say(hook, "is declared implemented and is not there");
    } else {
      const refused = (support as { refused?: unknown } | null)?.refused;
      if (typeof refused !== "string" || refused.trim() === "") say(hook, "is refused with no reason; name the engine concept that rules it out");
      if (has === true) say(hook, "is refused and is there");
    }
  }
  const known = new Set<string>(PRODUCT_LEXICON_HOOKS);
  for (const name of Object.keys(declared)) if (!known.has(name)) say(name, "is not one of PRODUCT_LEXICON_HOOKS");
  return problems;
}

export interface LexiconPlugin {
  // ── Required ──────────────────────────────────────────────
  /** Human-readable name (e.g. "aws", "gcp") */
  readonly name: string;

  /** Serializer for build output */
  readonly serializer: Serializer;

  /** Generate lexicon artifacts (types, lexicon JSON, runtime) from spec */
  generate(options?: { verbose?: boolean }): Promise<void>;

  /** Validate generated lexicon artifacts */
  validate(options?: { verbose?: boolean }): Promise<void>;

  /** Analyze lexicon coverage across resource dimensions */
  coverage(options?: { verbose?: boolean; minOverall?: number }): Promise<void>;

  /** Package lexicon into distributable tarball */
  package(options?: { verbose?: boolean; force?: boolean }): Promise<void>;

  /**
   * The shape of this lexicon's own `chant.config.ts` namespace — the top-level
   * key named after the lexicon (#1344).
   *
   * k8s reads `k8s.profiles.<env>.context`, forgejo `forgejo.runnerLabels`
   * and `forgejo.actionsRoot`. All were
   * documented for users and declared nowhere: the config schema is
   * `.passthrough()`, so a typo was accepted and silently ignored, and the
   * `ChantConfig` interface is closed, so the documented examples did not
   * compile.
   *
   * Declaring the schema makes an unknown key inside the namespace an error
   * rather than a default, and gives the lexicon a single source to derive the
   * type it augments `ChantConfig` with — so the runtime rule and the
   * compile-time one cannot disagree. Omit it and the namespace keeps today's
   * passthrough.
   */
  readonly configSchema?: LexiconConfigSchema;

  /**
   * Local emulator(s) (#920), if this lexicon has any: Floci for aws, floci-az
   * for azure, floci-gcp for gcp, mudflaps and spritzer for fly. Drives
   * `chant emulator up|down|status` and lets a consumer (behold `--local`) boot
   * one and point apply/observe at it — no cloud account. Absent when the
   * lexicon has no local emulator.
   *
   * One capability or several (#1345). fly ships two, and while this field held
   * exactly one, three of the repo's four emulators went undeclared and
   * `chant emulator up --all` booted only Floci — even though azure's and gcp's
   * wrappers already built the same spec this needs.
   */
  readonly emulator?: EmulatorDeclaration;

  /**
   * A CLI verb group this lexicon contributes, mounted under `chant <name>
   * <verb>` (#1078). Core learns that a lexicon MAY contribute a command
   * group and learns nothing about what is inside it — it finds the group by
   * name and dispatches to the matched verb's handler wholesale, the same
   * "spec, not behavior" shape as {@link emulator}. Unlike `emulator`, which
   * core itself aggregates across every configured lexicon in one command
   * (`chant emulator up --all`), a command group is owned end-to-end by ONE
   * lexicon: `get -o wide -l app=x --field-selector` is irreducibly
   * Kubernetes vocabulary, not something core could generalize or merge
   * across plugins even if it wanted to. Absent when the lexicon contributes
   * no CLI surface — registering nothing here changes nothing else about how
   * the lexicon behaves; the build/fold path never calls this or invokes any
   * verb's handler, since command dispatch happens only in the CLI's own
   * entry point, never in discovery/build/fold.
   */
  commands?(): CommandGroup;

  // ── Optional extensions ───────────────────────────────────
  /** Return lint rules provided by this lexicon */
  lintRules?(): LintRule[];

  /** Return declarative rule specs for compilation via rule() */
  declarativeRules?(): RuleSpec[];

  /**
   * Class names this lexicon exports whose instances are property-kind
   * declarables (`createProperty`), such as Grafana's panels and queries.
   * The core COR001, COR004 and COR009 heuristics leave them out, since a
   * property-kind declarable lives inside the resource that holds it
   * (chant #2957). A lexicon that leaves this out gets the rules unchanged.
   */
  propertyClassNames?(): string[];

  /** Return post-synthesis checks for build validation */
  postSynthChecks?(): PostSynthCheck[];

  /**
   * Checks that read across build roots (chant #1939). Only a cross-root run
   * (`runCrossRootChecks`, ./lint/post-synth.ts) calls this; `chant build`
   * and `chant lint` never do, so a lexicon that adds one costs a
   * single-build project nothing.
   */
  crossRootChecks?(): CrossRootCheck[];

  /**
   * Activity contracts (`ActivityContract`, `./op/activity-contract.ts`) for
   * the activities this lexicon implements, so another lexicon's post-synth
   * check can validate an Op step calling one of them (chant #2101).
   *
   * The ordinary way to contribute these is the same convention activities
   * themselves use: export them from
   * `@intentius/chant-lexicon-<name>/op/activity-contracts`, and
   * `loadActivityContracts` (`./op/activity-contract-registry.ts`) finds them
   * with no plugin member at all. This member is the escape hatch for a
   * lexicon whose contracts are not reachable at that subpath — a bundled
   * single-file plugin, a project-local one — and both sources are merged
   * when both are present. Omit it in the common case.
   */
  activityContracts?(): ActivityContract[];

  /**
   * Op activity implementations, keyed by the name a step's `fn` calls them
   * by (chant #2520). Read only for a lexicon declared by module path
   * (`{ name, module }` in `chant.config.ts`), which has no
   * `@intentius/chant-lexicon-<name>/op/activities` subpath for
   * `loadActivities` to import. A package-backed lexicon keeps using the
   * subpath and leaves this out.
   */
  activities?(): Record<string, (args: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>>
    | Promise<Record<string, (args: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>>>;

  /**
   * Audit catalog metadata (title/tier/fix/authority/category) for this
   * lexicon's `postSynthChecks`, keyed by check id — the per-provider half of
   * `chant audit`'s rule catalog (#687, epic #350). Core aggregates these over
   * its static catalog via `resolveAuditCatalog` (./audit/catalog.ts). Omit
   * for lexicons whose rule metadata still lives in core's static catalog.
   */
  auditCatalog?(): Record<string, RuleMeta>;

  /**
   * Preset name mapped to the post-synth check ids that preset enables
   * (chant #2113), e.g. `{ recommended: ["TF001", ...], all: ["TF001", ..., "TF011"] }`.
   * A project selects one via `lint.presets: { "<this lexicon's name>": "<preset>" }`
   * (`./lint/config.ts`'s `LintConfig.presets`). `resolvePresetIds` and
   * `applyConfiguredPreset` (same file) do the filtering. Omit for a lexicon
   * that ships no presets. Its post-synth findings are unaffected by
   * `lint.presets`, exactly as before this existed.
   */
  lintPresets?(): Record<string, string[]>;

  /**
   * Parse standalone template content (a file audit discovery classified for
   * this lexicon) into the lexicon's entity graph, keyed the way `ctx.entities`
   * is during a build. Lets entity-reading post-synth checks fire on
   * `chant audit` of hand-written manifests — parse-to-graph rather than
   * output-reading rule variants (#1567). Implementations must tolerate
   * arbitrary external content: a malformed document yields no entities, never
   * a throw. Omit for lexicons whose audit checks read `ctx.outputs`. May
   * return a `Promise` for a lexicon whose parser is inherently async (e.g.
   * terraform's HCL parser, a lazy-loaded wasm module). `auditLexicon` awaits
   * it before reading `ctx.entities`.
   *
   * `input` says where the content came from (#2217). It is optional so a
   * caller can still parse a bare string, and a lexicon that only needs the
   * text ignores it. A lexicon whose unit of parsing is a directory rather
   * than a file (terraform: a root module and the local modules it calls)
   * reads `dir` to descend, and stays inside `baseDir` while doing it.
   */
  auditEntities?(
    content: string,
    input?: AuditEntitiesInput,
  ): Map<string, Declarable> | Promise<Map<string, Declarable>>;

  /**
   * Machine-readable spec-coverage accounting for `check-lexicon` (#1330).
   *
   * `coverage()` prints a report for humans; this returns the one fact the
   * completeness gate cares about: which upstream spec kinds are neither
   * modeled as declarables nor on the lexicon's exclusion list. fountain held
   * this line in a lexicon-local vitest assertion (`coverage.test.ts`), which
   * is a convention rather than a contract — the same class of gap #1342
   * closed for LSP providers.
   *
   * Implementations must work offline from committed snapshots (fountain
   * reads `spec/fountain-openapi.snapshot.json` plus its surface baseline):
   * `check-lexicon` runs on every PR, so no network I/O. Omit when the
   * lexicon has no kind-level spec accounting; the check passes vacuously.
   */
  coverageReport?(): Promise<{ unaccountedKinds?: string[] }>;

  /** Return intrinsic function definitions */
  intrinsics?(): IntrinsicDef[];

  /** Return pseudo-parameter names (e.g. "MyDomain::StackName") */
  pseudoParameters?(): string[];

  /**
   * Detect whether raw template content belongs to this lexicon.
   * @param data - Parsed JSON object from a template file
   * @returns true if this plugin can handle the template
   */
  detectTemplate?(data: unknown): boolean;

  /**
   * Return a parser for importing external templates into IR. `options` holds
   * the `chant import --parser-option` values, already checked against
   * `parserOptions()` and converted to their declared types; it is empty when
   * none were given.
   */
  templateParser?(options?: ParserOptions): TemplateParser;

  /**
   * The options `templateParser` accepts. `chant import --parser-option` refuses
   * any name not listed here, so a lexicon with no options leaves this out.
   */
  parserOptions?(): ParserOptionSpec[];

  /**
   * `chant import --validate` (#4398): check what the import would write
   * against the lexicon's own emulator, and return one diagnostic per
   * failure (severity `error`). Called with the parsed IR and the checked
   * parser options. A lexicon without an emulator leaves this out, and
   * `--validate` then fails the import with a message saying so.
   */
  validateImport?(ir: TemplateIR, options: ParserOptions): Promise<ImportDiagnostic[]>;

  /** Return a generator for converting IR to TypeScript */
  templateGenerator?(): TypeScriptGenerator;

  /**
   * `chant import <directory>` (#5115): choose which of the directory's YAML
   * files are templates of this lexicon. Core lists every `.yaml`
   * and `.yml` file under the directory (not `node_modules` or
   * `.git`) and hands the paths here; the lexicon returns the ones to import
   * and a warning for each it leaves out, naming the file and why (a chart
   * template, a kustomization). Left out, every file that parses as a
   * template of this lexicon is imported.
   */
  importFiles?(input: { directory: string; files: string[] }): { files: string[]; warnings: string[] };

  /**
   * Importers for this lexicon's content when it is embedded in another
   * lexicon's resources (#2962): a collector config in a k8s ConfigMap, rule
   * groups in a `PrometheusRule`, dashboard JSON in a ConfigMap. The host's
   * parser offers the content through `ParseContext.embedded`, and core finds
   * the owner at run time among the project's lexicons and the installed
   * ones whose `detectTemplate` recognizes the content, so the host does not
   * depend on the owner. See `packages/core/src/import/embedded.ts`.
   */
  embeddedImporters?(): EmbeddedContentImporter[];

  /**
   * Re-express local agent configuration (skills, MCP servers, instruction
   * files) discovered by `chant audit --agents` as this lexicon's resources.
   *
   * Implement this when the lexicon has types that model an agent's workload —
   * fountain's `Agent`/`Environment` are the motivating case. Core does the
   * harness-neutral discovery; the mapping onto concrete resource types is the
   * lexicon's call, for the same reason `templateParser` is.
   */
  agentConfigImporter?(): AgentConfigImporter;

  /** Return skills provided by this lexicon */
  skills?(): SkillDefinition[];

  /** Return source file templates for `chant init` project scaffolding */
  initTemplates?(template?: string): InitTemplateSet;

  /** Optional initialization hook */
  init?(): void | Promise<void>;

  /** How this lexicon pins its upstream schema version + where to check for a newer one (self-upgrade tooling — see ./codegen/pinned-upgrade.ts). Omit for lexicons with no pinned upstream. */
  readonly upstreamPin?: UpstreamPin;

  /**
   * Further pins, for a lexicon that pins more than one upstream (sql: the
   * ClickHouse pin in `upstreamPin` plus one Postgres server per major). Each
   * entry needs a unique `label`. The upgrade tooling checks `upstreamPin` and
   * every entry here, one report per pin. Omit when there is one pin.
   */
  readonly upstreamPins?: readonly (UpstreamPin & { readonly label: string })[];

  /**
   * Generate a CI pipeline from the discovered component graph — the
   * `chant build --components --generate <name>` seam. Only CI-provider
   * lexicons (gitlab, github, forgejo, and prow since #5189) implement this; core owns the generic
   * driver (discovery + graph waves) and dispatches here. Omit for lexicons
   * that are not CI providers.
   */
  generateComponentPipeline?(
    components: DriverComponent[],
    options?: ComponentPipelineOptions,
  ): ComponentPipelineResult;

  /**
   * Generate CI for a set of scheduled, stateless Ops — the cron-triggered
   * sibling of {@link generateComponentPipeline} (#927). Each
   * `ScheduledOpSpec` becomes its own CI file (cron triggers are
   * workflow-scoped in every CI provider chant targets), invoking `chant run
   * <name>` on the local executor — the same one-shot invocation `chant run
   * <op>` runs by hand. Only CI-provider lexicons (gitlab, github, forgejo)
   * implement this; omit for lexicons that are not CI providers. The prow
   * lexicon writes every Op's job to one job config (#5189).
   */
  generateOpPipeline?(
    ops: ScheduledOpSpec[],
    options?: ComponentPipelineOptions,
  ): OpPipelineResult;

  /**
   * Render ordered waves of Op runs, each behind one gate (#3679,
   * `./op/op-waves.ts`): one job per wave, or a deciding job and share jobs
   * for a wide one, each wave needing the one before. Only CI-provider
   * lexicons implement this.
   */
  generateOpWavesPipeline?(spec: OpWavesSpec, options: OpWavesPipelineOptions): OpWavesPipelineResult;

  /**
   * Render a pipeline's promote jobs (#5324, `./pipeline.ts`): one manual
   * job per stage it is given (after the first, or every one under `promote.first`), each running `components promote --to
   * <stage> --release <release>` behind that stage's gate, started by a
   * person with the stage and the release as inputs. The first stage's
   * waves render through {@link generateOpWavesPipeline}. Only CI-provider
   * lexicons implement this.
   */
  generatePipelinePromote?(input: PipelinePromoteInput): OpPipelineFile[];

  /**
   * Render the job that cuts a pipeline's release on a merge (#5677), for a
   * pipeline with `promote.first`, whose merge applies nothing and so has no
   * wave to cut the release after. Only CI-provider lexicons implement this.
   */
  generatePipelineReleaseCut?(input: PipelineReleaseCutInput): OpPipelineFile[];

  /**
   * The shell lines that install this lexicon's engine into the default CI
   * image (#4550): OpenTofu, and choudoufu where a member uses it, for
   * terraform; Pulumi, or plunge where the member's engine is plunge, for
   * pulumi. The pull request pipeline joins the lines of the lexicons its
   * project lists, in place of installing OpenTofu for everyone. A caller's
   * own image turns them off. `dir` is the project the pipeline is for.
   * Return none when the project needs nothing from this lexicon.
   */
  ciSetup?(ctx: { dir: string }): string[];

  /**
   * The job services this lexicon's CI jobs start beside them (#4572,
   * `./components/ci-services.ts`): throwaway servers such as the sql
   * lexicon's replay server per dialect, each image pinned by the lexicon.
   * A product's job renders them for its forge. `dir` is the project the
   * pipeline is for. Return none when the project needs none.
   */
  ciServices?(ctx: { dir: string }): import("./components/ci-services").CiService[];

  /**
   * A section of the pull request note for one member (#4573): rows a
   * resource table does not carry, rendered from the member's own part of
   * the change set, such as a SQL member's statements with their class, the
   * policy outcome per rule and its override line. chant places it under the
   * member table, in a collapsed block, and leaves it out when the note would
   * pass the forge's comment limit. Undefined for a member it has nothing for.
   */
  prNoteDetail?(input: { member: string; changeSet: ChangeSetDocument; stage: "plan" | "apply" | "record" }): { title?: string; lines: string[] } | undefined | Promise<{ title?: string; lines: string[] } | undefined>;

  /**
   * Whether `ci.prEnvironment.template` names one of this lexicon's own
   * stacks rather than a chant.config.ts environment (#4609). The pulumi
   * lexicon takes `<project>/<stack>`, plywood's `review_stacks.template`.
   * Returns a short description of the stack when it does, for the log line,
   * and undefined when it does not, so `pr-env up` checks the template
   * against the declared environments as before.
   */
  prEnvTemplate?(template: string): string | undefined;

  /**
   * A teardown for what this lexicon made in a pull request's environment
   * and its own `teardownOwned` does not reach (#4609): the pulumi lexicon
   * removes each review stack `pr-<n>` the environment's record names in
   * `locations`. `pr-env down` and `sweep` run it beside the lexicons'
   * teardowns, under the same marker check. `cwd` is the project root the
   * locations are relative to.
   */
  prEnvTeardown?(ctx: { cwd: string }): import("./components/pr-environment").PrEnvTeardownAdapter | undefined;

  /**
   * This lexicon's steps in the check stage (#4633,
   * `./components/check-steps.ts`): `chant ci check` runs them after the
   * `ci.hooks.check` hooks for each workspace member of the adapter's kinds,
   * with the check job's environment (no forge token, no cloud credentials).
   * The pulumi lexicon runs `pulumi install`, a stack config check and
   * `pulumi about --json` per pulumi member. Return undefined for none.
   */
  checkSteps?(): import("./components/check-steps").CheckStepsAdapter | undefined;

  /**
   * Host Op runs — the seam `chant run <op> --on <this lexicon>` dispatches to
   * (#2121, epic #2114). Core ships one provider of its own, `local`, and
   * selects it when no `--on` is passed; a lexicon that can start, watch,
   * cancel and wake runs somewhere else implements the same contract and
   * every `chant run` subcommand goes through it unchanged.
   *
   * Core never imports a hosting lexicon, so this is the only direction the
   * dependency runs. Omit for lexicons that host nothing.
   */
  readonly opRuntime?: OpRuntimeProvider;

  /**
   * More runtimes, for a lexicon whose platform hosts runs in more than one
   * place: `--on <name>` finds each by its own `name` in a project that
   * configures this lexicon (`./op/runtime-lookup.ts`). The fly lexicon lists
   * `sprites` here. A name must differ from every lexicon's.
   */
  readonly opRuntimes?: readonly OpRuntimeProvider[];

  /**
   * Render this lexicon's config-declared build roots into entities (#1548
   * piece 3) — the seam for a build root that is NOT typed chant source. The
   * k8s lexicon implements it for `k8s.kustomize.roots`: each named
   * kustomization dir renders (`kustomize build`) at build time and the
   * documents come back as entities, which the build merges into the
   * discovered set BEFORE partitioning — so they are serialized by this
   * lexicon's serializer (ownership stamping included), seen by post-synth
   * checks, and observed by `describeResources` exactly like discovered
   * entities.
   *
   * Called once per top-level build (never for nested child projects), only
   * when the CLI wires it up (`collectBuildRootContributors` in
   * ./cli/plugins.ts → {@link BuildOptions.buildRoots}). A hook that has
   * nothing configured must return an empty map, not throw; a hook that
   * cannot render (missing binary, missing dir) should throw with a message
   * naming the problem — the build reports it as a build error, not a stack
   * trace. Omit for lexicons with no non-source build-root concept.
   */
  buildRoots?(ctx: BuildRootContext): Promise<BuildRootContribution>;

  /**
   * Project-local code generation: typed code this lexicon generates into
   * the project from sources the project declares in its own config
   * namespace (the k8s lexicon's `k8s.crds`, helm's `helm.charts`). `chant
   * generate` calls `generate` and writes the files under
   * `<codegen.outDir>/<lexicon>/`; every build checks the committed output
   * against `inputs` and fails when they disagree, then calls `load`. See
   * ./project-codegen.ts. Omit for lexicons with nothing to generate per
   * project.
   */
  projectCodegen?(): ProjectCodegen;

  /**
   * The units this lexicon owns that a change touched, judged from the
   * changed files alone (#3183). A unit is a name a component's deploy step
   * targets (`deploy-units.ts`): the terraform lexicon answers with the
   * `terraform.roots` entries whose directory, local modules or var files a
   * changed file sits in. `chant components fan-out --base` and `chant
   * components pr-plan` add these to the stacks `lifecycle affected` finds,
   * since a root that is not chant source never shows in an artifact diff.
   * Omit for lexicons whose units are chant source.
   */
  changedUnits?(ctx: ChangedUnitsContext): Promise<string[]>;

  /**
   * Facts about the whole read that this lexicon's entities imply, for the
   * graph IR's `meta` bag (#2559). The otel lexicon answers
   * `{ collector: <topology> }`, which `chant workspace graph` lifts into its
   * `collectors` section, so core carries the shape of the answer and never
   * imports the lexicon that computes it.
   *
   * Called by `chant graph --format ir` with the discovered entities of the
   * project, after the plugins are loaded. Return `undefined` or an empty
   * object when the project declares nothing this lexicon reports; the IR is
   * then unchanged. Keys must be unique to the lexicon (two lexicons writing
   * one key is a conflict the graph refuses). Omit for lexicons with nothing
   * to report.
   */
  graphMeta?(entities: ReadonlyMap<string, Declarable>): Record<string, unknown> | undefined;

  /**
   * Edges this lexicon's entities declare as strings (#3910). A typed lexicon
   * gets its edges from `AttrRef`s for free; a CI lexicon writes its
   * dependencies as job names (`needs: ["build"]`), workflow paths (`uses:
   * ./.github/workflows/ci.yml`) and file names (`include:`), which only the
   * lexicon can resolve. It resolves them here, against the whole entity map,
   * and reports each as a `{ from, to, kind }` between entity keys, or as
   * `dangling` with the string as written when nothing declared matches.
   * `pipelines` says which entities run in which workflow or pipeline.
   *
   * Called by `chant graph` with the discovered entities, after the plugins
   * are loaded; merged by `applyLexiconGraphEdges` (./graph-ir.ts). Pure: no
   * I/O. Return `undefined` when the project declares nothing this lexicon
   * reads. Omit for lexicons whose references are typed.
   */
  graphEdges?(entities: ReadonlyMap<string, Declarable>): LexiconGraphEdges | undefined;

  /**
   * The workspace outputs this lexicon's declarations expose (#3931): names
   * another member's link may target, without anyone writing `output(...)`.
   * The sql lexicon answers each table and view as `<schema>.<table>` and
   * each column as `<schema>.<table>.<column>`.
   *
   * Called two ways, with the same answer expected from both:
   *
   * - by `chant workspace check`, offline, with the entities the member's
   *   source folds to (`foldProject` under `sandbox`: no member code runs),
   *   and `unread` listing the files that did not fold, with their text. A
   *   file of this lexicon's among them is a gap: the list is then incomplete
   *   and a link to a name not in it is unresolved rather than missing;
   * - by `chant graph --format ir`, with the built entities and no `unread`.
   *   The outputs land on the IR's `exports`, which `chant workspace graph`
   *   resolves links against.
   *
   * Names come from the declarations as written in source, never from an
   * environment's or profile's rendering, so they stay the same everywhere
   * the member deploys. Pure: no I/O. Return `undefined` when the project
   * declares nothing this lexicon reports. Omit for lexicons with no such
   * declarations.
   */
  workspaceOutputs?(entities: ReadonlyMap<string, Declarable>, unread?: readonly LexiconUnreadSource[]): LexiconWorkspaceOutputs | undefined;

  /**
   * The outputs of other workspace members this lexicon's declarations read
   * or write (#4397), such as the ClickHouse tables an otel `clickhouse`
   * exporter writes. `chant workspace check` calls it offline on the member's
   * folded source, as it calls `workspaceOutputs`, and checks each link like
   * one a kind's reader found (WSP093 to WSP095, WSP099 for `gaps`), naming
   * the file and line of the declaring entity. Pure: no I/O. Return
   * `undefined` when the project declares nothing that links. It may return
   * a promise, so a lexicon can load the code that reads its links only when
   * a workspace asks for them (#5219).
   */
  workspaceLinks?(entities: ReadonlyMap<string, Declarable>, unread?: readonly LexiconUnreadSource[]): LexiconWorkspaceLinks | undefined | Promise<LexiconWorkspaceLinks | undefined>;

  /**
   * Reads between workspace members that sit in the members' files (#5331),
   * such as a Pulumi program's `StackReference` to the stack another member
   * applies. `chant workspace graph` asks once per lexicon that supplies a
   * member kind, with every declared member (`dir` relative to the workspace
   * root, `root` absolute) and the run's `--env`, and draws each read as an
   * edge from the reader's stack node to the upstream member's, or to a node
   * marked external when no member applies the stack. The answer must come
   * from the files alone and a throw counts as no reads.
   */
  workspaceStackReads?(ctx: { root: string; env?: string; members: readonly { name: string; dir: string; kind: string }[] }): Promise<LexiconStackReads | undefined> | LexiconStackReads | undefined;

  /**
   * For a lexicon behind a CI product (terraform, pulumi): what it says of
   * each of {@link PRODUCT_LEXICON_HOOKS}, "implemented" or refused with the
   * engine concept that rules it out (#5712). Declaring it is how a lexicon
   * says a product runs on it. {@link productHookProblems} checks it, in
   * `chant dev check-lexicon` too. Omit for every other lexicon.
   */
  readonly productHooks?: ProductHooks;

  // LSP
  /** Provide completions for LSP */
  completionProvider?(ctx: CompletionContext): CompletionItem[];

  /** Provide hover information for LSP */
  hoverProvider?(ctx: HoverContext): HoverInfo | undefined;

  /** Provide code actions for LSP */
  codeActionProvider?(ctx: CodeActionContext): CodeAction[];

  /**
   * Symbol resolvers for the languages this lexicon's members are written in
   * (#3313), so `chant workspace graph --intent <path>#<symbol>` names a
   * declaration in such a file: a table in a `.sql` file, a resource in a
   * manifest. Each is `{ language, extensions, declarations(path, text) }`,
   * returning every declaration's dotted name, kind and 1-based line range.
   * The intent walk asks the lexicons a file's member configures, after
   * core's TypeScript and JavaScript resolver, which keeps `.ts` and `.js`.
   * Pure: no I/O, no network. Omit for a lexicon with no such language.
   */
  symbolResolvers?(): SymbolResolver[];

  // Docs
  /** Generate documentation pages */
  docs?(options?: { verbose?: boolean }): Promise<void>;

  /**
   * The composites this lexicon exports, as static data (#2662). Read by the
   * MCP `composites` tool, the `chant://composites` resource and `search`.
   * Omit for a lexicon that exports no composites.
   */
  composites?(): CompositeEntry[];

  // MCP
  /**
   * Return MCP tool contributions. A tool is served by
   * `chant serve mcp --read-only` only when it sets `readOnly: true`
   * (chant#4543); the flag is a promise that the tool changes nothing.
   */
  mcpTools?(): McpToolContribution[];

  /** Return MCP resource contributions */
  mcpResources?(): McpResourceContribution[];

  // Migration
  /**
   * Return a migration source for translating from another lexicon's
   * format into this lexicon. Returns undefined if `from` is not supported.
   *
   * `to` is the target as `--to` names it. A side may add a dialect after the
   * lexicon, `sql/clickhouse` (#4399); `from` is passed as written, and a
   * lexicon with one target ignores `to`.
   *
   * Example: the gitlab lexicon implements `migrationSource("github")` to
   * translate `.github/workflows/*.yml` into `.gitlab-ci.yml`.
   */
  migrationSource?(from: string, to?: string): MigrationSource | undefined;

  // State
  /**
   * What a declared entity {@link describeResources} confirmed absent is,
   * when no snapshot says it was deployed (#4896). Left out, it is
   * `pending`: not deployed yet, the right reading for a cloud stack. A
   * lexicon whose environments always hold what is declared once they are
   * set up says `missing`, gone: the sql lexicon does, since a server that
   * lacks a declared table lost it. `chant lifecycle diff --live --json`
   * writes it as the lexicon section's `absent`, and the drift records
   * (`lexiconDriftRecords` on `@intentius/chant/drift-record`) read it from
   * there. The live diff's own `missing` list is unchanged.
   */
  liveAbsentStatus?: "pending" | "missing";

  /**
   * Query deployed resources and return API metadata. Opt-in.
   *
   * Use this when each chant entity has a 1:1 cloud equivalent — e.g. an
   * AWS CFN resource, a K8s object, an ARM resource, a Fly app.
   *
   * **The observation contract (#1089).** Returning nothing for a declared
   * entity is a claim, and there are two different claims to make. Either the
   * provider was asked and reported the resource absent — which is what lets
   * the change set propose `create` — or the lexicon never looked, which must
   * not. An implementation that has a "did not look" case (no reader for the
   * kind, the read errored, no credentials, no cluster binding) must return the
   * {@link ObservationResult} envelope and name those entities in `unobserved`
   * with a total {@link UnobservedReason}. Warning on stderr is not enough: a
   * warning is invisible to `lifecycle plan`, which is where the wrong `create`
   * gets proposed. Returning the bare `name → ResourceMetadata` map is still
   * valid and means "everything I was asked about, I looked at".
   *
   * Throwing is the whole-lexicon failure (see the k8s cluster-binding refusal,
   * #1100): core catches it and marks every declared entity NOT-OBSERVED with
   * `read-failed`, so a failed read is never a list of creates.
   *
   * Ownership verdicts are total (#1089). When `owned` is requested and the
   * lexicon has no marker channel on this path, it must stamp
   * `ownership: "unknown"` on what it returns rather than degrading silently —
   * the change set never escalates `unknown` to a `delete`.
   *
   * An undeclared entry this method returns may carry {@link
   * ResourceMetadata.ownerChain} (#1077) — set it when the provider's own
   * parent/child graph (Kubernetes `ownerReferences`) shows this object's
   * chain reaching a declared entity, so the diff engine classifies it
   * `runtime` instead of `orphan`. Optional; a lexicon that never sets it
   * keeps every undeclared entry classified `orphan`, unchanged.
   *
   * `entities` carries the chant-side entity declarations for this lexicon,
   * keyed by chant entity name (e.g. the export name from a `*.ts` file).
   * Implementations that need to map cloud-side names back to chant entity
   * names (server-side name `prod` ↔ chant entity `ns` declared with
   * `name: "prod"`) read this; implementations that already
   * have name parity (e.g. AWS CloudFormation logical IDs == chant entity
   * names) can ignore it.
   *
   * `entityNames` is preserved as a convenience for the simple case.
   */
  describeResources?(options: {
    environment: string;
    buildOutput: string;
    entityNames: string[];
    entities: Map<string, { entityType: string; props: Record<string, unknown> }>;
    /**
     * The deployed stack name to observe, for a multi-stack project where the
     * stack is not named after the environment (see `stacks` in {@link
     * ChantConfig}). When omitted, an implementation keeps its single-stack
     * convention (AWS: the stack named after `environment`).
     */
    stack?: string;
    /** AWS region the stack is in (multi-region). When set, the observation
     * targets this region instead of the ambient one (#1161 follow-up). */
    region?: string;
    /**
     * Restrict the result to chant-owned resources (those carrying the
     * ownership marker, #119). Where a lexicon has no durable marker channel,
     * it must log that ownership is unavailable rather than silently returning
     * everything.
     */
    owned?: boolean;
    /**
     * Where to look for an entity whose declaration names no scope of its own
     * (#1629) — `chant graph --live --namespace <ns>`, `chant lifecycle diff
     * --live --namespace <ns>`.
     *
     * For a substrate with a namespace-like scope (Kubernetes today), a GitOps
     * estate splits the binding from the objects: one project declares
     * `spec.targetNamespace`, another declares bare objects the controller
     * stamps at apply time. Reading the second project has to be told where
     * the first put them, or it reads the substrate's default and reports a
     * running estate as absent.
     *
     * A default, never a rewrite: an entity that declares its own namespace
     * keeps it. Optional, and a lexicon with no such scope ignores it.
     */
    namespace?: string;
  }): Promise<DescribeResourcesResult>;

  /**
   * Classify how much each pending `update` in a plan hurts (#1665) —
   * in-place / rolling / replace / destroy, or `unknown`.
   *
   * `lifecycle plan` reports WHAT changes. What it costs to apply is a
   * different question, and the answer is spec knowledge: CloudFormation's
   * registry schema declares `createOnlyProperties` per type, Kubernetes' SSA
   * schema knows which field changes roll a workload. Core owns neither, so it
   * defines the vocabulary and does the reporting, and the lexicon that
   * compiled the spec answers — the same division `postSynthChecks` draws for
   * validation. A replacement rule hardcoded in core would be a rule the tool
   * has to keep in step with a provider it does not generate from.
   *
   * Only the lexicon can answer, for a second reason: the `deltas` on an entry
   * are paths into ITS OWN observation shape (`attributes.<key>` off
   * {@link describeResources}), which core cannot map back onto spec property
   * names without knowing how the reader named things.
   *
   * Called once per lexicon with that lexicon's `update` entries, before the
   * plan merges the change sets. Expected to be a table lookup over compiled
   * spec data — no live API call, no mutation. Returning a `Promise` is
   * allowed, so a lexicon whose answer needs an await is not shut out.
   *
   * **Every degradation lands on `unknown`.** Return a partial map: a name
   * absent from the result is `unknown`, which is the right answer when the
   * spec does not say (a conditionally-immutable property, a type with no
   * schema on record). Core also forces `unknown` when this method is absent,
   * when it throws, and when it returns a level outside the vocabulary. There
   * is no path by which a lexicon accidentally produces a confident
   * `in-place` — that claim has to be made deliberately, and a consumer gating
   * on `replace` can trust it for exactly that reason.
   *
   * Omit for lexicons with no replacement semantics to publish.
   */
  classifyDisruption?(options: {
    environment: string;
    /** This lexicon's `update` entries — name, type, and the attribute deltas. */
    changes: DisruptionQuery[];
  }): Record<string, DisruptionVerdict> | Promise<Record<string, DisruptionVerdict>>;

  /**
   * Classify the migration files a pull request adds (#4407), offline. Core
   * lists the new files of a migration-directory workspace member (goose,
   * golang-migrate, clickhouse-migrations, Flyway) and asks the lexicon whose
   * dialect they are written in; the lexicon reads each file's up statements
   * and gives each the class its schema-diff classifier gives the same change.
   * A statement that alone cannot decide a class comes back `undecided`,
   * naming the candidate rules. The answer is shown in the plan note; nothing
   * is applied and no server is contacted. Omit for a lexicon with no
   * migration dialect.
   */
  classifyMigrations?(options: {
    /** The member's kind reader: `goose-dir`, `golang-migrate-dir`, `clickhouse-migrations-dir` or `flyway-dir`. */
    reader: string;
    /** The SQL dialect the member's migrations are written in. A lexicon answers only for its own dialects (an empty list otherwise). */
    dialect: string;
    /** The tree the files are read from (the pull request's head), rooted at the workspace root. */
    tree: import("./workspace/tree").WorkspaceTree;
    /** The member's directory in that tree; "" for the root. */
    dir: string;
    /** The new files to classify, relative to the workspace root. */
    files: string[];
  }): import("./pr-migrations").MigrationFileClassification[] | Promise<import("./pr-migrations").MigrationFileClassification[]>;

  /**
   * Report the undeclared resources this estate *depends on* (#1273), as
   * opposed to the ones it manages.
   *
   * `describeResources` is scoped to what the stack declares. Anything the
   * estate references but does not declare — an account's default VPC route
   * tables, a shared subnet, networking owned by another team — is invisible to
   * it, so it never becomes a node, so no edge can reach it and no fold can
   * traverse it. That is why derived facts about un-modelled topology have had
   * to be computed inside lexicons and injected as attributes.
   *
   * The closure rule is depth one by reference, plus whatever chains this
   * lexicon's {@link referenceCatalog} declares as meaningful — so AWS follows
   * `SubnetId` → `RouteTableId` → `GatewayId` because the catalog says those
   * references matter, not because they happen to be reachable. Without a rule
   * a VPC transitively reaches most of an account.
   *
   * Every returned resource must carry {@link ResourceMetadata.referencedBy},
   * naming the nodes that pulled it in. A dependency with no referrer is
   * unbounded discovery, which is what the closure rule exists to prevent.
   *
   * Optional and additive. A lexicon that does not implement it behaves exactly
   * as before, and a consumer that ignores dependencies sees what it always saw.
   */
  observeDependencies?(options: {
    environment: string;
    /** Declared entities, for a lexicon that resolves references from source. */
    entities: Map<string, { entityType: string; props: Record<string, unknown> }>;
    /** What {@link describeResources} just found — the roots of the closure. */
    observed: Record<string, ResourceMetadata>;
    stack?: string;
    region?: string;
  }): Promise<DependencyObservation>;

  /**
   * Kinds this lexicon can enumerate beyond the declared estate (#1278).
   *
   * Declared separately from {@link observeAmbient} so a caller can say that
   * ambient resources of a kind are POSSIBLE without paying for a scan to find
   * out. `chant search` uses it to point out that `--ambient` is relevant to
   * the kind just queried — an agent asking which security groups are unused
   * has no way to know that some are not in the answer at all.
   */
  ambientKinds?(): string[];

  /**
   * Report resources of a kind this estate manages that exist in the account
   * without being declared or referenced (#1278).
   *
   * `describeResources` answers "what do I manage" and `observeDependencies`
   * answers "what do I rely on". Neither can see a resource that is simply
   * *there* — an unattached security group, an orphaned volume — because both
   * resolve outward from the declared estate and an unused resource is reached
   * by nothing.
   *
   * That is a real question with no other answer: "which of my security groups
   * are unused" cannot be resolved from a state file at all, because a state
   * file knows only what it created. A lexicon that can enumerate a kind can
   * answer it.
   *
   * `kinds` bounds the scan to types the project actually declares, so a
   * project managing security groups is not made to enumerate the account. A
   * lexicon returns resources marked {@link ResourceMetadata.ambient}, and must
   * exclude anything already in `observed` — those are managed, not ambient.
   *
   * Optional and opt-in. A lexicon that does not implement it, or a caller that
   * does not ask, sees exactly what it saw before.
   */
  observeAmbient?(options: {
    environment: string;
    /** Entity types the project declares — the bound on what to enumerate. */
    kinds: string[];
    /** Already-observed managed resources, to exclude. */
    observed: Record<string, ResourceMetadata>;
    stack?: string;
    region?: string;
  }): Promise<Record<string, ResourceMetadata>>;

  /**
   * Subscribe to this substrate's own change notifications (#1981), so an
   * operator tick can run when something moved instead of only when the timer
   * came round. Optional, and consumed by exactly one caller: `chant
   * operator`'s loop (`./op/operator.ts`). A lexicon that does not implement
   * it behaves exactly as it did: the loop keeps its timer and never asks.
   *
   * Three rules make the seam honest, and the types are shaped to enforce the
   * first one rather than describe it.
   *
   * - **The signal is a trigger, never a fact.** {@link
   *   SubscribeChangesOptions.onChange} takes no arguments and returns
   *   nothing, so there is no channel through which a watch event could reach
   *   a change set, a snapshot row or a diff line. The tick that follows an
   *   early wake re-observes and re-derives from scratch, exactly as a
   *   timer-driven tick does; waking early changes *when* a tick runs and
   *   nothing about what it concludes.
   * - **A dropped subscription degrades to the timer and says so.** Report it
   *   through {@link SubscribeChangesOptions.onError} and stop; the operator
   *   logs one line and re-subscribes on its next round. Losing the stream
   *   slows detection back to the interval. It must never stop the loop, and
   *   must never read as a clean estate.
   * - **The timer stays.** A signal shortens the sleep, it does not replace
   *   it, so a substrate that silently stops sending still converges on the
   *   interval.
   *
   * Only implement it where the substrate has a change stream that needs
   * nothing deployed into the account being observed. See the per-lexicon
   * verdict table in the operator guide for where that holds and where it does
   * not.
   */
  subscribeChanges?(options: SubscribeChangesOptions): Promise<ChangeSubscription>;

  /**
   * Read the full live *property tree* for each declared entity (#1014). Opt-in,
   * and strictly deeper than {@link describeResources}, which reports existence
   * plus a handful of scrubbed outputs. A lexicon that implements neither, or
   * only the thin one, is unaffected — `lifecycle diff --live` gains
   * property-level entries only where this exists.
   *
   * The result is keyed by chant entity name, exactly like the thin read, and
   * carries the same NOT-OBSERVED map. That is the composition rule with #1089:
   * a deep read that fails for one entity says so with a total
   * {@link UnobservedReason}. It never returns a thin-but-clean tree, because a
   * clean tree is a claim that nothing drifted.
   *
   * Properties must be normalized before they are returned — run
   * `normalizeDeepProperties` (../deep-observation.ts) with this lexicon's own
   * {@link deepNormalizationHooks}, so the trees a consumer sees are already
   * free of arns, timestamps, status subtrees and unstable orderings.
   *
   * Throwing is the whole-lexicon failure, same as the thin read: core turns it
   * into `read-failed` for every declared entity.
   */
  observeResourcesDeep?(options: {
    environment: string;
    buildOutput: string;
    entityNames: string[];
    entities: Map<string, { entityType: string; props: Record<string, unknown> }>;
    /** Deployed stack to observe, for a multi-stack project (see `stacks` in {@link ChantConfig}). */
    stack?: string;
    /** Region the stack is deployed in (#1267), mirroring the thin path's
     * `describeResources` (#1261). When omitted, an implementation keeps its
     * ambient-region default. */
    region?: string;
    /** Restrict to chant-owned resources (#119). A lexicon with no marker channel on this path says so. */
    owned?: boolean;
  }): Promise<DeepObservationResult>;

  /**
   * Entity types {@link observeHealth} reads (#4177). Data, not a method, so
   * core picks the entities a health read applies to without calling it.
   */
  healthTypes?: readonly string[];

  /**
   * Whether each declared entity of a {@link healthTypes} type is up (#4177),
   * read separately from drift: a service's running count, a health check's
   * checkers, a revision's running state, a Ready condition.
   *
   * Every entity in `options.entities` lands in exactly one of `entities`,
   * `unobserved` or `absent`. A read that failed is `unobserved` with a reason,
   * never `unhealthy`: `unhealthy` is something the provider said. Throwing is
   * the whole-lexicon failure, and core reports every entity `read-failed`.
   * Endpoint overrides apply as on the other reads, so an emulator answers.
   */
  observeHealth?(options: import("./health").HealthReadOptions): Promise<import("./health").HealthReadResult>;

  /**
   * For an engine lexicon (terraform, pulumi): each declared resource whose
   * engine type a provider lexicon reads health for, with that provider's
   * health type and the id the engine recorded (a root's state, a stack's
   * export) (#5338). `chant lifecycle health` hands each target to the
   * provider's {@link observeHealth} with `physicalIds`. Every other
   * resource goes in `uncovered` with its engine type, and core reports it
   * `unknown`. An id that could not be read is `unobserved` with a reason; a
   * resource the records do not hold is `absent`.
   */
  healthTargets?(options: import("./health").HealthReadOptions): Promise<import("./health").HealthTargetsResult>;

  /**
   * This lexicon's noise rules for deep observation (#1014): which fields are
   * read-only / server-populated / controller-managed / provider-defaulted, and
   * which arrays are sets. Data, not a method — core applies the same rules to
   * the *declared* tree, which no reader ever touches, and the two sides have
   * to be normalized identically to be comparable.
   *
   * Ships alongside {@link observeResourcesDeep}; a reader without hooks
   * produces a diff made almost entirely of noise.
   */
  deepNormalizationHooks?: DeepNormalizationHooks;

  /**
   * Predict what the declared estate would *do* at a stated traffic level
   * (#2356) — cost per hour, headroom, an error-rate expectation, a resilience
   * verdict under a named failure, and a right-size hint, per entity, every
   * figure carrying its provenance. Opt-in, and the fourth member of the
   * observation family beside {@link describeResources}, {@link
   * observeResourcesDeep} and {@link listArtifacts}.
   *
   * It is the odd one out in that family, and the type says so. The other three
   * report what a substrate was asked and answered. This one reports what an
   * engine believes would happen at a level nobody has run yet, so it is
   * `predict`, not `observe`, and its result can never be read as a
   * measurement or a bill: money exists only as a `PredictedRate` for one
   * imagined hour, every entity states the `at` its figures answer, and
   * `provenance.basis` says `modeled` or `validated` on every one of them. See
   * `../behaviour.ts` for the full argument.
   *
   * Options mirror {@link observeResourcesDeep}'s field for field, plus
   * `traffic` — a caller already driving the deep read drives this with the
   * same object. What the options deliberately cannot carry is a credential:
   * every name for one is declared `?: never`, because the engine is handed the
   * resource graph and nothing else, reaches no account, and writes nothing.
   *
   * Three verdicts per entity, on the tri-state discipline #1089 established
   * and a stricter total: PREDICTED (a key in `entities`),
   * NOT-PREDICTABLE-FOR-THIS-KIND (`unpredicted` with `unsupported-kind` — an
   * engine with no model for a kind says so and never returns zero), and
   * NOT-PREDICTED (`unpredicted` with another reason). Every name the caller
   * asked about lands in one map or the other; unlike the thin read there is no
   * third position, because a prediction has no equivalent of "the provider
   * says it is not there".
   *
   * A missing or unreachable engine is a `BehaviourRefusalReport` — the other
   * arm of the result union, with no `entities` map to be empty and no total to
   * be zero — carrying a named cause and a message that names the variable it
   * wanted, in the style of `noGitlabNoteTokenMessage`
   * (`./op/activities/reconcile.ts`). Build one with
   * `noBehaviourEngineRefusal` / `unreachableBehaviourEngineRefusal` rather
   * than by hand.
   *
   * Throwing is the whole-lexicon failure, same as the other reads. Prefer the
   * refusal: it says which variable, and a stack trace does not.
   */
  predictBehaviour?(options: PredictBehaviourOptions): Promise<BehaviourResult>;

  /**
   * The drift of what this lexicon reads, as drift-record stream lines
   * (behold#995, `./drift-record.ts`): a `drift-start`, one record per
   * resource instance and a `drift-settle`, for each root or stack the
   * project declares. `chant lifecycle drift` calls it and prints the lines,
   * and `chant workspace drift` runs that command in the reader project of
   * a member whose kind the lexicon reads, so a terraform or choudoufu
   * member's drift comes from the engine that owns it.
   *
   * Optional. A lexicon without it has no drift read of its own; a chant
   * member's drift comes from `lifecycle diff --live` instead. A read that
   * the lexicon cannot answer (a read its engine does not have, or one
   * resource on an engine that cannot read one alone) is a `refused`
   * answer. A read that ran and failed is records, `not-observed`, never a
   * refusal and never a throw.
   */
  readDrift?(options: ReadDriftOptions): Promise<ReadDriftResult>;

  /**
   * What this lexicon's own entity types are, to an engine that prices them
   * (#2382). Rows, not a capability: core resolves and predicts, and a lexicon
   * says only what its types mean.
   *
   * Optional in the way rows can safely be and a capability cannot. A lexicon
   * that is not installed declared no entities of its types, so its absent
   * rows describe an absent part of the estate; whereas a *capability* behind
   * an optional install leaves a consumer with entities nobody will say
   * anything about, and no refusal naming why — an outcome
   * `packages/core/src/behaviour.ts` never defined.
   *
   * Three things can be said, and saying none is itself a statement that this
   * lexicon has not been considered: `mapped` rows price a type, `unmapped`
   * rows state that a real type carries no rate and why, and `nothingPriced`
   * says it once for the whole substrate — a CI workflow is not an estate.
   */
  behaviourKinds?: BehaviourKinds;

  /**
   * Report the live status of one deploy unit by its deployed name. Opt-in.
   *
   * Complements {@link describeResources}: that observes a stack's *entities*
   * keyed by chant entity name (and assumes one stack per environment), which
   * can't see a multi-stack component project where each component owns its own
   * stack. `chant components status --live` resolves a component's deploy-step
   * target (e.g. a `cfn-deploy` step's `stack`) and calls this to learn whether
   * that unit is present and healthy — a component-level presence signal.
   *
   * Returns `null` when the lexicon cannot determine status (e.g. the provider
   * CLI failed for a reason other than "does not exist"); a genuinely absent
   * unit returns `{ present: false }`.
   */
  describeStackStatus?(options: { environment: string; stack: string }): Promise<StackStatusObservation | null>;

  /**
   * Report the principal chant would act as in this substrate, and the scope
   * that principal resolves to (#1982) — what `chant lifecycle whoami <env>`
   * prints, one row per lexicon, before anything acts.
   *
   * Every implementation of {@link describeResources} already resolves this
   * and throws it away: the bind reaches the provider on the applier's own
   * transport, the k8s connector resolves a context and knows which binding
   * produced it, the aws read client resolves a region and an endpoint. The
   * answer has only ever surfaced as a `no-credentials` hole or, when the
   * binding was wrong rather than missing, as a clean read of the wrong
   * account.
   *
   * Implement it with the substrate's own cheap self-query —
   * `sts:GetCallerIdentity`, `SelfSubjectReview`, the token introspection the
   * forge already exposes. Two rules bind the implementation:
   *
   * - **Read-only.** `whoami` is pre-flight and never a gate. The self-query
   *   must be one the substrate treats as a read of the caller's own identity;
   *   it creates nothing and changes nothing.
   * - **No credential in the answer.** An identity is a principal and a scope,
   *   never a token, key or password. Where a substrate's only identity signal
   *   IS a secret, report that fact in `source` without the value. Core
   *   redacts credential material from every field as a backstop, which is not
   *   a reason to put one there.
   *
   * `endpoint` must be the address this lexicon's live read resolves for the
   * same environment. A whoami that names a binding the read does not use is
   * worse than no whoami, so a test pins the two together.
   *
   * Returning `{ unresolved: { reason, detail } }` is a real answer and the
   * required one when the identity cannot be resolved — `no-credentials` for
   * "nothing is configured", `no-binding` for "this environment resolves to no
   * target", `read-failed` for a self-query that errored. A throw degrades to
   * `read-failed` for this lexicon alone and never fails the command. Omitting
   * the method entirely reports `not reported`, which is honest; it is never
   * rendered as an empty identity.
   */
  describeIdentity?(options: DescribeIdentityOptions): Promise<DescribeIdentityResult>;

  /**
   * Enumerate the resources this lexicon would delete for one marker identity
   * (#1222). Opt-in, and read-only here: this method names the would-delete
   * set, it never deletes. `chant lifecycle teardown <env>` calls it to plan;
   * the execution half ({@link executeTeardown}) deletes from the same
   * enumeration.
   *
   * Selection is marker-scoped by construction. `marker` carries this
   * project's ownership stack plus the requested environment, and every
   * returned candidate must have been read carrying exactly that identity on
   * this lexicon's marker channel — managed-by present, stack equal, env
   * equal. A resource whose marker is absent, foreign-stack, or foreign-env is
   * not a candidate, ever. Core re-checks each candidate's `marker` and drops
   * mismatches, so a buggy implementation cannot widen the set.
   *
   * The #1089 discipline applies: a kind this lexicon stamps but cannot read
   * back (no reader for the kind, the read errored, no credentials) is a
   * `hole`, named with a total {@link UnobservedReason} — never silently
   * absent, because "absent from the plan" reads as "safe", and an unreadable
   * kind is unknown, not safe.
   *
   * A lexicon without this capability still takes part in teardown planning:
   * core falls back to {@link describeResources} and filters on
   * {@link ResourceMetadata.marker}. Implement this when that read is the
   * wrong shape for deletion — aws, whose thin read carries no tags and whose
   * teardown is stack-level, is the motivating case.
   */
  teardownOwned?(options: {
    environment: string;
    /** The identity to select on: this project's ownership stack + the env being torn down. */
    marker: OwnershipMarker;
    /** Deployed stack name, for a multi-stack project (see `stacks` in {@link ChantConfig}). */
    stack?: string;
    /** Region that stack is deployed in (#1261's contract). */
    region?: string;
    /**
     * Every deployed stack a multi-stack project declares (see `stacks` in
     * {@link ChantConfig}), for a lexicon whose enumeration is stack-shaped
     * (aws). When absent or empty, the single-stack convention applies:
     * `stack`, else the stack named after the environment.
     */
    stacks?: Array<{ name: string; region?: string }>;
  }): Promise<TeardownEnumeration>;

  /**
   * Delete the teardown candidates core hands over — the execution half of
   * `chant lifecycle teardown <env> --yes` (#1222). Opt-in, and the sibling of
   * {@link teardownOwned}: that method names the would-delete set, this one
   * deletes it. A lexicon that enumerates but does not implement this reports
   * its candidates as skipped rather than pretending.
   *
   * `candidates` is the marker-verified set core computed from the plan — an
   * implementation deletes those and only those, in whatever order its target
   * requires (k8s deletes namespaces last; fly deletes apps last). It never
   * re-widens the set: a live resource not in `candidates` is not this call's
   * business, whatever its labels say.
   *
   * Every candidate gets exactly one outcome per call, keyed by `name`:
   * `deleted` (including already-gone — deletion is idempotent), `failed`
   * (the delete errored; core runs one bounded retry pass over these), or
   * `not-prunable` with a reason (the live object no longer carries the
   * requested identity, the kind cannot be addressed, the target refuses).
   * A candidate the implementation says nothing about is reported as failed
   * by core — silence is never success.
   */
  executeTeardown?(options: {
    environment: string;
    /** The identity everything was selected on: ownership stack + env. */
    marker: OwnershipMarker;
    /** The marker-verified candidates to delete — from {@link teardownOwned} / the plan. */
    candidates: TeardownCandidate[];
    /** Deployed stack name, for a multi-stack project (see `stacks` in {@link ChantConfig}). */
    stack?: string;
    /** Region that stack is deployed in (#1261's contract). */
    region?: string;
    /** Every declared deployed stack, mirroring {@link teardownOwned} — how a
     * stack-shaped execution (aws) finds each candidate's region. */
    stacks?: Array<{ name: string; region?: string }>;
  }): Promise<TeardownExecution>;

  /**
   * Where this lexicon can stamp and read chant's ownership marker (#1348).
   * Data, not a method.
   *
   * {@link ResourceMetadata.ownership} says a lexicon with no marker channel on
   * a read path must return `unknown` rather than degrade silently. That was an
   * obligation with no declaration behind it: a caller could not learn whether
   * `owned: true` was answerable except by asking and reading a warning on
   * stderr afterwards — and a warning is invisible to `lifecycle plan`, which is
   * where the wrong delete gets proposed.
   *
   * Declared per read path, because the answer differs by path. aws stamps tags
   * at synthesis and reads them per resource on the deep observation and on
   * live export, while its `describeResources` is sourced from
   * `describe-stack-resources`, which returns no per-resource tags — so that
   * path resolves the verdict from the stack's own tags (#1998).
   *
   * Absent means no channel anywhere: every verdict must be `unknown`.
   */
  readonly ownershipChannel?: OwnershipChannel;

  /**
   * Reference catalog for live edge reconstruction (#778). Declares how this
   * lexicon's observed resources reference each other — an identity map (which
   * attrs identify each kind) plus reference rules (which attr paths point at
   * other resources, as a peer edge or containment). Consumed by
   * `chant graph --live` to turn a bag of live nodes into a graph. Data, not a
   * method. Opt-in.
   */
  referenceCatalog?: ReferenceCatalog;

  /**
   * How a cloud inventory API's type names map to this lexicon's kinds
   * (#4521): CloudFormation types for aws, lowercase ARM types for azure,
   * Cloud Asset types for gcp, group/version/kind for k8s. `typeListing`
   * (./lifecycle/type-listing.ts) reads it to type an indexed resource, then
   * normalizes its properties with {@link deepNormalizationHooks}. Data plus
   * pure functions. Opt-in: a lexicon without it leaves listed objects of its
   * substrate as unknown-kind nodes.
   */
  listedTypes?: ListedTypeMapping;

  /**
   * How this lexicon's declared entities match indexed resources by identity
   * (#4523): the identifier a declaration's props spell (aws: the
   * CloudFormation `primaryIdentifier`), or why there is none (a
   * server-assigned id). `matchDeclaredToIndex`
   * (./lifecycle/identity-match.ts) runs it against an index version, and the
   * identity-match edge pass (./lifecycle/derive-edges.ts) uses it to name
   * this lexicon's indexed nodes. Data plus pure functions. Opt-in: a lexicon
   * whose live read already matches by name or state does not need it.
   */
  indexIdentity?: IndexIdentity;

  /**
   * How this lexicon writes an indexed resource as source (#4524, `chant
   * import --index`): the import IR for one indexed node, a value as a
   * reference to another imported node, and a parameter for a masked value.
   * Core hands the IR to {@link templateGenerator}, the codegen a template
   * import uses. Data plus pure functions. Opt-in: an indexed node of a
   * lexicon without it is reported as unsupported and written nowhere.
   */
  indexImport?: IndexImportCodegen;

  /**
   * This lexicon's capability pack (#4375): its mapping onto the
   * lexicon-neutral view the capability rules read (labels, edge names,
   * attributes, policy documents, inline blocks, link resources), as data,
   * plus an adapter for what the mapping can't say as data. `chant search`'s
   * `cap:` terms and `--capabilities` read it. Opt-in.
   */
  capabilityPack?: CapabilityPack;

  /**
   * Enrich live IR node attributes for edge reconstruction (#784). Returns
   * `nodeId → attributes` with cross-resource references resolved to the
   * referenced node id, so the reference resolver ({@link referenceCatalog}) can
   * match them. Opt-in — for lexicons whose `describeResources` metadata is too
   * thin to carry references (e.g. AWS CloudFormation, where it's sourced from
   * the fuller `exportResources` config).
   */
  enrichLiveAttrs?(options: { environment: string; stack?: string; stacks?: Array<string | { name: string; region?: string }>; owned?: boolean }): Promise<Record<string, Record<string, unknown>>>;

  /**
   * List runtime artifacts in the given environment. Opt-in.
   *
   * Use this for lexicons whose chant entities describe *authoring*
   * primitives rather than 1:1 cloud resources — e.g. Helm (charts vs
   * releases), Docker (Compose vs running containers). The contract is
   * context-keyed: given an environment, list all artifacts visible there.
   * There is no `declared` comparison axis — `state diff --live` reports
   * added/removed/changed between snapshots, not vs. declared.
   *
   * `entities` is passed for cases where the lexicon needs to know what
   * was declared in order to scope its enumeration (e.g. a per-tenant
   * runtime where the declared entities name which tenants to query).
   */
  listArtifacts?(options: {
    environment: string;
    entities: Map<string, { entityType: string; props: Record<string, unknown> }>;
    /** The deployed stack to scope enumeration to, for a multi-stack project
     * (see `stacks` in {@link ChantConfig}). Omitted for single-stack projects. */
    stack?: string;
  }): Promise<Record<string, ArtifactMetadata>>;

  // Live export (cloud → code)
  /**
   * Export full-fidelity import IR from a live API — the cloud→code primitive
   * that lets chant regenerate TypeScript from running cloud/cluster state.
   *
   * Deliberately separate from {@link describeResources}: that returns scrubbed
   * *output* metadata for diffing, this returns full *input* config — enough to
   * regenerate a resource, and therefore possibly containing secrets. The
   * scrubbing boundary stays single-purpose; never overload one method for both.
   *
   * The return type {@link ExportedTemplate} is branded distinct from the
   * observation types so a full-fidelity export can never flow into the
   * observation/`state` code paths by accident.
   *
   * `owned` is accepted now but inert until ownership marking exists (#119/#120).
   *
   * `verbatim` controls fidelity: by default an implementation strips
   * server-defaulted and server-managed fields to reach the declared shape
   * (the form a user would have authored). `verbatim: true` keeps them. Targets
   * whose live config is already the declared shape (e.g. a CloudFormation
   * original template) may ignore it.
   *
   * `skipUndeclarable` (`--skip-undeclarable`): an implementation that fails
   * an import for live objects no declaration can hold, naming them, imports
   * the rest instead and returns them as warnings.
   */
  exportResources?(options: {
    environment: string;
    /** The deployed stack to export from, for a multi-stack project (see
     * `stacks` in {@link ChantConfig}, #932). When omitted, an implementation
     * keeps its single-stack convention (AWS: the stack named after
     * `environment`). */
    stack?: string;
    /** AWS region the stack is in (multi-region estates). */
    region?: string;
    selector?: ResourceSelector;
    owned?: boolean;
    verbatim?: boolean;
    skipUndeclarable?: boolean;
  }): Promise<ExportedTemplate>;
}

/**
 * One resource {@link LexiconPlugin.teardownOwned} would delete (#1222).
 * Identity only — no delete happens on this path.
 */
export interface TeardownCandidate {
  /** chant entity name where a declared mapping exists, else the provider-side name. */
  name: string;
  /** Resource type (e.g. "AWS::S3::Bucket", "K8s::Apps::Deployment"). */
  type: string;
  /** Provider-side identifier, when the read surfaces one. */
  physicalId?: string;
  /**
   * The stack/env identity read off the resource's own marker — read back,
   * never inferred. Core verifies it equals the requested identity and drops
   * the candidate otherwise.
   */
  marker: OwnershipMarker;
}

/**
 * One kind or entity a teardown enumeration could not read (#1089). A hole is
 * a claim of ignorance, not of absence: the plan must print it loudly, and the
 * execution half must refuse to call the env clean while holes exist.
 */
export interface TeardownHole {
  /** The unreadable kind or entity name. */
  name: string;
  /** Resource type, when known. */
  type?: string;
  /** Total verdict — the same vocabulary the observation envelope uses. */
  reason: UnobservedReason;
  /** Human-readable detail: the failing command, the unsupported kind. */
  detail?: string;
}

/** What {@link LexiconPlugin.teardownOwned} returns: the would-delete set plus its holes. */
export interface TeardownEnumeration {
  candidates: TeardownCandidate[];
  /** Omit or leave empty when every stamped kind was readable. */
  holes?: TeardownHole[];
}

/**
 * One candidate's fate after {@link LexiconPlugin.executeTeardown} (#1222).
 * `name` keys it back to the candidate it answers for.
 */
export interface TeardownOutcome {
  /** The candidate's `name`, verbatim. */
  name: string;
  /** Resource type, when the implementation carries it through. */
  type?: string;
  /** Provider-side identifier, when known. */
  physicalId?: string;
  /**
   * - `deleted` — gone, including already-gone (deletion is idempotent);
   * - `failed` — the delete errored (core retries these once);
   * - `not-prunable` — deliberately not deleted; `detail` says why;
   * - `retained` — owned and no longer declared, but deliberately kept
   *   (#1365 decision 5): a `generated-once` secret never enters the prunable
   *   set, because deleting it would destroy the only copy of material chant
   *   never held. Reported loudly, never deleted; deletion is an explicit act
   *   (`kubectl delete`, or a future gated op), never a sweep's.
   */
  outcome: "deleted" | "failed" | "not-prunable" | "retained";
  /** The error for `failed`, the reason for `not-prunable`/`retained`. */
  detail?: string;
}

/** What {@link LexiconPlugin.executeTeardown} returns: one outcome per candidate. */
export interface TeardownExecution {
  outcomes: TeardownOutcome[];
}

/**
 * The observation view of a lexicon — every capability except live export.
 *
 * State/observation code (snapshots, `state diff --live`) consumes lexicons
 * through this type so that `exportResources` is unreachable from those paths:
 * a full-fidelity {@link ExportedTemplate} (which may carry secrets) must never
 * be read where scrubbed {@link ResourceMetadata} is expected. A full
 * {@link LexiconPlugin} is assignable to this type; accessing `exportResources`
 * on it is a compile error.
 */
export type ObservationLexicon = Omit<LexiconPlugin, "exportResources">;

/**
 * Narrows which live resources {@link LexiconPlugin.exportResources} and the
 * `owned` filter operate on. Both fields are optional; omit to export all.
 */
export interface ResourceSelector {
  /** Restrict to a single chant resource type (e.g. "AWS::S3::Bucket"). */
  readonly type?: string;
  /** Restrict to a single resource name. */
  readonly name?: string;
}

/**
 * Full-fidelity import IR read from a live API, branded distinct from the
 * scrubbed observation metadata. It IS a {@link TemplateIR} — it feeds the
 * existing `templateGenerator()` unchanged — but the phantom brand keeps it
 * from being passed where observation metadata is expected, and keeps
 * observation metadata from being passed where an export is expected.
 *
 * The brand is type-only; nothing is added at runtime.
 */
export type ExportedTemplate = TemplateIR & {
  /** Phantom marker — never present at runtime. */
  readonly __fidelity?: "full-config";
  /**
   * The same export parsed again with a {@link ParseContext}, from the
   * objects already read: no second read of the live target. An exporter
   * that maps through its import parser offers this so `chant import --from`
   * can hand embedded content to the lexicon that owns it, as file import
   * does (#2995). Without it, embedded content is kept as written.
   */
  readonly reparse?: (context: ParseContext) => TemplateIR;
};

/**
 * Metadata about a deployed resource, returned by describeResources.
 */
/**
 * What a lexicon saw outside its declared estate (#1273): the resources
 * something declared references, and how they connect.
 *
 * Kept as its own result rather than folded into `describeResources` so every
 * consumer downstream can tell "what I manage" from "what I depend on" without
 * disentangling them — the same reason the change set separates `orphan` from
 * `runtimeChildren`.
 */
export interface DependencyObservation {
  /**
   * Undeclared resources, keyed by a stable id. Physical id is the natural
   * choice: these have no logical name, and the key has to match between a live
   * read and a snapshot replay or an overlay double-counts them.
   */
  resources: Record<string, ResourceMetadata>;
  /**
   * Relationships among the dependencies and back to the declared nodes that
   * reached them. Reported rather than reconstructed, because a reference
   * catalog can only resolve what it has an identity index for, and part of the
   * point here is expressing a hop the catalog does not model.
   */
  edges?: IREdge[];
}

/**
 * What {@link LexiconPlugin.subscribeChanges} is handed (#1981).
 *
 * `onChange` is the whole payload channel, and it has no payload. That is the
 * point: a substrate's change notification is a reason to look again, never
 * evidence of what is there. An implementation that wanted to pass the watch
 * event through would have nowhere to put it.
 */
export interface SubscribeChangesOptions {
  /** chant environment being watched. Resolves the same binding a read does. */
  environment: string;
  /** Directory whose `chant.config.ts` carries the binding. Defaults to cwd. */
  cwd?: string;
  /**
   * Declared entities for this lexicon, keyed by chant entity name. The same
   * map {@link LexiconPlugin.describeResources} receives, and the bound on
   * what a subscription may watch. An implementation scopes its streams to the
   * kinds and namespaces these entities name; it must never subscribe to the
   * whole substrate. Absent, or empty, means there is nothing in scope to
   * watch and the implementation should say so through {@link onError} rather
   * than widening.
   */
  entities?: Map<string, { entityType: string; props: Record<string, unknown> }>;
  /**
   * Something moved. No arguments, deliberately (see {@link
   * LexiconPlugin.subscribeChanges}). The caller re-observes from scratch and
   * nothing about the notification reaches what it reports.
   */
  onChange(): void;
  /**
   * The subscription died, or could not be established for part of its scope.
   * Reported once per occurrence; the caller logs it and falls back to its
   * timer. Never a throw once the subscription is live: a stream that ends is
   * a degradation, not a crash.
   */
  onError?(message: string): void;
  /** Aborts the subscription. Closing on abort is the implementation's job. */
  signal: AbortSignal;
}

/**
 * A live subscription handed back by {@link LexiconPlugin.subscribeChanges}
 * (#1981). `close()` releases every stream the subscription holds and resolves
 * once they are gone; it must be safe to call twice, and safe to call after
 * the subscription has already died on its own.
 */
export interface ChangeSubscription {
  close(): Promise<void>;
}

export interface ResourceMetadata {
  /** Entity type (e.g. AWS::S3::Bucket, K8s::Apps::Deployment) */
  type: string;
  /** Provider-assigned physical ID (ARN, resource ID, pod name) */
  physicalId?: string;
  /** Provider-specific status string */
  status: string;
  /** ISO timestamp of last update */
  lastUpdated?: string;
  /**
   * Cloud-assigned output properties. Two keys are read by `components status
   * --live` (#2513): `digest` (the artifact digest serving now) and `gitSha`
   * (the commit it was built from). Set them when the live read knows them; a
   * value that differs from the recorded release reports the component
   * `drifted`. See `LIVE_IDENTITY_ATTRIBUTES` in lifecycle/status.ts.
   */
  attributes?: Record<string, unknown>;
  /**
   * Live ownership verdict from the resource's marker (#119/#120). `owned` =
   * carries chant's marker; `foreign` = no marker; `unknown` = the lexicon has
   * no marker channel on this read path and says so rather than degrading
   * silently (#1089 — verdicts are total). Absent is read as `unknown`. The
   * change set reads this — never the snapshot — to decide whether an orphan is
   * a delete, and never escalates `unknown` to one.
   */
  ownership?: "owned" | "foreign" | "unknown";
  /**
   * What an ownership engine (choudoufu, plunge) observed about this resource
   * (#4520, #4527), read from the engine's graph document. `buildLiveGraphIr`
   * copies it onto the node beside `physicalId`. Never read for a decision:
   * the change set reads {@link ownership}, and no change set, lifecycle step
   * or Op imports `EngineFacts`. Absent unless an engine supplied it.
   */
  facts?: EngineFacts;
  /**
   * The key of the resource that registered this one as its child (#5403),
   * in the same key space as the observation's resources: a Pulumi
   * component for its children. `buildLiveGraphIr` copies it onto the node as
   * `IRNode.component`. Set only when the observation also holds that
   * resource. Absent otherwise.
   */
  component?: string;
  /**
   * The stack/env identity read off the resource's own ownership marker
   * (#1222) — the tags/labels/metadata chant stamped at synthesis, read back
   * verbatim on the same channel. This is what marker-scoped selection keys
   * on: {@link ownership} says "chant's", `marker` says *which* stack and env.
   *
   * Set only when the live model actually carries the channel and the
   * managed-by marker is present — an absent channel means an absent field,
   * never a guess. The granularity is whatever the channel reads at: aws's thin
   * read is sourced from `describe-stack-resources`, which returns no
   * per-resource tags, so it reads the STACK's own tags and every member of a
   * marked stack carries that stack's identity (#1998). A populated `marker`
   * does not by itself imply an {@link ownership} verdict on paths that do not
   * declare a marker channel.
   */
  marker?: OwnershipMarker;
  /**
   * Where this resource's owner-reference chain leads, for a live resource
   * that is not itself declared (#1077). A lexicon that maintains an
   * owner-reference graph (Kubernetes) sets this on an undeclared entry it
   * returns; the diff engine reads `{ root: "declared" }` as `runtime`
   * (a Pod a declared Deployment's controller created) rather than `orphan`.
   * Distinct from {@link ownership}: that is chant's own managed-by marker,
   * this is the provider's native parent/child graph — a runtime child
   * usually carries no chant marker of its own at all. Absent means the
   * lexicon supplies no chain, which is exactly today's behavior: every
   * undeclared live resource stays `orphan`.
   */
  ownerChain?: OwnerChainVerdict;
  /**
   * The instances of a `count` or `for_each` block (#4454), each with its own
   * verdict, keyed as the engine prints them (`[0]`, `["a"]`). The rest of
   * this metadata is the block's rollup over them. `buildLiveGraphIr` draws
   * each present instance as a node `<name><key>` under this one, or by the
   * declared graph's module-key rule when the instance carries a `scope`
   * (`estate/module.app[0]/aws_eip.pool[1]`, #4488), and the
   * overlay paints a declared instance from it. Absent when the lexicon reads
   * no instances, or the block is not expanded.
   */
  instances?: InstanceObservation[];
  /**
   * The declared node ids that reference this resource (#1273), set on an
   * undeclared resource observed only because something declared points at it —
   * the account's default VPC route table an instance routes through, a shared
   * subnet, a network someone else owns.
   *
   * A third kind of observed-but-undeclared resource, beside {@link ownership}
   * and {@link ownerChain}. Not an orphan: nobody is going to adopt or delete
   * the account's default VPC, so offering it as a delete candidate is wrong.
   * Not a runtime child either — nothing declared created it. It gets a runtime
   * child's drift treatment for the same reason: it is not yours, it changes on
   * its own, and alerting on it is noise.
   *
   * Carries the referrers rather than a bare flag so the reason a resource was
   * pulled in is answerable, and so a closure can be walked back to the declared
   * entity that justified it.
   */
  referencedBy?: string[];
  /**
   * Observed in the account, of a kind this estate manages, but neither
   * declared nor referenced by anything declared (#1278).
   *
   * The third and last category of observed-but-undeclared resource, after
   * {@link ownerChain}'s runtime children and {@link referencedBy}'s
   * dependencies. A default security group AWS creates per VPC is the type
   * case: nothing declares it, nothing points at it, and it is exactly what
   * "which of my security groups are unused" is asking about.
   *
   * Opt-in, because finding these means asking the provider what exists rather
   * than resolving out from what is declared, which is a broader read and a
   * different claim about what an observation is.
   */
  ambient?: boolean;
}

/**
 * Metadata about a runtime artifact, returned by listArtifacts. Same shape
 * as ResourceMetadata; the conceptual distinction is whether the lexicon's
 * chant entities have 1:1 runtime equivalents (resources) or whether the
 * runtime artifacts are created by tooling outside chant's entity model
 * (artifacts — e.g. Helm releases, Docker containers).
 */
export interface ArtifactMetadata {
  /** Artifact type (e.g. Helm::Release, Docker::Container) */
  type: string;
  /** Server-side identifier */
  physicalId?: string;
  /** Provider-specific status string */
  status: string;
  /** ISO timestamp of last update */
  lastUpdated?: string;
  /** Provider-specific properties */
  attributes?: Record<string, unknown>;
}

/**
 * Type guard to check if a value is a LexiconPlugin.
 * Checks for required lifecycle methods in addition to name/serializer.
 */
export function isLexiconPlugin(value: unknown): value is LexiconPlugin {
  if (
    typeof value !== "object" ||
    value === null ||
    !("name" in value) ||
    typeof (value as Record<string, unknown>).name !== "string" ||
    !("serializer" in value) ||
    typeof (value as Record<string, unknown>).serializer !== "object"
  ) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    typeof obj.generate === "function" &&
    typeof obj.validate === "function" &&
    typeof obj.coverage === "function" &&
    typeof obj.package === "function"
  );
}
