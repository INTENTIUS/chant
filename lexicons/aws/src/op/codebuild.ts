/**
 * CodeBuild builds as run machines: what `chant run <op> --on aws` starts,
 * follows and stops. It speaks to CodeBuild and CloudWatch Logs through the
 * lexicon's own signed transport (../api/read-client.ts).
 *
 * A build is started in a project the user owns, with a buildspec of its own
 * that runs the entrypoint. The run it was made for is in the build's
 * environment variables, which `BatchGetBuilds` gives back for a year.
 */

import { createHash } from "node:crypto";
import {
  isForgeTokenVar,
  RUN_METADATA_KEYS,
  runIdentityOf,
  RunMachineExistsError,
  runMetadata,
  SETUP_FAILED_EXIT,
  type RunIdentity,
  type RunMachine,
  type RunMachineExit,
  type RunMachineHost,
  type RunMachineSpec,
} from "@intentius/chant/op/host";
import { awsJson, AwsReadError, type AwsReadClientOptions } from "../api/read-client";
import type { AwsSecretRef } from "../config";

/** The variable the buildspec leaves the entrypoint's exit code in, and exports. */
const EXIT_VAR = "CHANT_EXIT_CODE";
/** The buildspec variable that holds the entrypoint, in base64. */
const SCRIPT_VAR = "CHANT_ENTRYPOINT";
/** The variable a field of the run's identity is stored in: `chant/run-id` is `CHANT_CODEBUILD_RUN_ID`. */
const metadataVar = (key: string): string => `CHANT_CODEBUILD_${key.replace("chant/", "").replace(/-/g, "_").toUpperCase()}`;

/**
 * How far back the builds are listed. A live build is at most 44 hours old: 8
 * in the queue and 36 running, which are CodeBuild's own limits.
 */
export const LIST_WINDOW_MS = 48 * 3_600_000;

/** The fields of a CodeBuild `Build` that are read here. */
export interface Build {
  id: string;
  buildNumber?: number;
  buildStatus?: string;
  buildComplete?: boolean;
  currentPhase?: string;
  /** Unix seconds. */
  startTime?: number;
  timeoutInMinutes?: number;
  environment?: { environmentVariables?: Array<{ name: string; value: string; type?: string }> };
  exportedEnvironmentVariables?: Array<{ name?: string; value?: string }>;
  logs?: { groupName?: string; streamName?: string; cloudWatchLogs?: { status?: string } };
  phases?: Array<{ phaseType?: string; phaseStatus?: string; contexts?: Array<{ statusCode?: string; message?: string }> }>;
}

export interface CodeBuildRunMachinesOptions {
  project: string;
  /** Region, credentials and transport of every call. */
  client: AwsReadClientOptions;
  /** The account's secrets the build gets, by variable. */
  secrets?: Record<string, AwsSecretRef>;
  image?: string;
  computeType?: string;
  timeoutMinutes?: number;
  queuedTimeoutMinutes?: number;
  /** Default true. */
  followLog?: boolean;
  /** Where a remark for the person goes. */
  note?: (line: string) => void;
  /** Between looks at a build. Default 3 s. */
  pollMs?: number;
  /** How long AWS may fail to answer before the client stops watching. Default 5 minutes. */
  patienceMs?: number;
}

/**
 * The buildspec: decode the entrypoint, run it, export its exit code, and end
 * the build as failed when the code is not 0.
 *
 * JSON is YAML, so nothing in here depends on how YAML quotes. The script is
 * a variable rather than part of the command because CodeBuild prints each
 * command it runs into the log. The decoded script is never put in a shell
 * variable: CodeBuild carries the shell's variables from one command to the
 * next, and one with several lines in it leaves the build hanging until its
 * timeout (seen on standard:8.0).
 */
export function runBuildspec(command: readonly string[]): string {
  return JSON.stringify({
    version: 0.2,
    env: {
      shell: "bash",
      variables: { [SCRIPT_VAR]: Buffer.from(command[command.length - 1]).toString("base64") },
      "exported-variables": [EXIT_VAR],
    },
    phases: {
      build: {
        commands: [
          `env -u ${SCRIPT_VAR} bash -c "$(printf %s "$${SCRIPT_VAR}" | base64 -d)"; export ${EXIT_VAR}=$?`,
          `( exit "$${EXIT_VAR}" )`,
        ],
      },
    },
  });
}

