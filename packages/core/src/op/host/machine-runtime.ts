/**
 * An op runtime that starts a machine for each run (#5716).
 *
 * {@link createMachinePerRunRuntime} is the whole {@link OpRuntimeProvider};
 * a lexicon supplies a {@link RunMachineHost}, which starts, watches, stops and
 * removes machines and knows nothing about ops, git or ledgers.
 *
 * A run is one script (`machineEntrypointScript`), which clones the
 * repository, runs the op and pushes the run record to `chant/lifecycle`. The
 * record is the answer: the client reads it off the machine's output when the
 * host can stream that, and off the repository when it cannot, so a client
 * that dies loses nothing. `status`, `log` and `list` read the repository's
 * ledger, plus the host's list of machines for a run still going.
 *
 * The host's own metadata is the only state: a machine carries the op, the
 * run id and the start time it was made for.
 */

import { createHash, randomUUID } from "node:crypto";
import { loadChantConfig, type ChantConfig } from "../../config";
import { buildRunRecord } from "../../lifecycle/run-ledger";
import type { StepRecord } from "../local-executor";
import {
  MACHINE_LOST,
  RUN_CANCELLED,
  type OpRunFailureReason,
  type OpRunHandle,
  type OpRunRecord,
  type OpRunStartOptions,
  type OpRunStatus,
  type OpRuntimeProvider,
} from "../runtime";
import type { OpConfig } from "../types";
import { lineSplitter, parseRunLine, statusFromRecord } from "./records";
import { repositoryRunLedger, type HostedRunLedger } from "./repository-ledger";
import { CHANT_EXIT } from "../../exit-codes";
import { FORGE_TOKEN_VARS } from "../../forge-token-vars";
import { GIT_READ_TOKEN_ENV, GIT_TOKEN_ENV, HOSTED_RUN_ID_ENV, httpsRemote, machineEntrypointScript, MACHINE_SCRIPT_LIMIT, machineScriptNames, SETUP_FAILED_EXIT, STOPPED_EXIT } from "./scripts";

/** Which run a machine was made for. The host stores it on the machine and gives it back from `list`. */
export interface RunIdentity {
  /** The repository, so several can share one app or namespace. */
  repo: string;
  op: string;
  runId: string;
  /** ISO-8601. */
  startedAt: string;
  /** Which part of the op the machine runs (`OpRunCommand.unit`), such as `wave-1-share-2`. Absent for a run of the whole op. */
  unit?: string;
}

/** What {@link runMetadata} writes, by field. Each key is also a valid Kubernetes annotation key. */
export const RUN_METADATA_KEYS = {
  repo: "chant/run-repo",
  op: "chant/run-op",
  runId: "chant/run-id",
  startedAt: "chant/run-started",
  unit: "chant/run-unit",
} as const satisfies Record<keyof RunIdentity, string>;

/** A run's identity as string metadata: Fly machine metadata, Kubernetes annotations. The values are not all valid label values. */
export function runMetadata(run: RunIdentity): Record<string, string> {
  return Object.fromEntries((Object.keys(RUN_METADATA_KEYS) as (keyof RunIdentity)[]).flatMap((f) => (run[f] === undefined ? [] : [[RUN_METADATA_KEYS[f], run[f]]])));
}

/** The identity {@link runMetadata} wrote, or `undefined` for a machine that is not a chant run. */
export function runIdentityOf(metadata: Record<string, string | undefined> | undefined): RunIdentity | undefined {
  const [repo, op, runId, startedAt] = [RUN_METADATA_KEYS.repo, RUN_METADATA_KEYS.op, RUN_METADATA_KEYS.runId, RUN_METADATA_KEYS.startedAt].map((k) => metadata?.[k]);
  const unit = metadata?.[RUN_METADATA_KEYS.unit];
  return repo && op && runId && startedAt ? { repo, op, runId, startedAt, ...(unit ? { unit } : {}) } : undefined;
}

