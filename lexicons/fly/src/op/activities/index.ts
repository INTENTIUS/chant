/**
 * fly Op activities — resolved by the core activity registry when a project's
 * `chant.config.ts` lists the `fly` lexicon. Contributes the native flaps
 * applier (`flyApply`), which speaks the Fly Machines REST API directly (no
 * flyctl, no state file), and the mudflaps emulator lifecycle it is tested
 * against.
 */
export {
  flyApply,
  toApplyResult,
  flyDelete,
  applyApp,
  applyMachine,
  destroyMachine,
  deleteApp,
  listMachines,
  listVolumes,
  listIps,
  listCerts,
  listSecrets,
  checkSecretExists,
  pruneMachines,
  waitForMachine,
  acquireLease,
  releaseLease,
  withLease,
  resolveEndpoint,
  parsePlan,
  isAppRequest,
  isMachineRequest,
  isVolumeRequest,
  isIpRequest,
  isCertRequest,
  isSecretRequest,
  isValuelessSecret,
  machineAppSegment,
  resourceAppSegment,
  secretNameSegment,
  ipType,
  declaredIpType,
  resolveApp,
  appNameFromRequest,
  isChantOwned,
  configEqual,
  isLeaseConflict,
  defaultFlyHttp,
  DEFAULT_FLAPS_BASE_URL,
  LEASE_NONCE_HEADER,
} from "./fly-apply";
export type {
  FlyApplyArgs,
  FlyPlan,
  FlapsRequest,
  FlapsMachine,
  FlapsVolume,
  FlapsIp,
  FlapsCert,
  FlapsSecret,
  FlyHttp,
  WaitOpts,
  ApplyCtx,
} from "./fly-apply";

// The release a Machine serves and the site steps over the Machines API
// (#2736, ws-056): upload and start, exec (migrations), restart, stop, verify,
// restore. `loadActivities(["fly"])` binds these by name; the `fly-release`
// and `fly-rollback` capabilities compose them.
export {
  flyMachineRelease,
  flyMachineExec,
  flyMachineRestart,
  flyMachineStop,
  flyMachineVerify,
  flyMachineRestore,
} from "./machine-release";
// The fly-release capability as an Op step (#2782): a release Op's ship phase.
export { flyRelease } from "./fly-release-step";
export type { FlyReleaseArgs, FlyReleaseResult } from "./fly-release-step";
// The fly-rollback capability as an Op step (#2800): a rollback Op's restore.
export { flyRollback } from "./fly-rollback-step";
export type { FlyRollbackArgs, FlyRollbackResult } from "./fly-rollback-step";
export type {
  MachineRelease,
  FlyMachineReleaseArgs,
  FlyMachineReleaseResult,
  MachineFile,
  FlyMachineExecArgs,
  FlyMachineExecResult,
  FlyMachineStateArgs,
  FlyMachineVerifyArgs,
  FlyMachineRestoreArgs,
} from "./machine-release";

// mudflaps (Fly Machines API emulator) lifecycle — boots/tears down the local
// flaps target flyApply is exercised against.
export {
  flapsUp,
  flapsDown,
  flapsRunCommand,
  flapsRmCommand,
  flapsExistsCommand,
  flapsHealthUrl,
  flapsEndpoint,
} from "./flaps";
export type { FlapsUpArgs, FlapsDownArgs } from "./flaps";

// Sprites (sprites.dev) — the other Fly product: imperative, checkpointable
// sandbox activities. `loadActivities(["fly"])` provides these; the fake lives
// in `sprites-fake.ts` and is imported only by tests (not an activity). Unlike
// Machines, Sprites have no desired state to reconcile — they are runtime
// primitives driven inside an Op, with checkpoint-as-compensation as the
// headline capability.
export {
  spriteCreate,
  spriteExec,
  spriteCheckpoint,
  spriteRestore,
  listCheckpoints,
  spriteDestroy,
  spriteDelete,
  spriteUrl,
  resolveSpritesEndpoint,
  resolveSpritesToken,
  defaultSpritesHttp,
  spriteCreateBody,
  parseCreateResponse,
  accumulateExecFrames,
  parseCheckpointNdjson,
  pickCheckpointByComment,
  splitCommand,
  spriteExecWsUrl,
  DEFAULT_SPRITES_BASE_URL,
} from "./sprites";
export {
  SPRITES_API_VERSION_HEADER,
  SPRITES_1_API_VERSION,
  SPRITES_2_API_VERSION,
  resolveSpritesApiVersion,
} from "./sprites-api-version";
export type { SpritesApiVersion } from "./sprites-api-version";
export type {
  SpritesHttp,
  SpriteCreateArgs,
  SpriteCreateResult,
  SpriteExecArgs,
  SpriteExecResult,
  SpriteCheckpointArgs,
  SpriteCheckpointResult,
  SpriteRestoreArgs,
  ListCheckpointsArgs,
  Checkpoint,
  SpriteDestroyArgs,
  SpriteDeleteArgs,
  SpriteUrlArgs,
  SpriteUrlResult,
} from "./sprites";

