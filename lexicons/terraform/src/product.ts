/**
 * `@intentius/chant-lexicon-terraform/product` (chant#5711): the Terraform
 * types a CI product built on chant imports, beside core's
 * `@intentius/chant/product/api`. A name ending in `Module` is the part of one
 * or more entry points a product calls.
 *
 * Types only: this file has no value at run time.
 */

// ── the composed run ───────────────────────────────────────────────────────

export type { ComposedRead, ComposeFallback, ComposeFallbackKind, Composition, CompositionInput, ExpectedBinary } from "./compose";
export type { ComposedRunOptions, ComposeHook, ComposeHookMoment, ComposedStateWrite, StateMemberOutcome, StateRunApply, StateRunPlan } from "./compose/run";
export type { ComposedMemberOutcome, ComposedRunApply, ComposedRunner, ComposedRunPlan, EstateRunOptions } from "./compose/estate";
export type { ComposedRoot } from "./compose/root";
export type { ComposedMemberPlan, ComposedMemberRead } from "./compose/slice";
export type { MemberApply } from "./compose/apply-events";

/** `compose`. */
export type ComposeModule = Pick<typeof import("./compose"), "compositionFor" | "moduleNames" | "readOrder">;

/** `compose/run`, `compose/estate`, `compose/slice` and `compose/root`. */
export type ComposeRunModule = Pick<typeof import("./compose/run"), "ComposedRun"> &
  Pick<typeof import("./compose/estate"), "EstateRun"> &
  Pick<typeof import("./compose/slice"), "moduleValues"> &
  Pick<typeof import("./compose/root"), "writeEstateRoot">;

/** `plan-shape`. */
export type PlanShapeModule = Pick<typeof import("./plan-shape"), "terraformPlanShape">;

/** `lint/post-synth/tf046`. */
export type Tf046Module = Pick<typeof import("./lint/post-synth/tf046"), "checkLocalRecordStore" | "tf046">;

// ── the module catalog ─────────────────────────────────────────────────────

export type { ModuleCompatibility, ModuleRefusalSummary } from "./module-catalog";

/** `module-catalog`. */
export type ModuleCatalogModule = Pick<typeof import("./module-catalog"), "MODULE_CATALOG_SOURCE" | "MODULE_COMPATIBILITY_PAGE" | "moduleCompatibility">;

// ── the registry: docs, consumers, targets, proxies and sources ────────────

export type { ModuleConsumer } from "./pin/consumers";
export type { DeprecatedPin, DeprecatedPinsResult } from "./registry/deprecated";
export type { ModuleDocs, TerraformDocsRunner } from "./registry/docs";
export type { ModuleAddress, ModulePublishTarget, ModuleTargetDeps, ModuleVersionContext } from "./registry/targets";
export type { RegistryProxy } from "./registry/proxies";
export type { UnreadSource, UsedSource } from "./used-sources";

/** `registry`: the docs extractor, the consumer scan, the catalog reader and the deprecated-version check. */
export type RegistryCatalogModule = Pick<
  typeof import("./registry"),
  "CATALOG_PATH" | "deprecatedPins" | "moduleConsumers" | "moduleDocs" | "normalizeModuleSource" | "readRegistryCatalog" | "terraformCatalogFields" | "terraformCatalogSections"
>;

/** `registry`'s module targets, with core's redactor and publish error. */
export type ModuleTargetsModule = Pick<typeof import("./registry"), "artifactoryModuleTarget" | "gitlabModuleTarget" | "hcpModuleTarget" | "nexusModuleTarget"> &
  Pick<typeof import("@intentius/chant/lifecycle/publish-credentials"), "createRedactor"> &
  Pick<typeof import("@intentius/chant/lifecycle/release-publish"), "PublishTargetError">;

/** `registry`'s proxy forms and the reads through them. */
export type RegistryProxiesModule = Pick<typeof import("./registry"), "artifactoryProxy" | "fetchTarball" | "moduleThroughProxy" | "nexusProxy" | "providerThroughProxy" | "registryLocation">;

/** `registry`'s source reading and forms. */
export type SourceFormsModule = Pick<typeof import("./registry"), "lockedProviders" | "moduleSourceForms" | "providerAddressForms" | "usedSources">;

// ── state operations and day-2 actions ─────────────────────────────────────

export type { BinaryExec } from "./state/exec";
export type { GatedStateOpInput, GatedStateOpResult, RootRun } from "./state-ops";
export type { InvokeActionInput, InvokeActionResult } from "./action-ops";

/** `state-ops` and `action-ops`, with core's reader of the gated requests. */
export type StateOpsModule = Pick<typeof import("./state-ops"), "applyPlanFile" | "forceUnlockState" | "gatedStateOp" | "planCopy" | "planStateCheck" | "pushStateFile"> &
  Pick<typeof import("./action-ops"), "ACTION_ADDRESS" | "invokeAction"> &
  Pick<typeof import("@intentius/chant/lifecycle/gated-request"), "readGatedRequests">;

// ── template rendering ─────────────────────────────────────────────────────

export type { RenderAddonCallOptions, RenderAppRootOptions, RenderedFile } from "./template";

/** `template`. */
export type TemplateRenderModule = Pick<typeof import("./template"), "TemplateRenderError" | "renderAddonCall" | "renderAppRoot" | "terraformInputType">;