/**
 * How a machine ended.
 *
 * - `exited`: the entrypoint ran to its end. `reason` is the host's word for a
 *   kill it knows about, such as `OOMKilled`.
 * - `stopped`: it was stopped on request and the host has no exit code.
 * - `lost`: it went away without the entrypoint ending: destroyed, evicted,
 *   its host failed, or the host no longer knows it.
 */
export type RunMachineExit =
  | { kind: "exited"; exitCode: number; reason?: string }
  | { kind: "stopped" }
  | { kind: "lost"; reason: string };

/** A machine the host has, made for a run. */
export interface RunMachine {
  /** The host's id for it, as a person would look it up. */
  id: string;
  run: RunIdentity;
  /** Set once the machine has ended and the host still has it. Absent while it is starting or running. */
  exit?: RunMachineExit;
}

/** What to start. */
export interface RunMachineSpec {
  run: RunIdentity;
  /**
   * The same for every run of one op of one repository: lowercase letters,
   * digits and `-`, at most 56 characters. Use it as the machine's name where
   * the platform keeps names unique, so that of two runs started at once the
   * platform refuses the second.
   */
  name: string;
  /** What the machine runs: `["bash", "-c", <script>]`. */
  command: string[];
  /** Environment that may be stored in the open. */
  env: Record<string, string>;
  /** Environment that holds credentials. */
  secretEnv: Record<string, string>;
  /** Aborts when the run is cancelled. A host whose start can wait for a machine gives up on it and throws. */
  signal?: AbortSignal;
  /** The machine runs a commit that has not merged. A host that hands over secrets of its own leaves out every one {@link isForgeTokenVar} names. */
  change?: true;
}

/** Whether a variable by this name holds a token that may write to the repository, which a machine with {@link RunMachineSpec.change} never gets. */
export function isForgeTokenVar(name: string): boolean {
  return name === GIT_TOKEN_ENV || (FORGE_TOKEN_VARS as readonly string[]).includes(name);
}

/** Thrown by {@link RunMachineHost.start} when the platform already has a machine of that name. */
export class RunMachineExistsError extends Error {
  constructor(name: string) {
    super(`a machine named "${name}" already exists`);
    this.name = "RunMachineExistsError";
  }
}

/** The platform machines run on. */
export interface RunMachineHost {
  /**
   * Start a machine that runs `spec.command` once and is never restarted,
   * with `spec.run` stored where {@link list} finds it.
   */
  start(spec: RunMachineSpec): Promise<RunMachine>;
  /** Every machine made for a run, live or ended, of any op and repository. */
  list(): Promise<RunMachine[]>;
  /**
   * Resolve when the machine has ended. Retries its own failed requests;
   * a rejection means the client can no longer watch, not that the run ended.
   */
  wait(machine: RunMachine): Promise<RunMachineExit>;
  /**
   * Hand over what the machine prints as it prints it, stdout and stderr in
   * any mix, from its first line, and resolve when there is no more or
   * `signal` aborts. Omit it when the platform cannot: the run is then read
   * from the repository when it ends.
   */
  output?(machine: RunMachine, sink: { write(chunk: string): void; signal: AbortSignal }): Promise<void>;
  /**
   * Ask the machine to stop: SIGTERM or SIGINT, and a kill only after at
   * least `MACHINE_STOP_GRACE_S`. Resolves once asked. No error for one that has ended.
   */
  stop(machine: RunMachine): Promise<void>;
  /** Delete the machine. No error for one that is gone. */
  remove(machine: RunMachine): Promise<void>;
}

