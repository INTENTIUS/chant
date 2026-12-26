/**
 * Kubernetes Jobs as the machines of `chant run <op> --on k8s` (#5718): start,
 * watch, follow, stop and remove one. `./runtime.ts` loads this on the first
 * run, so a build never resolves the API client.
 */

import { randomBytes } from "node:crypto";
import { RunMachineExistsError, type RunMachine, type RunMachineHost } from "@intentius/chant/op/host";
import type { K8sClient, K8sObject } from "@intentius/chant-k8s-client";
import type { K8sRunProfile } from "../config";
import {
  containerState,
  jobFinished,
  podEnded,
  RUN_CONTAINER,
  RUN_LABEL,
  runExit,
  runJobManifest,
  runOf,
  runSecretManifest,
  STOP_ANNOTATION,
  waitingReason,
  type RunSight,
} from "./run-job";

/** How long the container may take to start: a node to come up and an image to be pulled. */
export const START_TIMEOUT_MS = 15 * 60_000;
/** How long the cluster may refuse to answer before the client stops watching. */
const UNREACHABLE_MS = 5 * 60_000;

export interface JobRunMachineHostOptions {
  /** Called once, on first use. */
  connect: () => Promise<K8sClient>;
  profile: K8sRunProfile;
  /** Default 2 s. */
  pollMs?: number;
  /** Default {@link START_TIMEOUT_MS}. */
  startTimeoutMs?: number;
}

const JOB = { apiVersion: "batch/v1", kind: "Job" } as const;
const POD = { apiVersion: "v1", kind: "Pod" } as const;

