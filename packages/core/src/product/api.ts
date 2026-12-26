/**
 * `@intentius/chant/product/api` (chant#5711): the types a CI product built on
 * chant imports, under the names chant gives them, so a product aliases them
 * in place of writing its own copy:
 *
 *     export type { ControlEntry as ChantControlEntry } from "@intentius/chant/product/api";
 *
 * A name ending in `Module` is the part of one or more entry points a product
 * calls, as a type, for a lazy import or a test's fake. The engine's types are
 * in each lexicon's `product` entry: `@intentius/chant-lexicon-terraform/product`
 * and `@intentius/chant-lexicon-pulumi/product`.
 *
 * Types only: this file has no value at run time.
 */

// ── words, pipeline and comment actions ────────────────────────────────────

export type {
  CiProductAlias,
  CiProductApplyMode,
  CiProductApproval,
  CiProductCommand,
  CiProductCommentReplies,
  CiProductNotifyWords,
  CiProductNotifyWordsInput,
  CiProductStage,
  CiProductWords,
  CiProductWordsInput,
  ProductActionRequest,
} from "../ci-product-words";
export type { ForgeKind } from "../pr-forge";
export type { ProductAgentOptions, ProductCommentJob, ProductPipelineJobs, ProductPipelineOptions, ProductWavesBeforeMerge } from "../components/product-pipeline";
export type { ComponentPipelineOptions, OpPipelineFile, OpPipelineResult, ScheduledOpSpec } from "../lexicon";
export type { PendingGateByPlan } from "../lifecycle/gate-pending-by-plan";
export type { PendingApproval, PendingApprovalsInput } from "../lifecycle/pending-approvals";
export type { ApprovalGroupConfig, ApprovalRulesConfig } from "../pipeline/product";

/** What a product calls from `@intentius/chant/ci-product`. */
export type CiProductModule = Pick<
  typeof import("../ci-product"),
  | "AGENT_ALERT_FLOOR"
  | "AGENT_FACT_TRIGGERS_FLOOR"
  | "CI_AGENT_FLOOR"
  | "approveLine"
  | "assertProductWords"
  | "configureOtlp"
  | "traceLink"
  | "opWavesPostsApprovalStatus"
  | "parseRequiresList"
  | "pendingApprovals"
  | "pendingGatesByPlan"
  | "productActionFromEnv"
  | "productAlertAgent"
  | "productApplyFailedAgent"
  | "productDriftAgent"
  | "productPipelineJobs"
  | "productScheduleAgent"
  | "productVerifyFailedAgent"
  | "productWavesSpec"
  | "runChantInProcess"
  | "setActiveProductWords"
>;

// ── settings a product writes for chant ────────────────────────────────────

export type { CiLockGrain, CiLocks, CiPrEnvironment, CiWorkflow } from "../workspace/declaration";
export type { CiRunner } from "../ci-jobs";
export type { CloudIdentityRule } from "../ci-identity";
export type { PipelineEvidence } from "../ci-evidence-jobs";
export type { WaveSummarySpec } from "../ci-respond-summary-env";
export type { GatePolicyPack, GatePolicySettings, GatePolicySource } from "../gate-policy";
export type { CiResponses } from "../ci-respond";
export type { PrApplyRequire } from "../pr-requires";
export type { NotifyConfig, NotifyEventKind, SendNotifyOptions } from "../notify";
export type { GateQuorumAll, GateQuorumAny, GateQuorumNode, GateQuorumRule } from "../op/gate-quorum";
export type { CiHooks, GateApprovalSource, OpWave, OpWaveGatePolicy, OpWaveHook, OpWaveHookMoment, OpWaveHooks, OpWaveJobGroup, OpWavesSpec } from "../op/op-waves";

// ── capabilities, waves and hooks ──────────────────────────────────────────

export type { CapabilityRegistry, GroupFallback, GroupMemberStatus } from "../components/capability";
export type { PlanShape, PlanShapeEntry } from "../components/covered-round";

/** `@intentius/chant/components/check-hooks`: the writer a product's `init` adds a check hook with. */
export type CheckHooksModule = Pick<typeof import("../components/check-hooks"), "writeCiHook">;