/** What a profile resolves to. */
export interface MachinePerRunTarget {
  host: RunMachineHost;
  /** The repository the machine clones. Default: `origin`'s URL, an ssh URL rewritten to https. It must be the repository `origin` names, since that is where the ledger is read. */
  repo?: string;
  /** The environment variable holding a token for the repository. Default `CHANT_GIT_TOKEN`, which may be unset; a named one must be set. */
  gitToken?: { env: string };
  /** Bash run before the clone, for what git needs to reach the repository. Its exports reach the clone only. */
  beforeClone?: string;
  /** Bash run once the dependencies are installed; what it exports, the op sees. */
  preamble?: string;
  /**
   * Where the clone goes on the machine: an absolute path, or one under the
   * user's home. A host that keeps its machine between runs gives a function,
   * called with the repository's URL, so that two repositories never share a
   * clone and its ledger branch.
   */
  dir?: string | ((repo: string) => string);
  /** A file on the machine that also gets everything the entrypoint prints. */
  outputFile?: string;
  env?: Record<string, string>;
  secretEnv?: Record<string, string>;
}

export interface MachinePerRunRuntimeOptions {
  /** The runtime's name, as `--on` spells it. */
  name: string;
  /**
   * The host and settings for a profile, or for the default one when `profile`
   * is `undefined`. Called on first use and once per profile. Throws for a
   * name that is not declared and for a missing credential.
   */
  resolve(request: { profile: string | undefined; config: ChantConfig; env: NodeJS.ProcessEnv }): MachinePerRunTarget | Promise<MachinePerRunTarget>;
  /** The project directory. Default `process.cwd()`. */
  cwd?: string;
  /** The project's chant config, when the caller already has it. */
  config?: ChantConfig;
  /** Read the local checkout. Injectable so a test needs no repository. */
  git?: (args: string[]) => Promise<string>;
  /** Where run records are read. Default: `chant/lifecycle` on the checkout's remote. */
  ledger?: HostedRunLedger;
  /** Where the machine's stderr and the runtime's own notes go. Default `process.stderr`. */
  stderr?: (chunk: string) => void;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** How long the output may go on after the machine ended. Default {@link OUTPUT_DRAIN_MS}. */
  outputDrainMs?: number;
}

/** How long a machine's output is read after the machine ended. */
export const OUTPUT_DRAIN_MS = 10_000;

/**
 * {@link RunMachineSpec.name} for an op of a repository, or for one `unit` of
 * it. A trailing `.git` or `/` in the clone URL changes nothing: GitLab's
 * checkout has the suffix and GitHub's has none, and a cloud role that
 * trusts the machine by name needs one name for the repository.
 */
export function runMachineName(repoUrl: string, op: string, unit?: string): string {
  const repo = repoUrl.replace(/\/+$/, "").replace(/\.git$/, "");
  const slug = (unit === undefined ? op : `${op}-${unit}`).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");
  const digest = createHash("sha256").update(unit === undefined ? `${repo}\0${op}` : `${repo}\0${op}\0${unit}`).digest("hex").slice(0, 8);
  return ["chant", slug, digest].filter(Boolean).join("-");
}

interface Resolved extends MachinePerRunTarget {
  repo: string;
  token?: string;
  /** The profile's git token variable, when it is not set. */
  tokenUnset?: string;
}

/** An http(s) URL without its user and password, which a CI checkout's `origin` often has: the URL goes into the script and the metadata. */
export function withoutCredentials(repo: string): { repo: string; password?: string } {
  const m = /^(https?:\/\/)(?:[^/@:]*(?::([^/@]*))?@)(.+)$/.exec(repo);
  return m ? { repo: m[1] + m[3], ...(m[2] ? { password: decodeURIComponent(m[2]) } : {}) } : { repo };
}

