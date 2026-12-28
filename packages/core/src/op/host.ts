/**
 * `@intentius/chant/op/host` (#5716): what a lexicon that hosts op runs builds
 * its `opRuntime` from.
 *
 * - {@link createMachinePerRunRuntime}: the whole runtime for a host that
 *   starts a machine per run, on top of a {@link RunMachineHost}.
 * - The scripts a run is made of, for a host that keeps a machine between
 *   runs and drives them itself, as the e2b runtime does.
 * - The parsers for what a run prints and the reader of its records.
 *
 * It is an entry of its own, apart from `@intentius/chant/op`, because every
 * `*.op.ts` file loads that one. The fakes are in `@intentius/chant/op/host/fake`.
 */

export {
  finishScript,
  GIT_READ_TOKEN_ENV,
  GIT_TOKEN_ENV,
  HELD_FD_ENV,
  holdEnvToFd,
  HOSTED_RUN_ID_ENV,
  httpsRemote,
  INSTALL_ENV,
  ledgerScript,
  ledgerSyncFn,
  MACHINE_CLONE_DIR,
  MACHINE_STOP_GRACE_S,
  machineEntrypointScript,
  machineScriptNames,
  prepareScript,
  repoName,
  runCommand,
  runScript,
  SETUP_FAILED_EXIT,
  shellQuote,
  STOP_GRACE_S,
  STOPPED_EXIT,
  stopScript,
} from "./host/scripts";
export type { HostScriptNames, LedgerSyncNames, MachineEntrypointOptions, RunCommandInput } from "./host/scripts";
export { asRunRecord, asStepRecord, lineSplitter, outputTail, parseLedger, parseRunLine, statusFromRecord } from "./host/records";
export { repositoryRunLedger, settleRunRecords } from "./host/repository-ledger";
export type { HostedRunLedger, RepositoryRunLedgerOptions } from "./host/repository-ledger";
export {
  createMachinePerRunRuntime,
  isForgeTokenVar,
  OUTPUT_DRAIN_MS,
  RUN_METADATA_KEYS,
  runIdentityOf,
  RunMachineExistsError,
  runMachineName,
  runMetadata,
  withoutCredentials,
} from "./host/machine-runtime";
export type {
  MachinePerRunRuntimeOptions,
  MachinePerRunTarget,
  RunIdentity,
  RunMachine,
  RunMachineExit,
  RunMachineHost,
  RunMachineSpec,
} from "./host/machine-runtime";
export { MACHINE_LOST } from "./runtime";