/** Why a build ended, in CodeBuild's words: the contexts of its phases that did not succeed. */
function buildReason(build: Build): string {
  const parts = (build.phases ?? [])
    .filter((p) => p.phaseStatus && p.phaseStatus !== "SUCCEEDED" && p.phaseType !== "COMPLETED")
    .map((p) => [`${p.phaseType} ${p.phaseStatus}`, ...(p.contexts ?? []).map((c) => c.message).filter(Boolean)].join(": "));
  return (parts.join("; ") || String(build.buildStatus)).replace(/\s+/g, " ").slice(0, 600);
}

/** The entrypoint's exit code: the exported variable, else the one CodeBuild names for the failed command. */
function exitCodeOf(build: Build): number | undefined {
  const exported = build.exportedEnvironmentVariables?.find((v) => v.name === EXIT_VAR)?.value;
  if (exported && /^\d+$/.test(exported)) return Number(exported);
  for (const { message } of build.phases?.find((p) => p.phaseType === "BUILD")?.contexts ?? []) {
    const code = /\bexit (?:status|code) (\d+)/i.exec(message ?? "")?.[1];
    if (code) return Number(code);
  }
  return build.buildStatus === "SUCCEEDED" ? 0 : undefined;
}

/**
 * How a build ended, or `undefined` while it has not.
 *
 * - An exit code, whatever the status: the entrypoint ran to its end.
 * - STOPPED without one: stopped on request.
 * - Never in its BUILD phase (no machine, no image, a secret the role cannot
 *   read, a queue timeout): the op did not start, which is a setup failure.
 * - Anything else (TIMED_OUT, FAULT, a container killed for its memory):
 *   the entrypoint was cut off, so the run is lost.
 */
export function buildExit(build: Build): RunMachineExit | undefined {
  if (!build.buildComplete) return undefined;
  const exitCode = exitCodeOf(build);
  if (exitCode !== undefined) return { kind: "exited", exitCode };
  if (build.buildStatus === "STOPPED") return { kind: "stopped" };
  const reason = buildReason(build);
  const ran = build.phases?.find((p) => p.phaseType === "BUILD");
  if (!ran) return { kind: "exited", exitCode: SETUP_FAILED_EXIT, reason };
  // CodeBuild calls a build that timed out in this phase FAILED, and only the phase TIMED_OUT.
  if (build.buildStatus === "TIMED_OUT" || ran.phaseStatus === "TIMED_OUT") return { kind: "lost", reason: `the build reached its timeout of ${build.timeoutInMinutes} minutes` };
  return { kind: "lost", reason };
}

function machineOf(build: Build): RunMachine | undefined {
  const stored = new Map((build.environment?.environmentVariables ?? []).map((v) => [v.name, v.value]));
  const run = runIdentityOf(Object.fromEntries(Object.values(RUN_METADATA_KEYS).map((key) => [key, stored.get(metadataVar(key))])));
  if (!run) return undefined;
  const exit = buildExit(build);
  return { id: build.id, run, ...(exit ? { exit } : {}) };
}