/** `vars` without a forge token of any name chant reads one by. */
function withoutTokens(vars: Record<string, string> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(vars ?? {}).filter(([name]) => name !== GIT_READ_TOKEN_ENV && !isForgeTokenVar(name)));
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The steps of `record` not among `seen`, for a reader whose stream missed them. */
function unseenSteps(record: OpRunRecord, seen: readonly StepRecord[]): StepRecord[] {
  const counts = new Map<string, number>();
  const key = (phase: string, fn: string) => `${phase}\0${fn}`;
  for (const s of seen) counts.set(key(s.phase, s.fn), (counts.get(key(s.phase, s.fn)) ?? 0) + 1);
  const out: StepRecord[] = [];
  for (const phase of record.phases) {
    for (const step of phase.steps) {
      const left = counts.get(key(phase.name, step.fn)) ?? 0;
      if (left > 0) counts.set(key(phase.name, step.fn), left - 1);
      else out.push({ phase: phase.name, ...step } as StepRecord);
    }
  }
  return out;
}

/**
 * What `chant run` says by its exit code alone, for a run whose record reached
 * nobody: the machine could not push it and its output could not be read.
 */
const STATE_OF_EXIT: ReadonlyMap<number, Pick<OpRunStatus, "state" | "drift">> = new Map([
  [CHANT_EXIT.done, { state: "completed" }],
  [CHANT_EXIT.drift, { state: "completed", drift: true }],
  [CHANT_EXIT.waiting, { state: "gated" }],
]);

/** The status of a run that ended and left no record. A command (a run with a `unit`) gives its result in its record alone. */
function statusWithoutRecord(run: RunIdentity, exit: RunMachineExit, machine: string, endedAt: string | undefined, tail = ""): OpRunStatus {
  const base = { op: run.op, runId: run.runId, startedAt: run.startedAt, ...(endedAt ? { endedAt } : {}) };
  if (exit.kind === "stopped" || (exit.kind === "exited" && exit.exitCode === STOPPED_EXIT)) return { ...base, state: "cancelled" };
  const known = exit.kind === "exited" && run.unit === undefined ? STATE_OF_EXIT.get(exit.exitCode) : undefined;
  if (known) return { ...base, ...known };
  const failed = (failure: OpRunFailureReason): OpRunStatus => ({ ...base, state: "failed", error: `${failure.reason}${tail ? `:\n${tail}` : ""}`, failure });
  if (exit.kind === "lost") return failed(lostFailure(machine, exit.reason));
  const why = exit.reason ? ` (${exit.reason})` : "";
  if (exit.exitCode === SETUP_FAILED_EXIT) {
    return failed({ code: "setup-failed", reason: `machine ${machine} could not be prepared, so the op did not start${why}`, exitCode: exit.exitCode });
  }
  return failed({ code: "command-failed", reason: `chant exited ${exit.exitCode} on machine ${machine} without a run record${why}`, exitCode: exit.exitCode });
}

function lostFailure(machine: string, reason: string): OpRunFailureReason {
  return { code: MACHINE_LOST, reason: `machine ${machine} was lost before the run ended: ${oneLine(reason)}` };
}

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * The runtime of a host that starts a machine for each run.
 *
 * Construction is pure, so a plugin can hold the result: the config, the
 * profile and the host are resolved on the first call.
 */