// Sprite Services activities (#2711) — imperative create/get/list/start/stop/
// delete/logs for one background service at a time, the single-service
// primitives underneath `spriteApplyServices`'s batch reconcile.
// `loadActivities(["fly"])` binds these; the step builders live in core.
export {
  spriteServiceCreate,
  spriteServiceGet,
  spriteServiceList,
  spriteServiceStart,
  spriteServiceStop,
  spriteServiceDelete,
  spriteServiceLogs,
  spriteServiceCreateBody,
  parseServiceLogNdjson,
} from "./sprite-services";
export type {
  SpriteService,
  SpriteServiceState,
  SpriteServiceCreateArgs,
  SpriteServiceGetArgs,
  SpriteServiceListArgs,
  SpriteServiceStartArgs,
  SpriteServiceStopArgs,
  SpriteServiceDeleteArgs,
  SpriteServiceLogsArgs,
  SpriteServiceLogsResult,
} from "./sprite-services";

// A sprite's services as resources a ConvergeOp observes and converges (#2778):
// the observer step and the restart a converge rule dispatches.
export {
  spriteServicesObserve,
  spriteServiceRestart,
  declaredServices,
  resolveDeclaredServices,
  findSpriteEnv,
  parseServicesList,
  probeHealth,
} from "./sprite-service-converge";
export type {
  DeclaredSpriteService,
  SpriteServicesObserveArgs,
  SpriteServicesObserveResult,
  SpriteServiceRestartArgs,
  SpriteServiceRestartResult,
} from "./sprite-service-converge";

// Sprite filesystem activities (#848) — imperative file I/O over the fs API.
// `loadActivities(["fly"])` binds these; the step builders live in core.
export {
  spriteWriteFile,
  spriteReadFile,
  spriteListDir,
  spriteRemove,
  spriteFsUrl,
  defaultSpritesRawHttp,
} from "./sprite-fs";
export type {
  SpritesRawHttp,
  SpriteWriteFileArgs,
  SpriteReadFileArgs,
  SpriteReadFileResult,
  SpriteListDirArgs,
  SpriteDirEntry,
  SpriteRemoveArgs,
} from "./sprite-fs";

// Sprite config reconcile activities (#849) — the desired-state a Sprite carries:
// its outbound network policy and its background services. `loadActivities(["fly"])`
// binds these; the step builders live in core. Apply-activities, not a declarable
// resource — a Sprite has no build→plan→apply pipeline.
export {
  spriteApplyNetworkPolicy,
  spriteApplyServices,
  validateNetworkRules,
  networkRulesEqual,
  validateServices,
  serviceConfigEqual,
  parseServiceDefinitions,
  listedServiceDiffers,
  spriteEnvCreateArgs,
} from "./sprite-config";
// A box's declared services (#2880), read from its box block with `box: true`.
export { boxServices, expandServiceCommand, inStartOrder, serviceCommandArgv } from "./box-services";
export type { BoxServiceDeclaration } from "./box-services";
export type {
  NetworkRule,
  SpriteApplyNetworkPolicyArgs,
  SpriteApplyNetworkPolicyResult,
  ServiceSpec,
  SpriteApplyServicesArgs,
  SpriteApplyServicesResult,
  ServiceApplyAction,
  ListedService,
} from "./sprite-config";

// Sprite keep-alive Tasks activities (#847) — a hold that stops a Sprite pausing
// mid-session. `loadActivities(["fly"])` binds these; step builders live in core.
export {
  spriteTaskCreate,
  spriteTaskRefresh,
  spriteTaskRelease,
  spriteTasksUrl,
  spriteTaskUrl,
} from "./sprite-tasks";
export type {
  SpriteTaskCreateArgs,
  SpriteTaskRefreshArgs,
  SpriteTaskReleaseArgs,
} from "./sprite-tasks";

// spritzer (the Sprites API emulator) Docker lifecycle — the twin of mudflaps
// above. `spritesUp`/`spritesDown` resolve by name so an Op can boot/tear down
// the emulator as a modeled step; the sprite activities target it via
// SPRITES_BASE_URL.
export {
  spritesUp,
  spritesDown,
  spritesRunCommand,
  spritesRmCommand,
  spritesExistsCommand,
  spritesHealthUrl,
  spritesEndpoint,
} from "./sprites-emulator";
export type { SpritesUpArgs, SpritesDownArgs } from "./sprites-emulator";
