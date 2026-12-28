/**
 * The e2b `opRuntime` provider: `chant run <op> --on e2b`.
 *
 * A steward is one sandbox that outlives every run: it keeps a clone of the
 * project and its installed tools on its disk, runs one op at a time, and
 * sleeps paused between runs, which costs nothing and survives anything that
 * doesn't delete it. Any API that speaks E2B's hosts one: hosted E2B, or a
 * platform of your own that serves the same API (loam does).
 *
 * A run here is the run a person would have typed in that clone:
 *
 * 1. Find the steward's sandbox by its `chant/steward` metadata, or make it.
 *    A sandbox already running an op is busy, and the run is refused rather
 *    than queued, as fountain refuses a busy steward conversation.
 * 2. Bring the clone to the commit this checkout is at (fetched from the
 *    repository, so the commit must be pushed) and install the project's
 *    dependencies when its lockfile changed.
 * 3. Run `chant run <op> --on local --json --progress-json` there, streaming
 *    each settled step back through `progress` and its stderr to ours. Gates,
 *    leases and the run ledger are the local runtime's, unchanged: they live on
 *    the repository's `chant/lifecycle` branch, which chant in the sandbox
 *    fetches and pushes with the git token the profile names, so `chant
 *    approve` on any checkout answers a gate a steward reached.
 * 4. Pause the sandbox.
 *
 * `status`, `log` and `list` read the run ledger in the steward's clone, and
 * report a run still in progress from the sandbox's process list. They wake
 * the sandbox to do it and leave it to pause itself a few minutes later.
 *
 * A run outlives a client that dies only as far as the awake window goes:
 * nothing in the sandbox can extend it without the API key, which is not put
 * there. A pause keeps the run's memory, so `status` or `list` finding one
 * wakes it for another {@link RUN_AWAKE_MS}. The client is also what runs
 * {@link finishScript}, so the record of a run that lost its client reaches the
 * repository with the steward's next run.
 *
 * Nothing here remembers anything between processes: the sandbox's metadata
 * finds it, the ledger is the history, and the process list is what is running.
 */

import { loadChantConfig, type ChantConfig } from "@intentius/chant/config";
import type { OpConfig, OpRunHandle, OpRunRecord, OpRunStartOptions, OpRunStatus, OpRuntimeProfileOptions, OpRuntimeProvider } from "@intentius/chant/op";
import {
  finishScript as hostFinishScript,
  httpsRemote,
  ledgerScript as hostLedgerScript,
  ledgerSyncFn,
  lineSplitter,
  outputTail as tail,
  parseLedger,
  parseRunLine,
  prepareScript as hostPrepareScript,
  repoName,
  runScript as hostRunScript,
  statusFromRecord,
  stopScript,
  withoutCredentials,
  type HostScriptNames,
} from "@intentius/chant/op/host";
import { resolveProfile, type E2bProfile } from "../config";
import {
  e2bSandboxes,
  RUN_ID_ENV,
  RUN_OP_ENV,
  RUN_STARTED_ENV,
  type StewardSandbox,
  type StewardSandboxes,
} from "./sandbox";

export { asRunRecord, asStepRecord, httpsRemote, parseLedger, repoName, shellQuote, statusFromRecord, STOP_GRACE_S, stopScript } from "@intentius/chant/op/host";

/** How long a sandbox is held awake at a time while a run is going. Renewed at a third of it. */
export const RUN_AWAKE_MS = 30 * 60_000;

/** How long a read (`status`, `log`, `list`) leaves a woken sandbox awake before it pauses itself. */
export const READ_AWAKE_MS = 5 * 60_000;

/** The template a steward is made from when the profile names none. */
export const DEFAULT_TEMPLATE = "base";

/** Where the steward keeps its clone, under the sandbox user's home. */
export const CLONE_DIR = "chant-steward";