/** Whether asking again can help: no answer, a server error or throttling. */
const passing = (err: unknown): boolean =>
  !(err instanceof AwsReadError) || err.status >= 500 || err.status === 429 || /Throttl|TooManyRequests|RequestLimitExceeded/i.test(err.code ?? "");

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((done) => {
    if (signal?.aborted) return done();
    const finish = () => { clearTimeout(timer); signal?.removeEventListener("abort", finish); done(); };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

/** The builds of one CodeBuild project, as machines. */
export function codeBuildRunMachines(opts: CodeBuildRunMachinesOptions): RunMachineHost {
  const { project, client } = opts;
  const stored = opts.secrets ?? {};
  const pollMs = opts.pollMs ?? 3_000;
  const patienceMs = opts.patienceMs ?? 5 * 60_000;

  const once = async (service: "codebuild" | "logs", operation: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> => {
    try {
      const target = service === "logs" ? "Logs_20140328" : "CodeBuild_20161006";
      return await awsJson({ service, target, operation }, input, { ...client, ...(signal ? { signal } : {}) });
    } catch (err) {
      if (!(err instanceof AwsReadError)) throw err;
      const hint = /^MissingAuthenticationToken/.test(err.code ?? "") ? " (no AWS credentials resolved here; `chant lifecycle whoami` says why)" : "";
      throw new AwsReadError(`${service} ${operation}: ${err.message}${hint}`, err.status, err.code);
    }
  };
  /** A call that is made again twice when AWS does not answer it. Each is safe to repeat, StartBuild by its token. */
  const call = async (operation: string, input: Record<string, unknown>): Promise<Record<string, unknown>> => {
    for (let left = 2; ; left--) {
      try {
        return await once("codebuild", operation, input);
      } catch (err) {
        if (left === 0 || !passing(err)) throw err;
        await sleep(pollMs);
      }
    }
  };

  const look = async (id: string, signal?: AbortSignal): Promise<Build | undefined> =>
    ((await once("codebuild", "BatchGetBuilds", { ids: [id] }, signal)).builds as Build[] | undefined)?.[0];

  /** The project's builds, newest first, back to the end of {@link LIST_WINDOW_MS}. */
  const recent = async (): Promise<Build[]> => {
    const out: Build[] = [];
    const since = (Date.now() - LIST_WINDOW_MS) / 1000;
    let nextToken: string | undefined;
    do {
      // No sortOrder: newest first is the default, and naming an order is an error above 100 builds.
      const page = await call("ListBuildsForProject", { projectName: project, ...(nextToken ? { nextToken } : {}) });
      const ids = (page.ids as string[] | undefined) ?? [];
      if (ids.length === 0) break;
      const builds = ((await call("BatchGetBuilds", { ids })).builds as Build[] | undefined) ?? [];
      out.push(...builds);
      nextToken = builds.some((b) => (b.startTime ?? Infinity) < since) ? undefined : (page.nextToken as string | undefined);
    } while (nextToken);
    return out.sort((a, b) => (b.buildNumber ?? 0) - (a.buildNumber ?? 0));
  };
  const machines = async (): Promise<RunMachine[]> => (await recent()).map(machineOf).filter((m): m is RunMachine => m !== undefined);
  /** The same op of the same repository, and the same part of it: two shares of a wave run beside each other. */
  const sameRun = (a: RunIdentity, b: RunIdentity): boolean => a.repo === b.repo && a.op === b.op && a.unit === b.unit;
  const machinesFor = async ({ run }: RunMachineSpec): Promise<RunMachine[]> => (await machines()).filter((m) => sameRun(m.run, run));

  return {
    async start(spec) {
      const before = await machinesFor(spec);
      if (before.some((m) => !m.exit)) throw new RunMachineExistsError(spec.name);
      // Makes the call safe to repeat. A start that saw the same last build
      // asks with the same token, and CodeBuild refuses it for its other
      // parameters, unless both arrive within milliseconds.
      const idempotencyToken = createHash("sha256").update(`${project}\0${spec.name}\0${before[0]?.id ?? ""}`).digest("hex");

      // A build of an unmerged commit gets none of the profile's stored forge tokens.
      const secrets = spec.change ? Object.fromEntries(Object.entries(stored).filter(([name]) => !isForgeTokenVar(name))) : stored;
      for (const name of Object.keys(spec.secretEnv).filter((n) => !secrets[n])) {
        opts.note?.(`${name} is set on this machine and is not sent to CodeBuild; name a stored secret in the profile for a run that needs it`);
      }
      const variables = [
        ...Object.entries({ ...spec.env, ...Object.fromEntries(Object.entries(runMetadata(spec.run)).map(([k, v]) => [metadataVar(k), v])) })
          .map(([name, value]) => ({ name, value, type: "PLAINTEXT" })),
        ...Object.entries(secrets).map(([name, ref]) =>
          "secretsManager" in ref ? { name, value: ref.secretsManager, type: "SECRETS_MANAGER" } : { name, value: ref.parameterStore, type: "PARAMETER_STORE" }),
      ];
      let mine: Build;
      try {
        ({ build: mine } = (await call("StartBuild", {
          projectName: project,
          idempotencyToken,
          // The entrypoint clones the repository, whatever source the project has.
          sourceTypeOverride: "NO_SOURCE",
          artifactsOverride: { type: "NO_ARTIFACTS" },
          buildspecOverride: runBuildspec(spec.command),
          environmentVariablesOverride: variables,
          // A build made again would run the op a second time.
          autoRetryLimitOverride: 0,
          ...(opts.image ? { imageOverride: opts.image, imagePullCredentialsTypeOverride: opts.image.startsWith("aws/codebuild/") ? "CODEBUILD" : "SERVICE_ROLE" } : {}),
          ...(opts.computeType ? { computeTypeOverride: opts.computeType } : {}),
          ...(opts.timeoutMinutes ? { timeoutInMinutesOverride: opts.timeoutMinutes } : {}),
          ...(opts.queuedTimeoutMinutes ? { queuedTimeoutInMinutesOverride: opts.queuedTimeoutMinutes } : {}),
        })) as { build: Build });
      } catch (err) {
        // Refused for the token when another start won, and the build it made is there to see.
        const other = err instanceof AwsReadError && !passing(err) ? (await machinesFor(spec).catch(() => [])).find((m) => !m.exit) : undefined;
        throw other ? new RunMachineExistsError(spec.name) : err;
      }
      // Of two builds started at once the lower number stays. The other is
      // stopped here, while CodeBuild still provisions it.
      try {
        await sleep(pollMs);
        const earlier = (await recent()).some((b) => {
          const m = b.id !== mine.id && !b.buildComplete && (b.buildNumber ?? 0) < (mine.buildNumber ?? 0) ? machineOf(b) : undefined;
          return m !== undefined && sameRun(m.run, spec.run);
        });
        if (earlier) throw new RunMachineExistsError(spec.name);
      } catch (err) {
        await call("StopBuild", { id: mine.id }).catch(() => {});
        throw err;
      }
      return { id: mine.id, run: spec.run };
    },

    list: machines,

    async wait(machine) {
      let answered = Date.now();
      for (;; await sleep(pollMs)) {
        try {
          const build = await look(machine.id);
          if (!build) return { kind: "lost", reason: "CodeBuild has no such build any more" };
          const exit = buildExit(build);
          if (exit) return exit;
          answered = Date.now();
        } catch (err) {
          if (!passing(err) || Date.now() - answered > patienceMs) throw err;
        }
      }
    },

    ...(opts.followLog === false ? {} : {
      async output(machine, { write, signal }) {
        let nextToken: string | undefined;
        let phase: string | undefined;
        /** Reads in a row that found nothing after the build ended: its last lines arrive a little late. */
        let quiet = 0;
        for (; !signal.aborted && quiet < 3; await sleep(pollMs / 2, signal)) {
          try {
            const build = await look(machine.id, signal);
            if (!build) return;
            const { groupName, streamName, cloudWatchLogs } = build.logs ?? {};
            if (cloudWatchLogs?.status === "DISABLED") {
              write("aws: the project does not log to CloudWatch, so the run is read from its record\n");
              return;
            }
            if (!nextToken && !build.buildComplete && build.currentPhase !== phase) {
              phase = build.currentPhase;
              write(`aws: build ${build.id} is ${phase}\n`);
            }
            if (build.buildComplete) quiet++;
            if (!groupName || !streamName) continue;
            for (let more = true; more && !signal.aborted;) {
              const page = await once("logs", "GetLogEvents", { logGroupName: groupName, logStreamName: streamName, startFromHead: true, ...(nextToken ? { nextToken } : {}) }, signal);
              const events = (page.events as Array<{ message?: string }> | undefined) ?? [];
              for (const { message = "" } of events) write(message.endsWith("\n") ? message : `${message}\n`);
              if (events.length > 0) quiet = 0;
              // The same token back is the end of what there is.
              more = page.nextForwardToken !== nextToken;
              nextToken = page.nextForwardToken as string | undefined;
            }
          } catch (err) {
            if (signal.aborted) return;
            // The stream is made while the build is provisioned.
            if (!passing(err) && !(err instanceof AwsReadError && err.code === "ResourceNotFoundException")) throw err;
          }
        }
      },
    } satisfies Pick<RunMachineHost, "output">),

    async stop(machine) {
      await call("StopBuild", { id: machine.id });
    },

    // The container went with the build. The build itself is history, which CodeBuild keeps for a year.
    async remove() {},
  };
}