const text = (err: unknown): string => (err instanceof Error ? err.message : String(err));
/** By shape rather than `instanceof`: the client package is loaded late, and its classes with it. */
const status = (err: unknown): number | undefined => (err as { statusCode?: number }).statusCode;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((done) => {
    if (signal?.aborted) return done();
    const finish = () => { clearTimeout(timer); signal?.removeEventListener("abort", finish); done(); };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

/**
 * Joins the connections of one followed log into one copy of it.
 *
 * Every line is asked for with its timestamp. After a dropped connection the
 * log is asked for again from the last line's second, which is as fine as the
 * API goes, and the lines of that second already handed over are left out. A
 * line cut off by the drop comes again whole.
 */
export function logJoiner(write: (chunk: string) => void) {
  /** The second of the newest line, and how often each of its lines was seen. */
  let second = -Infinity;
  let seen = new Map<string, number>();
  let unfinished = "";

  return {
    /** What to ask the next connection for. */
    sinceTime: (): string | undefined => (Number.isFinite(second) ? new Date(second).toISOString().replace(".000Z", "Z") : undefined),
    /** Read one connection to its end. */
    async read(log: AsyncIterable<string>): Promise<void> {
      const repeats = new Map(seen);
      unfinished = "";
      for await (const piece of log) {
        const lines = (unfinished + piece).split("\n");
        unfinished = lines.pop() ?? "";
        for (const line of lines) {
          const left = repeats.get(line) ?? 0;
          if (left > 0) {
            repeats.set(line, left - 1);
            continue;
          }
          const [, stamp, rest] = /^(\d{4}-\d\d-\d\dT\S+) ?(.*)$/s.exec(line) ?? [];
          const at = stamp === undefined ? NaN : Math.floor(Date.parse(stamp) / 1000) * 1000;
          if (at > second) {
            second = at;
            seen = new Map();
          }
          if (at === second) seen.set(line, (seen.get(line) ?? 0) + 1);
          write(`${Number.isNaN(at) ? line : rest}\n`);
        }
      }
    },
    /** Hand over a last line that never got its newline. */
    finish(): void {
      if (unfinished) write(`${unfinished.replace(/^\d{4}-\d\d-\d\dT\S+ /, "")}\n`);
      unfinished = "";
    },
  };
}

/** Jobs in one namespace of one cluster, as machines. */
export function jobRunMachineHost(opts: JobRunMachineHostOptions): RunMachineHost {
  const { profile } = opts;
  const { namespace } = profile;
  const pollMs = opts.pollMs ?? 2_000;
  const startTimeoutMs = opts.startTimeoutMs ?? START_TIMEOUT_MS;

  let connecting: Promise<K8sClient> | undefined;
  const client = (): Promise<K8sClient> => {
    connecting ??= opts.connect();
    connecting.catch(() => { connecting = undefined; });
    return connecting;
  };

  const jobName = (machine: RunMachine): string => machine.id.slice(namespace.length + 1);
  const machineOf = (job: K8sObject, pod: K8sObject | undefined): RunMachine | undefined => {
    const run = runOf(job);
    if (!run) return undefined;
    const exit = runExit({ job, pod }, Date.now());
    return { id: `${namespace}/${job.metadata?.name}`, run, ...(exit ? { exit } : {}) };
  };

  /** The machine's own Job: a later run of the op has a Job of the same name. */
  const jobOf = async (machine: RunMachine): Promise<K8sObject | undefined> => {
    const job = await (await client()).readIfPresent({ ...JOB, namespace, name: jobName(machine) });
    return runOf(job)?.runId === machine.run.runId ? job : undefined;
  };

  // The pod before the Job, so that a pod gone because the Job ended is never seen beside a Job still going.
  const look = async (machine: RunMachine): Promise<RunSight> => {
    const pods = await (await client()).list(POD, { namespace, labelSelector: `job-name=${jobName(machine)}` });
    return { pod: pods.find((p) => runOf(p)?.runId === machine.run.runId), job: await jobOf(machine) };
  };

  /** Why there is no running container yet. A Job whose pod is refused says so in events only. */
  const holdUp = async ({ job, pod }: RunSight): Promise<string> => {
    if (pod) return waitingReason(pod);
    const events = await (await client()).list({ apiVersion: "v1", kind: "Event" }, { namespace }).catch(() => [] as K8sObject[]);
    const about = events.filter((e) => e.type === "Warning" && (e.involvedObject as { uid?: string } | undefined)?.uid === job?.metadata?.uid);
    const last = about.at(-1);
    return last ? `${String(last.reason)}: ${String(last.message)}` : "the Job has no pod yet";
  };

  const removeJob = async (machine: RunMachine): Promise<void> => {
    const job = await jobOf(machine);
    if (!job) return;
    // Background: the name is free at once. The pod and the Secret go with their owner.
    await (await client())
      .delete({ ...JOB, namespace, name: jobName(machine) }, { propagationPolicy: "Background", uid: job.metadata?.uid })
      .catch((err) => { if (status(err) !== 404 && status(err) !== 409) throw err; });
  };

  return {
    async start(spec) {
      const api = await client();
      const secretName = `${spec.name}-${randomBytes(4).toString("hex")}`;
      let job: K8sObject;
      try {
        job = await api.create(runJobManifest(spec, profile, secretName));
      } catch (err) {
        if ((err as { reason?: string }).reason === "AlreadyExists") throw new RunMachineExistsError(spec.name);
        throw err;
      }
      const machine: RunMachine = { id: `${namespace}/${spec.name}`, run: spec.run };
      if (Object.keys(spec.secretEnv).length > 0) {
        // After the Job, whose uid makes it the owner. The container cannot start before the Secret is there.
        try {
          await api.create(runSecretManifest(secretName, job, spec.secretEnv));
        } catch (err) {
          await removeJob(machine).catch(() => {});
          throw err;
        }
      }
      return machine;
    },

    async list() {
      const api = await client();
      const selector = { namespace, labelSelector: `${RUN_LABEL}=true` };
      const pods = await api.list(POD, selector);
      const jobs = await api.list(JOB, selector);
      return jobs
        .map((job) => machineOf(job, pods.find((p) => runOf(p)?.runId === runOf(job)?.runId)))
        .filter((m): m is RunMachine => m !== undefined);
    },

    async wait(machine) {
      const began = Date.now();
      let answered = began;
      let lastPod: K8sObject | undefined;
      let started = false;
      for (;; await sleep(pollMs)) {
        let sight: RunSight;
        try {
          sight = await look(machine);
          answered = Date.now();
        } catch (err) {
          if (Date.now() - answered > UNREACHABLE_MS) throw err;
          continue;
        }
        lastPod = sight.pod ?? lastPod;
        const exit = runExit(sight, Date.now(), lastPod);
        if (exit) return exit;

        const { running, terminated } = containerState(sight.pod);
        started ||= Boolean(running || terminated);
        if (!started && sight.job && Date.now() - began > startTimeoutMs) {
          const why = await holdUp(sight).catch(text);
          // Removed first, so that it cannot start after it was reported lost.
          await removeJob(machine);
          return { kind: "lost", reason: `its container did not start within ${Math.round(startTimeoutMs / 1000)} s: ${why}` };
        }
      }
    },

    async output(machine, { write, signal }) {
      const log = logJoiner(write);
      const began = Date.now();
      let told = "the pod is starting";
      for (; !signal.aborted; await sleep(pollMs, signal)) {
        let sight: RunSight;
        try {
          sight = await look(machine);
        } catch {
          continue; // `wait` decides when the cluster has been silent for too long.
        }
        const { pod, job } = sight;
        if (!pod) {
          if (!job || jobFinished(job)) break;
        }
        const { running, terminated } = containerState(pod);
        if (!running && !terminated) {
          if (pod && podEnded(pod)) break;
          // The first seconds without a pod are the Job controller's, not a problem.
          if (!pod && Date.now() - began < 3 * pollMs) continue;
          const why = await holdUp(sight).catch(() => told);
          if (why !== told) write(`k8s: waiting for the run's container: ${why}\n`);
          told = why;
          continue;
        }
        try {
          const sinceTime = log.sinceTime();
          await log.read((await client()).followLog(
            { ...POD, namespace, name: pod!.metadata!.name! },
            { container: RUN_CONTAINER, timestamps: true, signal, ...(sinceTime ? { sinceTime } : {}) },
          ));
          // The container had ended before this connection opened, so it carried the rest.
          if (terminated) break;
        } catch (err) {
          if (status(err) === 404) break;
          if (status(err) === 403) throw err;
        }
      }
      log.finish();
    },

    async stop(machine) {
      const job = await jobOf(machine);
      if (!job || jobFinished(job)) return;
      // A deadline already past: the Job controller sends SIGTERM to a pod that
      // is there, with its grace period, and never makes one that is not. The
      // uid keeps this from reaching a later run's Job.
      await (await client()).apply(
        {
          ...JOB,
          metadata: { name: jobName(machine), namespace, uid: job.metadata?.uid, annotations: { [STOP_ANNOTATION]: "true" } },
          spec: { activeDeadlineSeconds: 1 },
        },
        { force: true },
      );
    },

    remove: removeJob,
  };
}
