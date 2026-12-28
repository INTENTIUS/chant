export { Op, phase, activity, gate, effect, build, kubectlApply, helmInstall, helmInstallPinned, waitForStack, waitForReady,
         gitlabPipeline, lifecycleSnapshot, shell, sourceArchive, releasePlan, releaseRecord, composeChangeSet, lifecyclePlanChangeSet, readChangeSetPart, reviewAgent, releaseRollbackPlan, releaseRollbackRecord, decide, ensureSecret, teardown, envTeardown, k3dUp, k3dDown,
         k3sInstall, k3sUninstall, flociUp, flociDown,
         flociAzUp, flociAzDown, flociGcpUp, flociGcpDown, httpCheck,
         azGroupEnsure, azGroupDelete, azApply, azDelete, awsApply, awsDelete, gcpApply, gcpDelete, policyGate,
         guardValidate, workEvidence,
         spriteCreate, spriteExec, spriteCheckpoint, spriteRestore, listCheckpoints, spriteDestroy,
         spriteWriteFile, spriteReadFile, spriteListDir, spriteRemove,
         spriteApplyNetworkPolicy, spriteApplyServices,
         spriteTaskCreate, spriteTaskRefresh, spriteTaskRelease,
         spritesUp, spritesDown } from "./builders";
export { OpResource } from "./resource";
export { sleep } from "./activity-runtime";
export { checkSettings, clientHosts, emulatorLifecycle, emulatorsOf, endpointEnvVars, endpointOnHost, hostPortInUse, parsePublishedAddresses, pickReachableEndpoint } from "./emulator-lifecycle";
export type { EmulatorSpec, EmulatorCapability, EmulatorDeclaration, EmulatorIdentity, EmulatorSettingsRun, EmulatorUpArgs, EmulatorLifecycle, PublishedAddress } from "./emulator-lifecycle";
export { checkFreshness, compare, formatResult, latestRelease, parseVersion, unpinned } from "./emulator-freshness";
export type { FreshnessResult } from "./emulator-freshness";
export type { OpConfig, OpSchedule, OpWorkLease, PhaseDefinition, StepDefinition, ActivityStep, GateStep, EffectStep, OutcomeAttribute } from "./types";
export { outcomeAttributesOf, WORK_LEASE_STEP_ID, DRIFT_EXIT_CODE } from "./types";
export {
  RunWorkLease, workLeaseOutput, stewardWorkHolder, workLeaseProblems, workLeaseNeedsRunItem, LEASE_LOST, WORK_BRANCH_PREFIX,
} from "./work-lease-run";
export type { WorkLeaseOutput, WorkLeaseRunResult, WorkClaimOutcome, RunWorkLeaseOptions } from "./work-lease-run";
export { isValidCronExpression, cronSyntaxMessage, cronMatches, cronDueBetween } from "./cron";
export {
  WatchOp, ReconcileOp, ApplyOp, ConvergeOp,
  WorkflowAuditOp, PipelineAuditOp, LexiconUpgradeOp, IN_SCOPE_LEXICONS,
  BehaviourOp, RestoreDrillOp,
} from "./composites";
export type {
  WatchOpConfig, WatchOpResources,
  ReconcileOpConfig, ReconcileOpResources,
  ApplyOpConfig, ApplyOpResources,
  ConvergeOpConfig, ConvergeOpResources, ConvergeDial,
  WorkflowAuditOpConfig, WorkflowAuditOpResources,
  PipelineAuditOpConfig, PipelineAuditOpResources,
  LexiconUpgradeOpConfig, LexiconUpgradeOpResources,
  BehaviourOpConfig, BehaviourOpResources,
  RestoreDrillOpConfig, RestoreDrillOpResources,
} from "./composites";
export type {
  ConvergeSymptom, ResourceSymptom, ResourceObservation, ObservedResource, ResourceStatus,
} from "../lifecycle/symptoms";
export { parseResourceObservation, CONVERGE_RESOURCE_ENV } from "../lifecycle/symptoms";
export { receiptActivities, receiptCheckInput } from "./receipt-store";
export type {
  ReceiptStore, EffectReceiptRef, ReceiptCheckInput, ReceiptActivities, ReceiptActivityOptions,
  ReceiptReadArgs, ReceiptReadResult, ReceiptWriteArgs,
  ReceiptStalenessArgs, ReceiptStalenessResult, ReceiptStaleFinding,
} from "./receipt-store";
export { discoverOps } from "./discover";
export type { DiscoveredOp, OpDiscoveryResult } from "./discover";
export { generateOpsPipeline, generateOpWavesPipeline, opWavesProofSourcesAt, withOpSchedules } from "./generate-pipeline";
export type { GenerateOpsPipelineResult, GenerateOpWavesPipelineResult } from "./generate-pipeline";
export {
  OP_WAVE_APPLY_HOOKS_RUNNERS,
  OP_WAVE_DEFAULT_APPLY,
  OP_WAVE_DEFAULT_GATE_NAME,
  OP_WAVE_GATE_POLICIES,
  OP_WAVE_HOOK_MOMENTS,
  PR_LOOP_HOOK_MOMENTS,
  assertOpWaveHooks,
  assertOpWavesSpec,
  assertPrLoopHooks,
  opWaveApplyHooksRunBy,
  opWaveGateName,
  opWaveHookRuns,
  opWaveHooksAt,
  opWaveJobs,
  opWaveRecordPath,
  opWaveShare,
  opWavesCanaryWarnings,
} from "./op-waves";
export { opWavesQuorumFindings, opWavesQuorumWarnings, opWavesUnprovableQuorum, PLAIN_APPROVAL_MODES, UNPROVABLE_QUORUM_REFUSED, UNPROVABLE_QUORUM_REFUSED_FLOOR, type OpWavesProofSources } from "./op-waves-quorum-warnings";
export type { OpWave, OpWaveApplyHooksRunner, OpWaveGatePolicy, OpWaveHook, OpWaveHookFailure, OpWaveHookMoment, OpWaveHooks, OpWaveJob, OpWaveRun, OpWavesApprovals, OpWavesDigest, OpWavesInvolved, OpWavesOverride, OpWavesSpec } from "./op-waves";
export {
  OP_WAVE_APPLY_OUTCOMES,
  OP_WAVE_MAX_REPLANS,
  opWaveHooksAtBase,
  runStageHooks,
  runStageHooksAsync,
  spawnExecAsync,
  opWaveNeedsApproval,
  opWavePlanPath,
  opWavePlansPath,
  OP_WAVE_PLAN_PATH_FLOOR,
  OP_WAVES_PREVIEW_FLOOR,
  PROVEN_APPROVERS_FLOOR,
  opWaveRunsPath,
  opWaveReportDir,
  opWaveSetDigest,
  parseOpWavesSpec,
  recordOpWaveHeadPlans,
  readOpWaveHooksFile,
  readOpWavePolicy,
  runOpWave,
  runOpWaveApplyHooks,
  opWaveResourceLines,
} from "./op-waves-run";
export { movedSincePreview, shortAddress, type PlannedRunDigests } from "./op-waves-preview";
export type {
  OpWaveBaseRules,
  OpWaveDecision,
  OpWaveApplyHooksRun,
  OpWaveApplyOutcome,
  OpWaveAsyncExec,
  OpWaveExec,
  OpWaveHeldOn,
  OpWaveHoldRequest,
  OpWaveHookOutcome,
  OpWaveHookRun,
  OpWaveInProcessHook,
  OpWaveInProcessHookCall,
  OpWaveHandedFinished,
  OpWaveHooksFile,
  OpWaveHooksResult,
  OpWaveMember,
  OpWavePlanFile,
  OpWavePlansFile,
  OpWavePolicySource,
  OpWaveRunsFile,
  OpWaveShowAtBase,
  RecordHeadPlansOptions,
  RunOpWaveApplyHooksOptions,
  RunStageHooksAsyncOptions,
  RunStageHooksOptions,
  StageHooksRun,
  RunOpWaveOptions,
  RunOpWaveResult,
} from "./op-waves-run";
export {
  OP_WAVE_COST_FORMATS,
  OP_WAVE_COST_MEMBER,
  OP_WAVE_PARALLEL_STEP_FLOOR,
  OP_WAVE_STEP_WAVE_FLOOR,
  OP_WAVE_TOGETHER_MEMBER,
  opWaveCostVerdict,
  opWaveDiscoverInput,
  opWaveHoldsAt,
  opWaveHoldsProblems,
  opWaveStepInput,
  opWaveStepProblems,
  readCostEstimate,
} from "./op-waves-capability";
export type { OpWaveCostFormat, OpWaveCostHold, OpWaveCostVerdict, OpWaveHolds, OpWaveRunCost, OpWaveStep, OpWaveStepApply, OpWaveStepGroup, OpWaveStepPlan } from "./op-waves-capability";
export { notifyOpWave, opWaveNotifyFields } from "./op-waves-notify";
export {
  OP_WAVES_RENDER_SPEC_FLAG,
  OP_WAVES_SPEC_AT_ENV,
  OP_WAVES_SPEC_BASE_ENV,
  OP_WAVES_SPEC_COMMAND_ENV,
  OP_WAVES_SPEC_FILE_ENV,
  OP_WAVES_SPEC_RUNS_ENV,
  RUNTIME_WAVES_SPEC_FLOOR,
  RUNTIME_WAVES_SPEC_RUNS_AT_HEAD_FLOOR,
  opWavesRenderSpecEnv,
  opWavesRenderSpecProblems,
} from "./op-waves-render-spec";
export type { OpWavesRenderSpec } from "./op-waves-render-spec";
export { OP_WAVES_REMAINDER_FLOOR, opWaveApprovedChanges, opWaveCoverRemainder, opWaveRunCovered, opWaveStoppedApply, opWaveUnfinishedApply } from "./op-waves-remainder";
export type { AppliedGateChange, OpWaveCover, OpWaveRemainderMember } from "./op-waves-remainder";
export { OP_WAVE_STAND_DOWN_FLOOR, gitOpWaveNewerCommit, newerCommitOnBranch, opWaveDefaultBranch, opWaveRunBranch, opWaveStandDownReason, tipAppliesTargets } from "./op-waves-stand-down";
export type { OpWaveNewerCommit, OpWaveNewerCommitPort } from "./op-waves-stand-down";
export { OP_WAVE_RELEASE_RECORD_FLOOR, opWaveReleaseNames, opWaveReleaseProblems, releaseOfCommit } from "./op-waves-release";
export { gitOpWaveReleasePort } from "./op-waves-release-port";
export type { OpWaveReleaseNames, OpWaveReleaseOutcome, OpWaveReleasePort, OpWaveReleaseRequest } from "./op-waves-release";
export { OP_WAVE_AFTER_PLAN_WAVE_FLOOR, OP_WAVE_ANSWER_APPROVALS_FLOOR, foldPolicyRows, opWaveAfterPlanProblems, opWaveAfterPlanResultProblems, opWaveAfterPlanWaveResultProblems, runOpWaveAfterPlanHooks } from "./op-waves-after-plan";
export type { ProductWaveHook } from "./op-waves-after-plan";
export { opWaveProductStateDir } from "./op-waves-split";
export type { OpWaveAfterPlanHook, OpWaveAnswerApproval, OpWaveAfterPlanOutcome, OpWaveAfterPlanResult, OpWaveAfterPlanRun, OpWaveAfterPlanRunOutcome, OpWaveAfterPlanWave, OpWaveAfterPlanWaveOutcome, OpWaveAfterPlanWaveResult } from "./op-waves-after-plan";
export { OP_WAVE_AFTER_PLAN_FLOOR } from "./runtime";
export { OP_WAVE_RUN_HOOKS_FLOOR, opWaveRunHooksProblems } from "./op-waves-run-hooks";
export type { OpWaveAfterApplyResult, OpWaveBeforePlanResult, OpWaveRunHookApplied, OpWaveRunHookPlanned, OpWaveRunHookRun, OpWaveRunHooks } from "./op-waves-run-hooks";
export type { OpRunPolicyRow, OpRunWave, OpRunWavePlan, OpRunWaveTarget } from "./runtime";
export type { OpWaveOutcome } from "./op-waves-notify";
export { loadActivities, loadProfiles, resolveActivity } from "./activity-registry";
export type { ActivityFn } from "./activity-registry";
export { loadActivityContracts, mergeActivityContracts } from "./activity-contract-registry";
export type { LexiconActivityContractContributor } from "./activity-contract-registry";
export { ACTIVITY_PROFILES, ACTIVITY_PROFILE_NAMES, MAX_STEP_TIMEOUT } from "./activity-profiles";
export type { ActivityProfile, ActivityProfileName } from "./activity-profiles";
export { NonRetryableActivityError, nonRetryableFailure, KNOWN_OUTPUTS_KEY, withKnownOutputs, knownOutputsOf } from "./activity-failure";
export type { ErrorWithKnownOutputs } from "./activity-failure";
export { runOpLocally, parseDuration, OpRunFailure } from "./local-executor";
export type { StepRecord, OpRunResult, RunOpOptions } from "./local-executor";
export { currentOpRun, withOpRunContext } from "./run-context";
export type { OpRunContext, PassedGate } from "./run-context";
export { evaluateGate, gitGateLedgerPort, memoryGateLedgerPort, approveCommand, describeGateMismatch, gateIsSealed, opWaveGateReportPath } from "./gate";
export type { GateLedgerPort, GateCheck, GateCheckInput, PendingGatePush, GateDigestMismatch, GateQuorumProgress, GateTally } from "./gate";
export { tallyGateApprovals, humanQuorumSince, approverOf } from "./gate";
export { planGateResumes, standingGateFacts } from "./gate-resume-plan";
export type { GateResumeCandidate, GateResumeReason, GateAnswering, PlanGateResumesInput } from "./gate-resume-plan";
export {
  gateApprovalProblems, gateContextDigest, gatePolicyRequest, gatePolicyVersion, isGatePolicyRef, loadGatePolicyEvaluator, GATE_APPROVAL_MODES, AGENT_PASSES_ALONE_KEY,
} from "./gate-approval";
export { AGENT_PASSES_ALONE_FLOOR, agentPermitBuildFindings, opGatesWithApproval, stageGateNames } from "./agent-permit";
export type { AgentPermitFindings, AgentPermitGateEntry, AgentPermitOpGate } from "./agent-permit";
export type {
  GateApproval, GateApprovalMode, GateApprover, GateContextValue, GatePolicyAnswer, GatePolicyDecision,
  GatePolicyEvaluator, GatePolicyRef, GatePolicyRequest, GateQuorum, ResolvedGateApproval,
} from "./gate-approval";
export {
  quorumRules, quorumRulesFor, quorumNeed, quorumProblems, quorumRuleProgress, quorumRuleLine, quorumWaiting, rolesOf, trustQuorumJudge, UNPROVEN_JUDGE,
  changeInvolvement, involvedWhy, principalNames, recordedReviewApprovals, recordedReviewOf, requestedByTrailers,
  quorumNodes, quorumTreeProgress, quorumGroupLine, quorumGroupLines, quorumRuleSites, ruleAdmits, isQuorumAll, isQuorumAny, isQuorumGroup, QUORUM_MAX_DEPTH,
} from "./gate-quorum";
export type {
  GateQuorumRule, GateQuorumSpec, GateQuorumJudge, GateQuorumRuleProgress, QuorumJudgement, QuorumApprover, TrustQuorumInput, QuorumInvolvement, RecordedReview,
  GateQuorumAll, GateQuorumAny, GateQuorumNode, GateQuorumGroupProgress, GateQuorumTreeProgress,
} from "./gate-quorum";
// #5354: rejecting the digest a gate waits on.
export { GATE_REJECTION_FLOOR, gateRejections, rejectionRefusal, rejectionLine, rejectsDigest, type GateRejectionInput, type GateRejections } from "./gate-reject";
export { GATE_REJECTION_NAMESPACE, gateRejectionPath, gateRejectionPayload, parseGateRejections, rejectionReasonProblem, rejectionSealRefusal, type GateRejectionRecord, type SealedGateRejection } from "../lifecycle/gate-rejection";
export {
  gatePlanSummary, gatePlanSummaryOfResult, changeSetOfResult, GATE_PLAN_CONTEXT_KEY, GATE_PLAN_ADDRESS_LIMIT,
} from "./gate-plan-context";
export type { GatePlanSummary } from "./gate-plan-context";
export {
  computePlanDigest, isPlanDigest, describePlanDigest, samePlanDigest, PLAN_DIGEST_ALGORITHM, PLAN_DIGEST_PREFIX,
} from "../lifecycle/plan-digest";
export { gateName, usesDeprecatedGateKey, DEPRECATED_GATE_KEY_WARNING } from "./gate-name";
export type { GateNamed } from "./gate-name";
export { gatePointOf, gatePointProblems, gatePointInputs, gateSubject, GATE_POINT_INPUTS, DEFAULT_GATE_POINT_PASS } from "./gate-point";
export type { GatePoint, GatePointFacts } from "./gate-point";
export { evaluatePointGate, workspaceGatePointAsker } from "./gate-point-run";
export type { GatePointAsker, GatePointQuestion, GatePointRequest, PointGateCheck, PointGateInput } from "./gate-point-run";
export { createLocalOpRuntime } from "./runtimes/local";
export { runStateOf, MACHINE_LOST } from "./runtime";
export type {
  OpRuntimeProvider, OpRunHandle, OpRunStartOptions, OpGateResolveOptions, OpRuntimeProfileOptions,OpRunState, OpRunStatus,
  OpRunRecord, OpRunRecordInput, OpRunPhaseRecord, OpRunStepRecord, OpRunFailureReason,
} from "./runtime";
export { buildOpIR, serializeOpIR, opConfigFromIR, OP_IR_FORMAT_VERSION } from "./op-ir";
export type {
  OpIR, OpIRPhase, OpIRStep, OpIRActivityStep, OpIRGateStep, OpIREffectStep, OpIRActivityContract,
} from "./op-ir";
export { renderHuman, renderJson } from "./local-output";
export {
  activityContract, isActivityContract, collectActivityContracts, validateActivitySteps, KNOWN_ACTIVITY_PROFILES,
  pathExistsInSchema, readsSecretOutput,
} from "./activity-contract";
export type { ActivityContract, ActivityContractIssue } from "./activity-contract";
export { validateGateResume, resumeGatesOf, decideGateResume } from "./gate-checkpoint";
export type { ResumeGate, GateResumeDecision } from "./gate-checkpoint";
export type { GateCheckpoint } from "../lifecycle/gate-checkpoint";
export { stepOutput, isStepOutputRef, collectStepOutputRefs, validateStepOutputRefs, validateStepOutputRefScope, makeOutProxy } from "./step-output-ref";
export type { StepOutputRef, WithStepRefs } from "./step-output-ref";
export type { NamedActivityStep } from "./builders";
export {
  eq, neq, gt, gte, lt, lte, truthy, falsy, allOf, anyOf,
  evaluatePredicate, isWellFormedPredicate, predicateReferencesField,
  run, report,
  when, duplicateRuleIds,
  DEFAULT_FLAP_THRESHOLD,
} from "./converge-rule";
export type {
  FieldComparisonOp, FieldTruthinessOp,
  FieldComparisonPredicate, FieldTruthinessPredicate, AllOfPredicate, AnyOfPredicate, SymptomPredicate,
  RunAction, ReportAction, RuleAction, ConvergeRule,
} from "./converge-rule";
export {
  discoverConvergeOps, runOperatorRound, runOperatorForever, formatRoundLine,
  formatSignalLine, DEFAULT_OPERATOR_INTERVAL_MS, acquireStewardLease,
  acquireStewardTurn, STEWARD_TURN_WAIT_MS, createBesideState, waitForBesideRuns, stopBesideRuns,
} from "./operator";
export type { BesideState } from "./operator";
export {
  spawnBesideRun, inProcessBesideLauncher, holdBesideLease, askReady, DEFAULT_READY_TIMEOUT_MS,
} from "./steward-beside";
export type { BesideStart, BesideExit, BesideHandle, BesideLauncher, BesideWhy, HeldBesideLease, ReadyAnswer } from "./steward-beside";
export {
  declareSteward, isStewardDeclaration, stewardFormFor, stewardOpConfig, normaliseStewardForm, stewardLeaseName,
  stewardTurnLeaseName, stewardBesideOf, stewardBesideFor, stewardTurnOps, readinessKeys,
  STEWARD_KIND, STEWARD_FORMS, STEWARD_NAME_PATTERN, DEFAULT_STEWARD_ENV,
} from "./steward";
export type {
  StewardDeclaration, StewardDeclarationConfig, StewardForm, StewardFormSpec, StewardOpInput,
  StewardBeside, StewardBesideInput,
} from "./steward";
export { discoverStewards } from "./discover";
export {
  askPointInRun, brokeredModelAsk, isPointWait, PointWait, DEFAULT_INFERENCE_CAPABILITY,
} from "./steward-points";
export type { AskPointInRunOptions, BrokeredModelAsk, WaitingPoint } from "./steward-points";
export { GateWait, isGateWait } from "./gate-wait";
export {
  currentStewardTurn, enterStewardTurn, setStewardTurn, resetStewardTurn, STEWARD_ENV,
} from "./steward-turn";
export type { StewardTurn } from "./steward-turn";
export { reportRunActivity, readInFlightRun, RUN_ACTIVITY_ENV, RUN_ID_ENV } from "./run-live";
export type { InFlightRun, InFlightRecord, InFlightPhase, InFlightActivityLine } from "./run-live";
export type { DiscoveredSteward, StewardDiscoveryResult } from "./discover";
export type {
  OperatorTickEvent, OperatorRoundOptions, OperatorLoopOptions,
  ChangeSubscriber, OperatorSignalEvent,
} from "./operator";
export { createChangeSignalGate, DEFAULT_SIGNAL_FLOOR_MS } from "./change-signal";
export type { ChangeSignalGate, ChangeSignalGateOptions, WakeReason } from "./change-signal";
export { classifyOpVerbClass, isGated } from "./op-verb-class";
export type { OpVerbClass } from "./op-verb-class";
export { takeProfileAndId } from "./builders";

// The factory reference Op (#3406, ws-087).
export { factoryOp, factoryOpConfig, factoryReady } from "./factory";
// The factory's rules themselves (#3406) are values in workspace code, which no level 0 command may load (#2526), so only their
// types are re-exported here. An orchestrator's own tools, such as a retry command a UI runs, import the values from
// `@intentius/chant/workspace/factory-rules`.
export type { FactoryItem, FactoryContext, FactoryClaim, FactoryHold, RetryState } from "../workspace/factory-rules";
export type { FactoryOpOptions } from "./factory";