/** `@intentius/chant/op/op-waves-capability`: the wave step contract. */
export type OpWaveStepModule = Pick<typeof import("../op/op-waves-capability"), "applyOpWaveStep" | "opWaveHoldsProblems" | "opWaveStepProblems" | "planOpWaveStep">;

// ── importing another tool's setup ─────────────────────────────────────────

export type { ReadProblem } from "./import/files";

// ── the control repo ───────────────────────────────────────────────────────

export type { ControlDispatch, ControlSettingsInput, ControlTarget } from "../control/dispatch";
export type {
  ControlEntry,
  ControlEntryKind,
  ControlLedgerPort,
  ControlPutResult,
  ControlSettingsValidator,
  ControlWriteOptions,
  ReadControlEntriesOptions,
} from "../control/records";
export type { ControlFileChange, ControlGenerator, ReconcileOptions, ReconcileOutcome, ReconcileProject, ReconcileTarget } from "../control/reconcile";

/** `@intentius/chant/ci-control`. */
export type CiControlModule = Pick<
  typeof import("../ci-control"),
  | "controlConfig"
  | "controlDispatchScript"
  | "controlNoteCheckout"
  | "controlPipelinePath"
  | "controlSettingsProblems"
  | "controlStatusContext"
  | "describeReconcile"
  | "dispatchControl"
  | "estateClaims"
  | "gitControlLedger"
  | "importControlConfig"
  | "putControlEntry"
  | "readControlEntries"
  | "reconcileProjects"
  | "resolveControlTarget"
  | "retireControlEntry"
>;

// ── gates and gated requests ───────────────────────────────────────────────

export type { GatedRequest } from "../lifecycle/gated-request-digest";
export type { GatedRequestRead } from "../lifecycle/gated-request";
export type { GatedOpAct, GatedOpInput, GatedOpResult } from "../lifecycle/gated-op";
export type { AppliedGateLine, AppliedGateRecord, FinishedGateRecord } from "../lifecycle/gate-applied";
export type { GateResolutionRecord, PendingGateRecord } from "../lifecycle/gate-ledger";
export type { GateAuditApply, GateAuditEntry, GateAuditGap, GateAuditInput, GateAuditLedger } from "../lifecycle/gate-audit";
export type { GateLedgerPort } from "../op/gate";

/** Where a gated request's stored attachment is (`lifecycle/gated-request`) and the reader of it (`lifecycle/git`). */
export type RequestProofModule = Pick<typeof import("../lifecycle/gated-request"), "gatedRequestAttachmentPath"> &
  Pick<typeof import("../lifecycle/git"), "readBlobFromPath">;

/** `@intentius/chant/lifecycle/gate-audit` with the git ledger port of `@intentius/chant/op`. */
export type GateAuditModule = Pick<typeof import("../lifecycle/gate-audit"), "deriveGateAudit" | "readGateAuditLedgers"> &
  Pick<typeof import("../op/gate"), "gitGateLedgerPort">;

// ── releases and publishing ────────────────────────────────────────────────

export type {
  CatalogAttestationInput,
  CatalogChangelogInput,
  CatalogComponent,
  CatalogConsumer,
  CatalogConsumersInput,
  CatalogFieldsInput,
  CatalogStatusInput,
  CatalogVersion,
  ReleaseCatalog,
  ReleaseCatalogInput,
  ReleaseStatusValue,
} from "../lifecycle/release-catalog";
export type { CatalogSiteSections } from "../lifecycle/release-catalog-site";
export type { ReleaseStatusRecord } from "../lifecycle/release-status";
export type { ReleaseRecord } from "../lifecycle/release-ledger";
export type { Redactor } from "../lifecycle/publish-credentials";

/** chant's release catalog: the model, the static site, the status records and the changelog. */
export type ReleaseCatalogModule = Pick<typeof import("../lifecycle/release-catalog"), "buildReleaseCatalog" | "parseReleaseCatalog"> &
  Pick<typeof import("../lifecycle/release-catalog-site"), "componentPath" | "renderCatalogSite" | "versionPath"> &
  Pick<typeof import("../lifecycle/release-status"), "RELEASE_STATUS_FILE" | "appendReleaseStatus" | "catalogStatusInputs" | "parseReleaseStatus" | "statusOf"> &
  Pick<typeof import("../lifecycle/release-changelog"), "releaseChangelog">;