export function createMachinePerRunRuntime(opts: MachinePerRunRuntimeOptions): OpRuntimeProvider {
  const { name } = opts;
  const cwd = opts.cwd ?? process.cwd();
  const env = opts.env ?? process.env;
  const now = opts.now ?? (() => new Date());
  const writeStderr = opts.stderr ?? ((chunk: string) => void process.stderr.write(chunk));
  const note = (line: string) => writeStderr(`${name}: ${line}\n`);
  const ledger = opts.ledger ?? repositoryRunLedger({ cwd, warn: note });

  const git = opts.git ?? (async (args: string[]) => {
    const { execFile } = await import("node:child_process");
    return new Promise<string>((done, reject) => {
      execFile("git", args, { cwd }, (err, stdout, stderr) => {
        if (err) reject(new Error(`git ${args.join(" ")}: ${stderr.trim() || err.message}`));
        else done(stdout.trim());
      });
    });
  });

  let activeProfile: string | undefined;
  let resolved: Promise<Resolved> | undefined;

  const resolveTarget = (): Promise<Resolved> => {
    resolved ??= (async () => {
      const config = opts.config ?? (await loadChantConfig(cwd).then((c) => c.config, () => ({}) as ChantConfig));
      const target = await opts.resolve({ profile: activeProfile, config, env });
      const { repo, password } = withoutCredentials(target.repo ?? httpsRemote(await git(["remote", "get-url", "origin"]).catch(() => {
        throw new Error(`${name} runtime: this checkout has no \`origin\` remote for the machine to clone. Add one.`);
      })));
      const tokenVar = target.gitToken?.env ?? GIT_TOKEN_ENV;
      const token = env[tokenVar] || (target.gitToken ? undefined : password);
      return { ...target, repo, ...(token ? { token } : {}), ...(target.gitToken && !token ? { tokenUnset: tokenVar } : {}) };
    })();
    // A failed resolution is not remembered: the caller may fix it and ask again.
    resolved.catch(() => { resolved = undefined; });
    return resolved;
  };
  /** {@link resolveTarget} for a run that hands the machine the profile's git token. */
  const resolve = async (): Promise<Resolved> => {
    const r = await resolveTarget();
    if (r.tokenUnset) {
      resolved = undefined;
      throw new Error(`${name} runtime: the profile's git token variable ${r.tokenUnset} is not set.`);
    }
    return r;
  };

  const selectProfile = (profile: string | undefined): void => {
    if (profile === undefined || profile === activeProfile) return;
    activeProfile = profile;
    resolved = undefined;
  };

  /** This repository's machines, newest run first. */
  const machinesOf = async (r: Resolved): Promise<RunMachine[]> =>
    (await r.host.list()).filter((m) => m.run.repo === r.repo).sort((a, b) => b.run.startedAt.localeCompare(a.run.startedAt));

  /** The flags that reach this runtime again, as a hint spells them. */
  const onFlags = (): string => `--on ${name}${activeProfile !== undefined ? ` --profile ${activeProfile}` : ""}`;

  const busyError =(m: RunMachine | undefined, op: string): Error =>
    new Error(
      `${name} runtime: ${m ? `machine ${m.id}` : "another machine"} is running op "${op}"${m ? ` (run ${m.run.runId})` : ""}. ` +
        `One run of an op at a time: wait for it, or \`chant run cancel ${op} ${onFlags()} --force\`.`,
    );

  const remove = async (r: Resolved, machine: RunMachine): Promise<void> => {
    await r.host.remove(machine).catch((err) => note(`removing machine ${machine.id} failed (${message(err)}); remove it by hand`));
  };

  /** The run's record from the ledger. A ledger that cannot be read is said and counts as no record. */
  const recordOf = async (run: RunIdentity): Promise<OpRunRecord | undefined> => {
    try {
      return (await ledger.read([run.op])).find((rec) => rec.id === run.runId);
    } catch (err) {
      note(`reading the run ledger failed: ${message(err)}`);
      return undefined;
    }
  };

  /** The ids of the op's runs the ledger holds, read once. */
  const recordedRuns = async (op: string): Promise<Set<string>> => {
    try {
      return new Set((await ledger.read([op])).map((rec) => rec.id));
    } catch (err) {
      note(`reading the run ledger failed: ${message(err)}`);
      return new Set();
    }
  };

  const append = async (record: OpRunRecord): Promise<void> => {
    await ledger.append(record).catch((err) => note(`recording run ${record.id} failed: ${message(err)}`));
  };

  /** Record a run that ended without recording itself, as `status` has it. */
  const recordFor = async (op: OpConfig, status: OpRunStatus, steps: readonly StepRecord[], commit?: string): Promise<void> => {
    const outcome = status.state === "completed" ? "ok" : status.state === "gated" ? "gated" : "fail";
    const failure = outcome === "fail" ? status.failure ?? { code: RUN_CANCELLED, reason: "the run was stopped before it recorded itself" } : undefined;
    const built = buildRunRecord(op, steps, { started: status.startedAt, ended: status.endedAt ?? now().toISOString(), status: outcome, ...(commit ? { gitSha: commit } : {}) });
    await append({
      version: 1,
      ...built,
      ...(status.drift ? { outcomes: { ...built.outcomes, Drift: true } } : {}),
      id: status.runId,
      ...(failure ? { failure } : {}),
    });
  };

  /** Say that a run's state is read off its exit code. */
  const noteExit = (exit: RunMachineExit, status: OpRunStatus, machine: string): void => {
    if (exit.kind !== "exited" || (status.state !== "completed" && status.state !== "gated")) return;
    note(`chant exited ${exit.exitCode} on machine ${machine} and its run record did not arrive, so the run is ${status.state} by its exit code`);
  };

  /** The machine's state as the ledger does not have it, or `undefined` when the ledger does. */
  const unrecorded = (machine: RunMachine | undefined, records: readonly OpRunRecord[]): OpRunStatus | undefined => {
    if (!machine) return undefined;
    const { run, exit } = machine;
    if (records.some((rec) => rec.id === run.runId)) return undefined;
    if (!exit) return { op: run.op, runId: run.runId, state: "running", startedAt: run.startedAt };
    // An older machine still lying around says nothing about the latest run.
    if (records.some((rec) => rec.started > run.startedAt)) return undefined;
    return statusWithoutRecord(run, exit, machine.id, undefined);
  };

  /** The latest state of each of `ops`: the machines the host lists over the ledger. */
  const states = async (ops: readonly string[]): Promise<Map<string, OpRunStatus | undefined>> => {
    const r = await resolve();
    // The machines first: a run that ends in between is then in the ledger read after them.
    const machines = await machinesOf(r).catch((err) => {
      note(`listing machines failed (${message(err)}); a run in progress is not shown`);
      return [] as RunMachine[];
    });
    const records = await ledger.read(ops);
    return new Map(ops.map((op) => {
      const mine = records.filter((rec) => rec.op === op);
      const theirs = machines.filter((m) => m.run.op === op);
      const machine = theirs.find((m) => !m.exit && !mine.some((rec) => rec.id === m.run.runId)) ?? theirs[0];
      return [op, unrecorded(machine, mine) ?? (mine[0] ? statusFromRecord(mine[0]) : undefined)];
    }));
  };

  return {
    name,
    carriesWork: true,
    runsCommands: true,

    async start(op: OpConfig, startOpts: OpRunStartOptions): Promise<OpRunHandle> {
      const { command } = startOpts;
      if (command && !/^[a-z0-9][a-z0-9_-]*$/.test(command.unit)) throw new Error(`${name} runtime: ${JSON.stringify(command.unit)} is not a unit of lowercase letters, digits, "-" and "_".`);
      if (command && /[\r\n]/.test(command.line)) throw new Error(`${name} runtime: a command is one line.`);
      selectProfile(startOpts.profile);
      // A commit that has not merged: the checkout here is the target branch's, and the machine runs the pull request's head
      // with no git token of the profile's, so the job that starts it need not hold one.
      const change = command?.change;
      const r = change ? await resolveTarget() : await resolve();

      const commit = change?.commit ?? (await git(["rev-parse", "HEAD"]));
      if ((await git(["rev-parse", "--show-prefix"]).catch(() => "")) !== "") {
        throw new Error(`${name} runtime: a machine runs the project at the root of its clone. Run this from the root of the repository.`);
      }
      if (!change && (await git(["status", "--porcelain", "--untracked-files=no"]).catch(() => "")) !== "") {
        note(`this checkout has uncommitted changes; the machine runs commit ${commit.slice(0, 12)} without them`);
      }

      const mine = (m: RunMachine): boolean => m.run.op === op.name && m.run.unit === command?.unit;
      const existing = (await machinesOf(r)).filter(mine);
      const busy = existing.find((m) => !m.exit);
      if (busy) throw busyError(busy, op.name);
      // Runs whose client went away before it could clean up.
      const recorded = existing.length > 0 && !change ? await recordedRuns(op.name) : new Set<string>();
      for (const left of existing) {
        // A command's record is its caller's to write, which may still be at it: only a lost one is recorded here.
        if (left.exit && !change && (!command || left.exit.kind === "lost") && !recorded.has(left.run.runId)) {
          const ended = statusWithoutRecord(left.run, left.exit, left.id, now().toISOString());
          note(`run ${left.run.runId} of "${op.name}" left no record: ${ended.failure?.reason ?? ended.state}`);
          await recordFor(op, ended, []);
        }
        await remove(r, left);
      }

      const run: RunIdentity = { repo: r.repo, op: op.name, runId: startOpts.runId ?? randomUUID(), startedAt: now().toISOString(), ...(command ? { unit: command.unit } : {}) };
      const cancelledHandle = (): OpRunHandle => {
        const cancelled: OpRunStatus = { op: op.name, runId: run.runId, state: "cancelled", startedAt: run.startedAt, endedAt: now().toISOString() };
        return { op: op.name, runId: run.runId, result: async () => cancelled };
      };
      if (startOpts.signal?.aborted) return cancelledHandle();

      // A machine that runs an unmerged commit gets no forge token, the profile's own variables included: the job hands
      // it at most one that reads the repository, which the entrypoint drops once it has cloned.
      const openEnv = change ? withoutTokens(r.env) : r.env ?? {};
      const script = machineEntrypointScript({
        op: op.name,
        repo: r.repo,
        commit,
        names: machineScriptNames(name, typeof r.dir === "function" ? r.dir(r.repo) : r.dir),
        env: startOpts.env,
        params: startOpts.params,
        work: startOpts.work,
        failOnDrift: startOpts.failOnDrift,
        beforeClone: r.beforeClone,
        preamble: r.preamble,
        openEnv: Object.keys(openEnv),
        outputFile: r.outputFile,
        ...(command ? { command: { line: command.line, ...(command.files ? { files: command.files } : {}), ...(change ? { change } : {}), ...(command.check ? { check: command.check } : {}) } } : {}),
      });
      if (command && script.length > MACHINE_SCRIPT_LIMIT) {
        throw new Error(`${name} runtime: the files handed to the machine make a script of ${script.length} characters, over the ${MACHINE_SCRIPT_LIMIT} a machine's command line holds.`);
      }
      let machine: RunMachine;
      try {
        machine = await r.host.start({
          run,
          name: runMachineName(r.repo, op.name, command?.unit),
          command: ["bash", "-c", script],
          ...(startOpts.signal ? { signal: startOpts.signal } : {}),
          env: { ...openEnv, [HOSTED_RUN_ID_ENV]: run.runId },
          secretEnv: change
            ? { ...withoutTokens(r.secretEnv), ...(env[GIT_READ_TOKEN_ENV] ? { [GIT_READ_TOKEN_ENV]: env[GIT_READ_TOKEN_ENV]! } : {}) }
            : { ...r.secretEnv, ...(r.token ? { [GIT_TOKEN_ENV]: r.token } : {}) },
          ...(change ? { change: true as const } : {}),
        });
      } catch (err) {
        if (startOpts.signal?.aborted) {
          note(message(err));
          return cancelledHandle();
        }
        if (!(err instanceof RunMachineExistsError)) throw err;
        const other = (await machinesOf(r).catch(() => [])).find(mine);
        throw busyError(other, op.name);
      }

      const settle = async (): Promise<OpRunStatus> => {
        const onAbort = () => {
          void r.host.stop(machine).catch((err) => note(`stopping machine ${machine.id} failed: ${message(err)}`));
        };
        startOpts.signal?.addEventListener("abort", onAbort, { once: true });
        if (startOpts.signal?.aborted) onAbort();

        const steps: StepRecord[] = [];
        let printed: OpRunRecord | undefined;
        const tail: string[] = [];
        const lines = lineSplitter((text) => {
          const { step, record } = parseRunLine(text);
          if (step) {
            steps.push(step);
            startOpts.progress?.(step);
          } else if (record?.op === op.name && (!command || record.id === run.runId)) {
            printed = record;
          } else {
            tail.push(text);
            if (tail.length > 15) tail.shift();
            writeStderr(`${text}\n`);
          }
        });
        const reading = new AbortController();
        const output = (r.host.output?.(machine, { write: (chunk) => lines.push(chunk), signal: reading.signal }) ?? Promise.resolve())
          .catch((err) => note(`reading the output of machine ${machine.id} failed (${message(err)}); its run record has the result`));

        let exit: RunMachineExit;
        try {
          exit = await r.host.wait(machine);
        } catch (err) {
          // The run may well be going on, so the machine stays.
          reading.abort();
          throw new Error(
            `${name} runtime: lost touch with machine ${machine.id} (${message(err)}). Run ${run.runId} goes on without this client: ` +
              `\`chant run status ${op.name} ${onFlags()}\` has its state.`,
          );
        } finally {
          startOpts.signal?.removeEventListener("abort", onAbort);
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([output, new Promise((done) => { timer = setTimeout(done, opts.outputDrainMs ?? OUTPUT_DRAIN_MS); })]);
        clearTimeout(timer);
        reading.abort();
        lines.flush();

        // An unmerged commit's record is only what the machine printed: this job holds no token that writes the ledger.
        const stored = change ? undefined : await recordOf(run);
        // The machine could not push it: this client can.
        if (printed && !stored && !change && printed.id === run.runId) await append(printed);
        const record = printed ?? stored;
        const cancelled = startOpts.signal?.aborted === true;
        let status: OpRunStatus;
        if (record) {
          for (const step of unseenSteps(record, steps)) startOpts.progress?.(step);
          command?.record?.(record);
          status = statusFromRecord(record);
          if (exit.kind === "lost" && !cancelled && status.state === "failed" && !status.failure) {
            // Cut off, and it still recorded the step that was aborted: the host knows why.
            const reason = `machine ${machine.id} was lost: ${oneLine(exit.reason)}`;
            status = { ...status, error: status.error ? `${status.error}\n${reason}` : reason, failure: { code: MACHINE_LOST, reason } };
          }
        } else {
          status = statusWithoutRecord(run, cancelled ? { kind: "stopped" } : exit, machine.id, now().toISOString(), tail.join("\n"));
          if (!cancelled) noteExit(exit, status, machine.id);
          // The caller of a command records it: it knows which part of the op was lost.
          if (!command) await recordFor(op, status, steps, commit);
        }
        await remove(r, machine);
        return status;
      };

      const result = settle();
      // Whoever asks for the result gets the rejection; nobody asking is not a crash.
      result.catch(() => {});
      return { op: op.name, runId: run.runId, result: () => result };
    },

    async status(op, statusOpts) {
      selectProfile(statusOpts?.profile);
      return (await states([op])).get(op);
    },

    async log(op, logOpts) {
      const records = await ledger.read([op]);
      return logOpts?.limit !== undefined ? records.slice(0, logOpts.limit) : records;
    },

    async list(ops, listOpts) {
      selectProfile(listOpts?.profile);
      return ops.length === 0 ? new Map() : states(ops.map((o) => o.name));
    },

    async cancel(op, cancelOpts) {
      selectProfile(cancelOpts.profile);
      const r = await resolve();
      const live = (await machinesOf(r)).find((m) => m.run.op === op && !m.exit);
      if (!live) throw new Error(`${name} runtime: no machine is running op "${op}".`);
      await r.host.stop(live);
    },
  };
}