export interface E2bOpRuntimeOptions {
  /** The project directory. Default `process.cwd()`. */
  cwd?: string;
  /** The project's chant config, when the caller already has it. */
  config?: ChantConfig;
  /** The sandbox provider. Default: the `e2b` SDK, connected per the profile. */
  sandboxes?: StewardSandboxes;
  /** Read the local checkout. Injectable so a test needs no repository. */
  git?: (args: string[]) => Promise<string>;
  /** Where the sandbox's stderr goes. Default `process.stderr`. */
  stderr?: (chunk: string) => void;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

/** What a run needs to know about the profile, resolved once per process. */
interface Resolved {
  sandboxes: StewardSandboxes;
  steward: string;
  template: string;
  repo: string;
  gitToken?: string;
  /** The profile's `env`, read here: what a run gets besides the git token. */
  runEnv: Record<string, string>;
}

/** What the shared host scripts say and name things for a steward on e2b. */
const SCRIPT_NAMES: HostScriptNames = {
  dir: CLONE_DIR,
  runtime: "e2b runtime",
  machine: "sandbox",
  imageHint: "use a template that has git and Node",
  lockFile: "chant-e2b-lock",
  ledger: {
    indexFile: "chant-e2b-merge-index",
    mergeMessage: "e2b steward: merge local run records with the repository ledger",
    merged: "e2b: merged the steward ledger with the repository one",
    pushFailed: "e2b: pushing the steward ledger failed; the next run tries again",
  },
};

/** `ledger_sync` in the steward's words. The steward runs it before and after every run, since its clone lives on. */
export const LEDGER_SYNC_FN = ledgerSyncFn(SCRIPT_NAMES.ledger);

/** The script that brings the steward's clone to `commit`. */
export const prepareScript = (repo: string, commit: string): string => hostPrepareScript(SCRIPT_NAMES, repo, commit);

/** After a run: fetch and reconcile the ledger branch, so the run's record reaches the repository. */
export const finishScript = (): string => hostFinishScript(SCRIPT_NAMES);

/** The command line one run is, in the clone. */
export const runScript = (op: string, opts: Pick<OpRunStartOptions, "env" | "params" | "work" | "failOnDrift">): string => hostRunScript(SCRIPT_NAMES, op, opts);

/** The script that prints the run records of `ops` (all of them when empty) from the steward's clone. */
export const ledgerScript = (ops: string[]): string => hostLedgerScript(SCRIPT_NAMES, ops);

export function createE2bOpRuntime(opts: E2bOpRuntimeOptions = {}): OpRuntimeProvider {
  const cwd = opts.cwd ?? process.cwd();
  const env = opts.env ?? process.env;
  const now = opts.now ?? (() => new Date());
  const writeStderr = opts.stderr ?? ((chunk: string) => void process.stderr.write(chunk));

  const git = opts.git ?? (async (args: string[]) => {
    const { execFile } = await import("node:child_process");
    return new Promise<string>((resolve, reject) => {
      execFile("git", args, { cwd }, (err, stdout, stderr) => {
        if (err) reject(new Error(`git ${args.join(" ")}: ${stderr.trim() || err.message}`));
        else resolve(stdout.trim());
      });
    });
  });

  let activeProfile: string | undefined;
  let resolved: Promise<Resolved> | undefined;

  const resolve = (): Promise<Resolved> => {
    resolved ??= (async () => {
      let config = opts.config;
      if (!config) {
        try {
          config = (await loadChantConfig(cwd)).config;
        } catch {
          config = {} as ChantConfig;
        }
      }
      const profile: E2bProfile = resolveProfile(config, activeProfile) ?? {};

      let sandboxes = opts.sandboxes;
      if (!sandboxes) {
        const keyVar = profile.apiKey?.env ?? "E2B_API_KEY";
        const apiKey = env[keyVar];
        if (!apiKey) {
          throw new Error(`e2b runtime: ${keyVar} is not set. Set it, or name another variable in e2b.profiles.<name>.apiKey.`);
        }
        const domain = profile.domain ?? env.E2B_DOMAIN;
        sandboxes = e2bSandboxes({ apiKey, ...(domain ? { domain } : {}) });
      }

      // The URL is written to the clone's .git/config, on a disk that outlives the run.
      const { repo, password } = withoutCredentials(profile.repo ?? httpsRemote(await git(["remote", "get-url", "origin"]).catch(() => {
        throw new Error("e2b runtime: this checkout has no `origin` remote for the sandbox to clone. Add one, or set e2b.profiles.<name>.repo.");
      })));
      const tokenVar = profile.gitToken?.env ?? "CHANT_GIT_TOKEN";
      const gitToken = env[tokenVar] || (profile.gitToken ? undefined : password);
      if (profile.gitToken && !gitToken) {
        throw new Error(`e2b runtime: the profile's git token variable ${tokenVar} is not set.`);
      }
      const runEnv: Record<string, string> = {};
      for (const [name, ref] of Object.entries(profile.env ?? {})) {
        const value = env[ref.env];
        if (!value) throw new Error(`e2b runtime: the profile's env ${name} reads ${ref.env}, which is not set.`);
        runEnv[name] = value;
      }
      return {
        sandboxes,
        runEnv,
        steward: profile.steward ?? repoName(repo),
        template: profile.template ?? DEFAULT_TEMPLATE,
        repo,
        ...(gitToken ? { gitToken } : {}),
      };
    })();
    return resolved;
  };

  const selectProfile = (name: string | undefined): void => {
    if (name === undefined || name === activeProfile) return;
    activeProfile = name;
    resolved = undefined;
  };

  /** The steward's sandbox, awake, or `undefined` when it has none and `create` is false. */
  const reach = async (r: Resolved, awakeMs: number, create: boolean): Promise<StewardSandbox | undefined> => {
    const found = await r.sandboxes.find(r.steward);
    if (found) return r.sandboxes.connect(found.id, { awakeMs });
    if (!create) return undefined;
    writeStderr(`e2b: making steward "${r.steward}" from template "${r.template}"\n`);
    return r.sandboxes.create(r.steward, { template: r.template, awakeMs });
  };

  /** The chant run in progress in the sandbox, if any. */
  const liveRun = async (sb: StewardSandbox) => (await sb.processes()).find((p) => p.envs[RUN_OP_ENV] !== undefined);

  /** A run found going may have lost its client, so give it a full window again. */
  const holdForRun = async (sb: StewardSandbox): Promise<void> => {
    await sb.keepAwake(RUN_AWAKE_MS).catch((err) => {
      writeStderr(`e2b: keeping the steward awake for its run failed (${err instanceof Error ? err.message : String(err)})\n`);
    });
  };

  /**
   * Stop a run the way Ctrl-C stops a local one: SIGTERM, which chant turns
   * into an abort that kills the op's children and records the run, then
   * SIGKILL if it is still there after {@link STOP_GRACE_S} seconds.
   */
  const stop = async (sb: StewardSandbox, pid: number): Promise<void> => {
    const result = await sb.run(stopScript(pid)).catch(() => undefined);
    if (!result || result.exitCode !== 0) await sb.kill(pid).catch(() => {});
  };

  const readLedger = async (sb: StewardSandbox, ops: string[]): Promise<OpRunRecord[]> => {
    const result = await sb.run(ledgerScript(ops));
    if (result.exitCode !== 0) throw new Error(`e2b runtime: reading the steward's run ledger failed:\n${tail(result)}`);
    return parseLedger(result.stdout);
  };

  return {
    name: "e2b",
    carriesWork: true,

    async start(op: OpConfig, startOpts: OpRunStartOptions): Promise<OpRunHandle> {
      selectProfile(startOpts.profile);
      const r = await resolve();

      const commit = await git(["rev-parse", "HEAD"]);
      if ((await git(["status", "--porcelain", "--untracked-files=no"]).catch(() => "")) !== "") {
        writeStderr(`e2b: this checkout has uncommitted changes; the steward runs commit ${commit.slice(0, 12)} without them\n`);
      }

      const sb = (await reach(r, RUN_AWAKE_MS, true))!;
      const busy = await liveRun(sb);
      if (busy) {
        throw new Error(
          `e2b runtime: steward "${r.steward}" (${sb.id}) is running op "${busy.envs[RUN_OP_ENV]}" (run ${busy.envs[RUN_ID_ENV] ?? "?"}). ` +
            `One run at a time: wait for it, or \`chant run cancel ${busy.envs[RUN_OP_ENV]} --on e2b\`.`,
        );
      }

      const runId = startOpts.runId ?? crypto.randomUUID();
      const startedAt = now().toISOString();
      const secretEnv: Record<string, string> = r.gitToken ? { CHANT_GIT_TOKEN: r.gitToken } : {};

      // Renew the awake window while the run goes; a client that dies leaves
      // the sandbox to finish and then pause itself when the window runs out.
      const renew = setInterval(() => void sb.keepAwake(RUN_AWAKE_MS).catch(() => {}), RUN_AWAKE_MS / 3);
      renew.unref?.();

      let pid: number | undefined;
      const onAbort = () => {
        if (pid !== undefined) void stop(sb, pid);
      };
      startOpts.signal?.addEventListener("abort", onAbort, { once: true });

      const settle = async (): Promise<OpRunStatus> => {
        try {
          const prepared = await sb.run(prepareScript(r.repo, commit), {
            envs: secretEnv,
            onStderr: writeStderr,
          });
          if (prepared.exitCode !== 0) {
            return { op: op.name, runId, state: "failed", startedAt, endedAt: now().toISOString(), error: tail(prepared) };
          }
          if (startOpts.signal?.aborted) {
            return { op: op.name, runId, state: "cancelled", startedAt, endedAt: now().toISOString() };
          }

          let record: OpRunRecord | undefined;
          const lines = lineSplitter((text) => {
            const { step, record: printed } = parseRunLine(text);
            if (step) {
              startOpts.progress?.(step);
              return;
            }
            record = printed ?? record;
          });
          const ran = await sb.run(runScript(op.name, startOpts), {
            envs: { ...r.runEnv, ...secretEnv, [RUN_OP_ENV]: op.name, [RUN_ID_ENV]: runId, [RUN_STARTED_ENV]: startedAt },
            onStdout: (chunk) => lines.push(chunk),
            onStderr: writeStderr,
            onStart: (p) => {
              pid = p;
              if (startOpts.signal?.aborted) onAbort();
            },
          });
          lines.flush();
          await sb.run(finishScript(), { envs: secretEnv, onStderr: writeStderr }).catch((err) => {
            writeStderr(`e2b: syncing the steward ledger failed (${err instanceof Error ? err.message : String(err)}); the next run tries again\n`);
          });

          if (record) return statusFromRecord(record);
          // Killed with no record: Ctrl-C here, or `chant run cancel` from another checkout.
          if (startOpts.signal?.aborted || ran.exitCode < 0) {
            return { op: op.name, runId, state: "cancelled", startedAt, endedAt: now().toISOString() };
          }
          return {
            op: op.name,
            runId,
            state: "failed",
            startedAt,
            endedAt: now().toISOString(),
            error: `chant exited ${ran.exitCode} in steward "${r.steward}" without a run record:\n${tail(ran)}`,
          };
        } finally {
          clearInterval(renew);
          startOpts.signal?.removeEventListener("abort", onAbort);
          await sb.pause().catch((err) => {
            writeStderr(`e2b: pausing steward "${r.steward}" failed (${err instanceof Error ? err.message : String(err)}); it pauses itself when its awake window runs out\n`);
          });
        }
      };

      const result = settle();
      return { op: op.name, runId, result: () => result };
    },

    async status(op: string, statusOpts?: OpRuntimeProfileOptions): Promise<OpRunStatus | undefined> {
      selectProfile(statusOpts?.profile);
      const r = await resolve();
      const sb = await reach(r, READ_AWAKE_MS, false);
      if (!sb) return undefined;
      const live = await liveRun(sb);
      if (live) await holdForRun(sb);
      if (live && live.envs[RUN_OP_ENV] === op) {
        return { op, runId: live.envs[RUN_ID_ENV] ?? "", state: "running", startedAt: live.envs[RUN_STARTED_ENV] ?? "" };
      }
      const [latest] = await readLedger(sb, [op]);
      return latest ? statusFromRecord(latest) : undefined;
    },

    async log(op: string, logOpts?: { limit?: number } & OpRuntimeProfileOptions): Promise<OpRunRecord[]> {
      selectProfile(logOpts?.profile);
      const r = await resolve();
      const sb = await reach(r, READ_AWAKE_MS, false);
      if (!sb) return [];
      const records = await readLedger(sb, [op]);
      return logOpts?.limit !== undefined ? records.slice(0, logOpts.limit) : records;
    },

    async list(ops: OpConfig[], listOpts?: OpRuntimeProfileOptions): Promise<Map<string, OpRunStatus | undefined>> {
      selectProfile(listOpts?.profile);
      const states = new Map<string, OpRunStatus | undefined>(ops.map((o) => [o.name, undefined]));
      if (ops.length === 0) return states;
      const r = await resolve();
      const sb = await reach(r, READ_AWAKE_MS, false);
      if (!sb) return states;
      for (const record of (await readLedger(sb, ops.map((o) => o.name))).reverse()) {
        states.set(record.op, statusFromRecord(record));
      }
      const live = await liveRun(sb);
      if (live) await holdForRun(sb);
      const liveOp = live?.envs[RUN_OP_ENV];
      if (live && liveOp && states.has(liveOp)) {
        states.set(liveOp, { op: liveOp, runId: live.envs[RUN_ID_ENV] ?? "", state: "running", startedAt: live.envs[RUN_STARTED_ENV] ?? "" });
      }
      return states;
    },

    async cancel(op: string, cancelOpts: { force: boolean } & OpRuntimeProfileOptions): Promise<void> {
      selectProfile(cancelOpts.profile);
      const r = await resolve();
      const sb = await reach(r, READ_AWAKE_MS, false);
      const live = sb ? await liveRun(sb) : undefined;
      if (!sb || !live || live.envs[RUN_OP_ENV] !== op) {
        throw new Error(`e2b runtime: steward "${r.steward}" is not running op "${op}".`);
      }
      await stop(sb, live.pid);
    },
  };
}