/** `@intentius/chant/lifecycle/release-ledger`'s reader, for a ledger read from another remote. */
export type ReleaseLedgerReadModule = Pick<typeof import("../lifecycle/release-ledger"), "parseReleaseLedger" | "releaseLedgerLines">;

// ── the bucket check ───────────────────────────────────────────────────────

export type { BucketFinding, BucketReport, BucketStore, BucketVerdict } from "../bucket-check/types";
export type { BucketTarget, CheckBucketOptions } from "../bucket-check";

/** `@intentius/chant/bucket-check`. */
export type BucketCheckModule = Pick<typeof import("../bucket-check"), "BucketCheckError" | "checkBucket">;

// ── template requests ──────────────────────────────────────────────────────

export type { TemplateInput, TemplateInputKind, TemplateSpec } from "../template-request/template-spec";
export type { TemplateRequest, TemplateRequestCheck, TemplateRequestInput, TemplateRequestRefusal } from "../template-request/template-request";

/** `@intentius/chant/template-request`. */
export type TemplateRequestModule = Pick<
  typeof import("../template-request"),
  "checkTemplateRequest" | "makeTemplateRequest" | "parseTemplateSpec" | "requestBody" | "requestBranch" | "templateName"
>;

// ── MCP ────────────────────────────────────────────────────────────────────

export type { McpToolContribution, ToolAnnotations } from "../mcp/types";
export type { ProductMcpContext, ProductMcpHook } from "../cli/mcp/product-tools";

// ── drift, attribution and notify ──────────────────────────────────────────

export type { DriftIssueRecord } from "../drift-issue";
export type { DriftRecord } from "../drift-record";
export type { Attribution } from "../ci-audit/attribution";

/** `@intentius/chant/ci-audit`: the audit log reads behind drift attribution. */
export type CiAuditModule = Pick<typeof import("../ci-audit"), "attributeDrift" | "parseAuditLogSetting" | "routeAttributions">;

/** What a product sends a drift event with: `ci-product` and `notify`. */
export type DriftNotifyModule = Pick<typeof import("../ci-product"), "driftNotifyFields" | "productSendOptions"> &
  Pick<typeof import("../notify"), "makeNotifyEvent" | "sendNotify">;

// ── the estate, the report store and the audit record ──────────────────────

export type { DriftSchedule, LedgerEstate } from "../ci-estate";
export type { AuditKind, AuditLine, LedgerAuditOptions, ProductAuditFormat, ReadAuditOptions, WriteAuditOptions } from "../report-store";

/** `@intentius/chant/ci-estate` with the report store's address reader (`pr-report-url`). */
export type CiEstateModule = Pick<typeof import("../ci-estate"), "buildLedgerEstate" | "readEstateLedger" | "writeEstate"> &
  Pick<typeof import("../pr-report-url"), "parseReportUrl" | "reportGet" | "reportPut">;

/** `@intentius/chant/report-store`, the audit record's part. */
export type AuditRecordModule = Pick<typeof import("../report-store"), "AUDIT_RECORD_FILE" | "auditLinesFromLedger" | "readAuditRecord" | "writeAuditRecord">;

// ── the forge check ────────────────────────────────────────────────────────

export type { ForgeTarget } from "../pr-forge";
export type { ContractPipeline, LiveRepository } from "../forge-check/contract";
export type { ForgeCheckResult } from "../forge-check/types";

/** `@intentius/chant/forge-check` with `resolveCloudIdentity` from `ci-identity`. */
export type ForgeCheckModule = Pick<typeof import("../forge-check"), "describeForgeCheck" | "forgeCheck" | "forgeCheckExit" | "forgeCheckTarget" | "pipelineContract"> &
  Pick<typeof import("../ci-identity"), "resolveCloudIdentity">;

// ── the trust each cloud gives the jobs ────────────────────────────────────

export type { ContractTrust, FederatedCredential, TrustToken } from "../forge-check/trust-policy";
export type { JobEvent, JobToken } from "../forge-check/contract";

/** `@intentius/chant/product/trust-policy`. */
export type TrustPolicyModule = typeof import("./trust-policy");
